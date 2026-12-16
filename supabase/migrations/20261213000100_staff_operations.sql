-- Prompt 07 — staff operations.
--
-- The realm (chain/campusflow/requests.gno) is the authority for request
-- status and assignment. This migration adds the PRIVATE side of staff work:
--
--   request_staff_actions     an administrative transaction a staff member
--                             prepared (explicit pending state) and its
--                             private payload: the student-facing message,
--                             a private note, and the salted commitment that
--                             goes on chain. It becomes CONFIRMED only when
--                             a realm audit entry by that actor is observed.
--   request_messages          student-visible correspondence, written only
--                             once the chain confirms the action it belongs to.
--   request_document_reviews  staff-only, append-only document review records.
--   notification_events       an outbox of request events (Prompt 08 delivers).
--
-- Status and assignee in service_requests are a PROJECTION of the realm,
-- written only by cf_staff_apply_chain from realm reads the server made.

alter table public.request_activity
  add column if not exists chain_seq bigint,
  add column if not exists chain_actor text,
  add column if not exists chain_height bigint,
  add column if not exists staff_action_id uuid;
create unique index if not exists request_activity_chain_seq_uq
  on public.request_activity (request_id, chain_seq) where chain_seq is not null;

create table public.request_staff_actions (
  id                 uuid primary key default gen_random_uuid(),
  request_id         text not null references public.service_requests(id) on delete cascade,
  actor_address      text not null references public.wallet_accounts(address),
  action             text not null check (action in (
                       'START_REVIEW', 'REQUEST_INFORMATION', 'APPROVE', 'REJECT',
                       'MARK_READY_FOR_COLLECTION', 'COMPLETE', 'ASSIGN', 'UNASSIGN')),
  from_status        public.request_status not null,
  to_status          public.request_status not null,
  target_address     text check (target_address is null or target_address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  commitment         text check (commitment is null or commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt    bytea check (commitment_salt is null or octet_length(commitment_salt) = 32),
  commitment_record  jsonb,
  student_message    text check (student_message is null or length(student_message) between 1 and 2000),
  private_note       text check (private_note is null or length(private_note) between 1 and 4000),
  state              text not null default 'PREPARED'
                       check (state in ('PREPARED', 'CONFIRMED', 'ABANDONED', 'SUPERSEDED')),
  chain_seq          bigint,
  chain_tx           text check (chain_tx is null or chain_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  created_at         timestamptz not null default now(),
  resolved_at        timestamptz,
  check ((commitment is null) = (commitment_salt is null)),
  check ((action = 'ASSIGN') = (target_address is not null))
);
-- At most one unresolved transaction per staff member per request.
create unique index request_staff_actions_open_uq
  on public.request_staff_actions (request_id, actor_address) where state = 'PREPARED';
create index request_staff_actions_request_idx on public.request_staff_actions (request_id, created_at);

create table public.request_messages (
  id               uuid primary key default gen_random_uuid(),
  request_id       text not null references public.service_requests(id) on delete cascade,
  author_address   text not null references public.wallet_accounts(address),
  kind             text not null check (kind in ('INFORMATION_REQUEST', 'REJECTION', 'DECISION', 'COLLECTION', 'COMPLETION')),
  body             text not null check (length(body) between 1 and 2000),
  staff_action_id  uuid references public.request_staff_actions(id),
  chain_seq        bigint,
  created_at       timestamptz not null default now()
);
create index request_messages_request_idx on public.request_messages (request_id, created_at);
create trigger request_messages_append_only before update on public.request_messages
  for each row execute function public.cf_forbid_mutation();

create table public.request_document_reviews (
  id                uuid primary key default gen_random_uuid(),
  request_id        text not null,
  document_id       uuid not null,
  reviewer_address  text not null references public.wallet_accounts(address),
  status            text not null check (status in ('ACCEPTED', 'REJECTED', 'NEEDS_REPLACEMENT')),
  note              text check (note is null or length(note) between 1 and 1000),
  created_at        timestamptz not null default now(),
  foreign key (request_id, document_id) references public.request_documents(request_id, document_id) on delete cascade
);
create index request_document_reviews_idx on public.request_document_reviews (request_id, document_id, created_at desc);
create trigger request_document_reviews_append_only before update on public.request_document_reviews
  for each row execute function public.cf_forbid_mutation();

create table public.notification_events (
  id                 bigint generated always as identity primary key,
  kind               text not null check (kind in (
                       'NEW_SUBMISSION', 'OFFICER_ASSIGNED', 'STATUS_CHANGED', 'INFORMATION_REQUESTED',
                       'REQUEST_APPROVED', 'REQUEST_REJECTED', 'READY_FOR_COLLECTION', 'REQUEST_COMPLETED')),
  request_id         text not null references public.service_requests(id) on delete cascade,
  recipient_address  text,
  department_id      uuid references public.departments(id),
  chain_seq          bigint,
  created_at         timestamptz not null default now(),
  delivered_at       timestamptz,
  check (recipient_address is not null or department_id is not null)
);
create index notification_events_recipient_idx on public.notification_events (recipient_address, created_at desc);
create index notification_events_department_idx on public.notification_events (department_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['request_staff_actions', 'request_messages', 'request_document_reviews', 'notification_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ── Event hook: one outbox row per request event ───────────────────────────
create or replace function public.cf_request_activity_notify()
returns trigger language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  k text;
begin
  select * into r from service_requests where id = new.request_id;
  if new.action = 'CHAIN_CONFIRMED' then
    insert into notification_events (kind, request_id, department_id)
      values ('NEW_SUBMISSION', r.id, r.department_id);
    return new;
  end if;
  if new.chain_seq is null then return new; end if;
  k := case new.action
         when 'START_REVIEW' then 'STATUS_CHANGED'
         when 'REQUEST_INFORMATION' then 'INFORMATION_REQUESTED'
         when 'APPROVE' then 'REQUEST_APPROVED'
         when 'REJECT' then 'REQUEST_REJECTED'
         when 'MARK_READY_FOR_COLLECTION' then 'READY_FOR_COLLECTION'
         when 'COMPLETE' then 'REQUEST_COMPLETED'
         when 'RESUBMIT' then 'STATUS_CHANGED'
         else null end;
  if k is null then return new; end if;
  if new.action = 'RESUBMIT' then
    insert into notification_events (kind, request_id, recipient_address, department_id, chain_seq)
      values (k, r.id, r.assignee_address, r.department_id, new.chain_seq);
  else
    insert into notification_events (kind, request_id, recipient_address, chain_seq)
      values (k, r.id, r.owner_address, new.chain_seq);
  end if;
  return new;
end $$;

create trigger request_activity_notify after insert on public.request_activity
  for each row execute function public.cf_request_activity_notify();

-- ── Staff scope (from the realm-membership mirror, never from input) ───────
-- Departments the actor may READ: their own for officers and department
-- admins, all for institution admins (read-only oversight).
create or replace function public.cf_staff_read_departments(p_actor text)
returns setof uuid language sql stable set search_path = public as $$
  select d.id from institutional_memberships m join departments d on d.code = m.department_code
   where m.address = p_actor and m.standing = 'ACTIVE' and m.role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN')
  union
  select d.id from departments d
   where exists (select 1 from institutional_memberships m
                  where m.address = p_actor and m.standing = 'ACTIVE' and m.role = 'INSTITUTION_ADMIN')
$$;

-- Departments where the actor may WORK (write notes, reviews, prepare
-- actions): officers and department admins of that department only, as in
-- the realm's mustRequestHandler. Institution admins are not handlers.
create or replace function public.cf_staff_work_departments(p_actor text)
returns setof uuid language sql stable set search_path = public as $$
  select d.id from institutional_memberships m join departments d on d.code = m.department_code
   where m.address = p_actor and m.standing = 'ACTIVE' and m.role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN')
$$;

-- ── Inbox ──────────────────────────────────────────────────────────────────
-- Only chain-anchored requests: the realm doesn't know the others, so there
-- is nothing a staff member could do with them yet.
create or replace function public.cf_staff_list_requests(p_actor text, p_query jsonb)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_q text := nullif(upper(coalesce(p_query ->> 'q', '')), '');
  v_service text := nullif(p_query ->> 'service', '');
  v_status text := nullif(p_query ->> 'status', '');
  v_department text := nullif(p_query ->> 'department', '');
  v_assignment text := coalesce(nullif(p_query ->> 'assignment', ''), 'ANY');
  v_sort text := coalesce(nullif(p_query ->> 'sort', ''), 'submitted_desc');
  v_open boolean := coalesce((p_query ->> 'open')::boolean, false);
  v_size int := greatest(1, least(coalesce((p_query ->> 'pageSize')::int, 20), 100));
  v_page int := greatest(1, coalesce((p_query ->> 'page')::int, 1));
  v_result jsonb;
begin
  if v_q is not null and v_q !~ '^[A-Z0-9-]{1,64}$' then
    return jsonb_build_object('total', 0, 'items', '[]'::jsonb, 'page', v_page, 'pageSize', v_size);
  end if;

  with base as (
    select r.id, r.created_at, r.updated_at, jsonb_build_object(
             'id', r.id, 'status', r.status::text, 'revision', r.current_revision,
             'service_code', s.code, 'service_name', s.name,
             'department_code', d.code, 'department_name', d.name,
             'assignee_address', r.assignee_address,
             'created_at', r.created_at, 'updated_at', r.updated_at,
             'due_at', case when s.processing_days is null then null
                            else r.created_at + make_interval(days => s.processing_days) end,
             'overdue', s.processing_days is not null
                        and r.status not in ('COMPLETED', 'REJECTED', 'CANCELLED')
                        and r.created_at + make_interval(days => s.processing_days) < now(),
             'pending_transaction', exists (select 1 from request_staff_actions a
                                             where a.request_id = r.id and a.state = 'PREPARED')) as item
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join departments d on d.id = r.department_id
     where r.department_id in (select cf_staff_read_departments(p_actor))
       and r.chain_confirmed_at is not null
       and (v_q is null or r.id like '%' || v_q || '%')
       and (v_service is null or s.code = v_service)
       and (v_status is null or r.status::text = v_status)
       and (v_department is null or d.code = v_department)
       and (not v_open or r.status not in ('COMPLETED', 'REJECTED', 'CANCELLED'))
       and (case v_assignment
              when 'ME' then r.assignee_address is not distinct from p_actor
              when 'UNASSIGNED' then r.assignee_address is null
              else true end)
  ), ordered as (
    select item, row_number() over (
             order by case when v_sort = 'submitted_asc' then created_at end asc,
                      case when v_sort = 'updated_desc' then updated_at end desc,
                      created_at desc, id) as rn
      from base
  )
  select jsonb_build_object(
           'total', (select count(*) from base),
           'items', coalesce((select jsonb_agg(item order by rn) from ordered
                               where rn > (v_page - 1) * v_size and rn <= v_page * v_size), '[]'::jsonb),
           'page', v_page, 'pageSize', v_size)
    into v_result;
  return v_result;
end $$;

-- ── Operational overview ───────────────────────────────────────────────────
create or replace function public.cf_staff_overview(p_actor text)
returns jsonb language sql stable set search_path = public as $$
  with scoped as (
    select r.*, s.processing_days, d.code as department_code, d.name as department_name
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join departments d on d.id = r.department_id
     where r.department_id in (select cf_staff_read_departments(p_actor))
       and r.chain_confirmed_at is not null
  ), last_chain as (
    select distinct on (a.request_id) a.request_id, a.action
      from request_activity a join scoped s on s.id = a.request_id
     where a.chain_seq is not null
     order by a.request_id, a.chain_seq desc
  )
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'submitted',         (select count(*) from scoped where status = 'SUBMITTED'),
      'under_review',      (select count(*) from scoped where status = 'UNDER_REVIEW'),
      'needs_information', (select count(*) from scoped where status = 'NEEDS_INFORMATION'),
      'approved',          (select count(*) from scoped where status = 'APPROVED'),
      'ready',             (select count(*) from scoped where status = 'READY_FOR_COLLECTION'),
      'assigned_to_me',    (select count(*) from scoped where assignee_address = p_actor
                              and status not in ('COMPLETED', 'REJECTED', 'CANCELLED')),
      'overdue',           (select count(*) from scoped where processing_days is not null
                              and status not in ('COMPLETED', 'REJECTED', 'CANCELLED')
                              and created_at + make_interval(days => processing_days) < now()),
      'resubmitted',       (select count(*) from scoped s join last_chain l on l.request_id = s.id
                             where s.status = 'UNDER_REVIEW' and l.action = 'RESUBMIT'),
      'my_pending_transactions', (select count(*) from request_staff_actions a join scoped s on s.id = a.request_id
                                   where a.actor_address = p_actor and a.state = 'PREPARED'),
      'completed_7d',      (select count(*) from scoped where status = 'COMPLETED'
                              and updated_at > now() - interval '7 days')),
    'workload', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', d.code, 'name', d.name,
               'open', (select count(*) from scoped s where s.department_id = d.id
                          and s.status not in ('COMPLETED', 'REJECTED', 'CANCELLED')),
               'unassigned', (select count(*) from scoped s where s.department_id = d.id and s.assignee_address is null
                                and s.status not in ('COMPLETED', 'REJECTED', 'CANCELLED')),
               'officers', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'address', m.address,
                          'name', (select p.full_name from profiles p where p.address = m.address),
                          'open', (select count(*) from scoped s where s.assignee_address = m.address
                                     and s.status not in ('COMPLETED', 'REJECTED', 'CANCELLED')))
                          order by m.address)
                   from institutional_memberships m
                  where m.department_code = d.code and m.role = 'SERVICE_OFFICER' and m.standing = 'ACTIVE'), '[]'::jsonb))
             order by d.name)
        from departments d where d.id in (select cf_staff_read_departments(p_actor))), '[]'::jsonb),
    'recent_activity', coalesce((
      select jsonb_agg(x order by (x ->> 'at') desc) from (
        select jsonb_build_object('request_id', a.request_id, 'action', a.action,
                                  'from', a.from_status::text, 'to', a.to_status::text,
                                  'actor', coalesce(a.chain_actor, a.actor_address),
                                  'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx,
                                  'on_chain', a.chain_seq is not null, 'at', a.created_at) as x
          from request_activity a join scoped s on s.id = a.request_id
         order by a.created_at desc, a.id desc
         limit 12) t), '[]'::jsonb)
  )
$$;

-- ── Workspace ──────────────────────────────────────────────────────────────
create or replace function public.cf_staff_get_request(p_actor text, p_id text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(row_to_json(x)) from (
    select r.id, r.status::text as status, r.current_revision, r.commitment,
           r.chain_tx, r.chain_confirmed_at, r.chain_updated_seq,
           r.created_at, r.updated_at, r.owner_address, r.assignee_address,
           s.code as service_code, s.name as service_name, s.processing_days,
           d.code as department_code, d.name as department_name,
           c.code as category_code, c.name as category_name,
           case when s.processing_days is null then null
                else r.created_at + make_interval(days => s.processing_days) end as due_at,
           (select jsonb_build_object('full_name', p.full_name, 'student_number', p.student_number,
                                      'programme', p.programme, 'year_of_study', p.year_of_study)
              from profiles p where p.address = r.owner_address) as student,
           (select payload from request_submissions
             where request_id = r.id order by revision desc limit 1) as payload,
           coalesce((select jsonb_agg(jsonb_build_object('revision', rs.revision, 'commitment', rs.commitment,
                                                         'submitted_at', rs.submitted_at) order by rs.revision)
                       from request_submissions rs where rs.request_id = r.id), '[]'::jsonb) as revisions,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', dc.id, 'name', dc.original_name, 'mime_type', dc.mime_type,
                      'size_bytes', dc.size_bytes, 'purpose', dc.purpose, 'attached_at', rd.attached_at,
                      'review', (select jsonb_build_object('status', v.status, 'note', v.note,
                                                           'reviewer', v.reviewer_address, 'at', v.created_at)
                                   from request_document_reviews v
                                  where v.request_id = r.id and v.document_id = dc.id
                                  order by v.created_at desc limit 1)) order by rd.attached_at)
               from request_documents rd join documents dc on dc.id = rd.document_id
              where rd.request_id = r.id and dc.deleted_at is null), '[]'::jsonb) as documents,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'code', q.code, 'label', q.label, 'kind', q.kind::text, 'required', q.required,
                      'document_purpose', q.document_purpose::text,
                      'provided', case when q.kind = 'DOCUMENT' then exists (
                                    select 1 from request_documents rd join documents dc on dc.id = rd.document_id
                                     where rd.request_id = r.id and dc.purpose = q.document_purpose
                                       and dc.deleted_at is null) else null end)
                      order by q.sort_order)
               from service_requirements q where q.service_id = s.id), '[]'::jsonb) as requirements,
           coalesce((
             select jsonb_agg(jsonb_build_object('id', n.id, 'author', n.author_address,
                                                 'author_name', (select p.full_name from profiles p where p.address = n.author_address),
                                                 'body', n.body, 'created_at', n.created_at) order by n.created_at)
               from request_internal_notes n where n.request_id = r.id), '[]'::jsonb) as internal_notes,
           coalesce((
             select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'body', m.body, 'author', m.author_address,
                                                 'chain_seq', m.chain_seq, 'created_at', m.created_at) order by m.created_at)
               from request_messages m where m.request_id = r.id), '[]'::jsonb) as messages,
           coalesce((
             select jsonb_agg(jsonb_build_object('action', a.action, 'from', a.from_status::text, 'to', a.to_status::text,
                                                 'actor', coalesce(a.chain_actor, a.actor_address),
                                                 'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx, 'chain_height', a.chain_height,
                                                 'on_chain', a.chain_seq is not null, 'at', a.created_at)
                              order by a.created_at, a.id)
               from request_activity a where a.request_id = r.id), '[]'::jsonb) as activity,
           coalesce((
             select jsonb_agg(jsonb_build_object('officer', g.officer_address, 'assigned_by', g.assigned_by,
                                                 'assigned_at', g.assigned_at, 'unassigned_at', g.unassigned_at,
                                                 'chain_tx', g.chain_tx, 'active', g.unassigned_at is null)
                              order by g.assigned_at)
               from request_assignments g where g.request_id = r.id), '[]'::jsonb) as assignments,
           coalesce((
             select jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'actor', a.actor_address,
                                                 'target', a.target_address, 'commitment', a.commitment,
                                                 'from', a.from_status::text, 'to', a.to_status::text,
                                                 'created_at', a.created_at) order by a.created_at)
               from request_staff_actions a where a.request_id = r.id and a.state = 'PREPARED'), '[]'::jsonb) as pending_actions
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join service_categories c on c.id = s.category_id
      join departments d on d.id = r.department_id
     where r.id = p_id and r.department_id in (select cf_staff_read_departments(p_actor))
  ) x
$$;

-- ── Prepare an administrative transaction (idempotent per actor) ──────────
create or replace function public.cf_staff_prepare_action(
  p_actor text, p_id text, p_action text, p_from text, p_to text, p_target text,
  p_commitment text, p_salt_hex text, p_record jsonb, p_student_message text, p_private_note text
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  existing request_staff_actions%rowtype;
  v_id uuid;
begin
  select * into r from service_requests where id = p_id for update;
  if not found or r.department_id not in (select cf_staff_work_departments(p_actor)) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if r.owner_address = p_actor then return jsonb_build_object('ok', false, 'reason', 'SELF_ACTION'); end if;
  if r.chain_confirmed_at is null then return jsonb_build_object('ok', false, 'reason', 'NOT_ANCHORED'); end if;
  if r.status::text <> p_from then return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION'); end if;

  select * into existing from request_staff_actions
   where request_id = p_id and actor_address = p_actor and state = 'PREPARED';
  if found then
    if existing.action = p_action and existing.target_address is not distinct from p_target
       and existing.from_status::text = p_from then
      return jsonb_build_object('ok', true, 'id', existing.id, 'reused', true,
                                'commitment', existing.commitment);
    end if;
    update request_staff_actions set state = 'ABANDONED', resolved_at = now() where id = existing.id;
  end if;

  insert into request_staff_actions (request_id, actor_address, action, from_status, to_status, target_address,
                                     commitment, commitment_salt, commitment_record, student_message, private_note)
    values (p_id, p_actor, p_action, p_from::request_status, p_to::request_status, p_target,
            p_commitment, case when p_salt_hex is null then null else decode(p_salt_hex, 'hex') end,
            p_record, p_student_message, p_private_note)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'reused', false, 'commitment', p_commitment);
end $$;

create or replace function public.cf_staff_abandon_action(p_actor text, p_action_id uuid)
returns jsonb language sql set search_path = public as $$
  with u as (
    update request_staff_actions set state = 'ABANDONED', resolved_at = now()
     where id = p_action_id and actor_address = p_actor and state = 'PREPARED'
    returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

create or replace function public.cf_staff_get_action(p_actor text, p_action_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'request_id', a.request_id, 'action', a.action, 'state', a.state,
                            'from', a.from_status::text, 'to', a.to_status::text, 'target', a.target_address,
                            'commitment', a.commitment, 'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx)
    from request_staff_actions a where a.id = p_action_id and a.actor_address = p_actor
$$;

-- ── Project realm state into the private database ─────────────────────────
-- p_entries: the request's realm audit entries newer than chain_updated_seq,
-- as read by the server (GetRequestHistory). Nothing here comes from a
-- browser except p_tx, which is stored as a reference only.
create or replace function public.cf_staff_apply_chain(
  p_id text, p_status text, p_assignee text, p_updated_seq bigint, p_entries jsonb, p_tx text
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  e jsonb;
  v_seq bigint;
  v_actor text;
  v_action text;
  v_commitment text;
  m request_staff_actions%rowtype;
  v_tx text;
  v_officer text;
  v_applied int := 0;
  v_matched jsonb := '[]'::jsonb;
begin
  select * into r from service_requests where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;

  for e in select value from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) order by (value ->> 'seq')::bigint loop
    v_seq := (e ->> 'seq')::bigint;
    continue when v_seq <= coalesce(r.chain_updated_seq, 0);
    continue when exists (select 1 from request_activity where request_id = p_id and chain_seq = v_seq);
    v_actor := e ->> 'actor';
    v_action := e ->> 'action';
    v_commitment := nullif(e ->> 'commitment', '');
    v_tx := case when v_seq = p_updated_seq then p_tx else null end;

    select * into m from request_staff_actions
     where request_id = p_id and state = 'PREPARED' and actor_address = v_actor and action = v_action
       and commitment is not distinct from v_commitment
     order by created_at desc limit 1;

    if found then
      update request_staff_actions set state = 'CONFIRMED', chain_seq = v_seq, chain_tx = v_tx, resolved_at = now()
       where id = m.id;
      v_matched := v_matched || to_jsonb(m.id::text);
      if m.student_message is not null then
        insert into request_messages (request_id, author_address, kind, body, staff_action_id, chain_seq)
          values (p_id, m.actor_address,
                  case m.action when 'REQUEST_INFORMATION' then 'INFORMATION_REQUEST' when 'REJECT' then 'REJECTION'
                                when 'APPROVE' then 'DECISION' when 'MARK_READY_FOR_COLLECTION' then 'COLLECTION'
                                else 'COMPLETION' end,
                  m.student_message, m.id, v_seq);
      end if;
      if m.private_note is not null then
        insert into request_internal_notes (request_id, author_address, body) values (p_id, m.actor_address, m.private_note);
      end if;
    end if;

    if v_action = 'ASSIGN' then
      v_officer := coalesce(case when m.id is not null then m.target_address end,
                            case when v_seq = p_updated_seq then nullif(p_assignee, '') end);
      update request_assignments set unassigned_at = now() where request_id = p_id and unassigned_at is null;
      if v_officer is not null and exists (select 1 from wallet_accounts where address = v_officer)
         and exists (select 1 from wallet_accounts where address = v_actor) then
        insert into request_assignments (request_id, officer_address, assigned_by, chain_tx)
          values (p_id, v_officer, v_actor, v_tx);
        insert into notification_events (kind, request_id, recipient_address, chain_seq)
          values ('OFFICER_ASSIGNED', p_id, v_officer, v_seq);
      end if;
    elsif v_action = 'UNASSIGN' then
      update request_assignments set unassigned_at = now() where request_id = p_id and unassigned_at is null;
    end if;

    insert into request_activity (request_id, actor_address, action, from_status, to_status, chain_tx,
                                  chain_seq, chain_actor, chain_height, staff_action_id)
      values (p_id,
              case when exists (select 1 from wallet_accounts where address = v_actor) then v_actor end,
              left(v_action, 40),
              nullif(e ->> 'from', '')::request_status, nullif(e ->> 'to', '')::request_status,
              v_tx, v_seq, v_actor, nullif(e ->> 'height', '')::bigint,
              case when m.id is not null then m.id end);
    v_applied := v_applied + 1;
  end loop;

  if p_updated_seq <= coalesce(r.chain_updated_seq, 0) and v_applied = 0 then
    -- The realm hasn't moved since the last projection: nothing to change.
    return jsonb_build_object('ok', true, 'applied', 0, 'matched', v_matched);
  end if;

  update service_requests
     set status = p_status::request_status,
         assignee_address = case when nullif(p_assignee, '') is not null
                                   and exists (select 1 from wallet_accounts where address = p_assignee)
                                 then p_assignee end,
         chain_updated_seq = greatest(coalesce(chain_updated_seq, 0), p_updated_seq),
         updated_at = case when v_applied > 0 then now() else updated_at end
   where id = p_id;

  -- A prepared action whose starting state is gone can never confirm.
  update request_staff_actions set state = 'SUPERSEDED', resolved_at = now()
   where request_id = p_id and state = 'PREPARED'
     and (from_status::text <> p_status or (action = 'ASSIGN' and target_address = p_assignee)
          or (action = 'UNASSIGN' and nullif(p_assignee, '') is null));

  return jsonb_build_object('ok', true, 'applied', v_applied, 'matched', v_matched);
end $$;

-- ── Off-chain staff work ───────────────────────────────────────────────────
create or replace function public.cf_staff_add_note(p_actor text, p_id text, p_body text)
returns jsonb language plpgsql set search_path = public as $$
declare v_id uuid;
begin
  if not exists (select 1 from service_requests r
                  where r.id = p_id and r.department_id in (select cf_staff_work_departments(p_actor))) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  insert into request_internal_notes (request_id, author_address, body) values (p_id, p_actor, p_body)
    returning id into v_id;
  insert into request_activity (request_id, actor_address, action) values (p_id, p_actor, 'INTERNAL_NOTE');
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.cf_staff_review_document(
  p_actor text, p_id text, p_document_id uuid, p_status text, p_note text
) returns jsonb language plpgsql set search_path = public as $$
declare v_id uuid;
begin
  if not exists (select 1 from service_requests r
                  where r.id = p_id and r.department_id in (select cf_staff_work_departments(p_actor))) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if not exists (select 1 from request_documents where request_id = p_id and document_id = p_document_id) then
    return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_NOT_FOUND');
  end if;
  insert into request_document_reviews (request_id, document_id, reviewer_address, status, note)
    values (p_id, p_document_id, p_actor, p_status, p_note) returning id into v_id;
  insert into request_activity (request_id, actor_address, action) values (p_id, p_actor, 'DOCUMENT_REVIEW');
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.cf_list_department_officers(p_department_code text)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'address', m.address, 'name', (select p.full_name from profiles p where p.address = m.address))
           order by m.address), '[]'::jsonb)
    from institutional_memberships m
   where m.department_code = p_department_code and m.role = 'SERVICE_OFFICER' and m.standing = 'ACTIVE'
$$;

create or replace function public.cf_staff_notifications(p_actor text, p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x ->> 'at') desc), '[]'::jsonb) from (
    select jsonb_build_object('id', n.id, 'kind', n.kind, 'request_id', n.request_id,
                              'chain_seq', n.chain_seq, 'at', n.created_at,
                              'personal', n.recipient_address = p_actor) as x
      from notification_events n
     where n.recipient_address = p_actor
        or (n.department_id in (select cf_staff_work_departments(p_actor)) and n.recipient_address is null)
     order by n.created_at desc, n.id desc
     limit greatest(1, least(p_limit, 100))
  ) t
$$;

-- ── Student view: add the student-visible correspondence ──────────────────
-- Internal notes and document reviews are never part of this result.
create or replace function public.cf_get_own_request(p_owner text, p_id text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(row_to_json(x)) from (
    select r.id, r.status::text as status, r.current_revision, r.commitment,
           r.chain_tx, r.chain_confirmed_at, r.chain_updated_seq,
           r.cancelled_at, r.cancelled_reason_commitment,
           r.created_at, r.updated_at,
           s.code as service_code, s.name as service_name,
           d.code as department_code, d.name as department_name,
           c.code as category_code,
           (select payload from request_submissions
             where request_id = r.id order by revision desc limit 1) as payload,
           coalesce((
             select jsonb_agg(jsonb_build_object('id', dc.id, 'name', dc.original_name,
                                                 'mimeType', dc.mime_type, 'purpose', dc.purpose,
                                                 'attachedAt', rd.attached_at) order by rd.attached_at)
               from request_documents rd join documents dc on dc.id = rd.document_id
              where rd.request_id = r.id), '[]'::jsonb) as documents,
           coalesce((
             select jsonb_agg(jsonb_build_object('at', a.created_at, 'action', a.action,
                                                 'fromStatus', a.from_status::text, 'toStatus', a.to_status::text,
                                                 'chainTx', a.chain_tx, 'chainSeq', a.chain_seq)
                              order by a.created_at, a.id)
               from request_activity a
              where a.request_id = r.id and a.action not in ('INTERNAL_NOTE', 'DOCUMENT_REVIEW')), '[]'::jsonb) as activity,
           coalesce((
             select jsonb_agg(jsonb_build_object('kind', m.kind, 'body', m.body, 'at', m.created_at,
                                                 'chainSeq', m.chain_seq) order by m.created_at)
               from request_messages m where m.request_id = r.id), '[]'::jsonb) as messages
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join service_categories c on c.id = s.category_id
      join departments d on d.id = r.department_id
     where r.id = p_id and r.owner_address = p_owner
  ) x
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_request_activity_notify', 'cf_staff_read_departments', 'cf_staff_work_departments',
       'cf_staff_list_requests', 'cf_staff_overview', 'cf_staff_get_request', 'cf_staff_prepare_action',
       'cf_staff_abandon_action', 'cf_staff_get_action', 'cf_staff_apply_chain', 'cf_staff_add_note',
       'cf_staff_review_document', 'cf_list_department_officers', 'cf_staff_notifications', 'cf_get_own_request')
  loop
    execute format('revoke all on function %I.%I(%s) from public, anon, authenticated', f.nspname, f.proname, f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %I.%I(%s) to service_role', f.nspname, f.proname, f.sig);
    end if;
  end loop;
end $$;
