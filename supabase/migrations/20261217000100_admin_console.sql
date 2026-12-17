-- Prompt 05 — institutional reviewer console and administration management.
--
-- Forward-only. Does not modify earlier migrations.
--
-- Adds the private side of institutional administration. The CampusFlow
-- realm stays the authority for every privileged write (CreateDepartment,
-- SetDepartmentActive, CreateService, SetServiceActive, Grant*, RevokeRole,
-- SuspendAccount, ReactivateAccount, WithdrawRegistration). This migration
-- adds only what the realm does not store:
--
--   * catalogue metadata: service eligibility and instructions;
--   * administration listing/upsert functions used after a realm write was
--     confirmed (department/service records, requirements, accounts);
--   * application history for the reviewer console.

-- ── Catalogue metadata the realm does not store ─────────────────────────────
alter table public.service_catalogue
  add column if not exists eligibility  text check (eligibility is null or length(eligibility) <= 500),
  add column if not exists instructions text check (instructions is null or length(instructions) <= 2000);

-- ── Application summary exposes the reviewer note ───────────────────────────
-- The applicant sees the reviewer's note when more information is requested.
create or replace function public.cf_application_summary(p_address text)
returns jsonb language sql stable set search_path = public as $$
  with apps as (
    select id, 'STUDENT'::text as kind, status, created_at, decided_at, reviewer_note, chain_registered_at, commitment
      from student_verifications where address = p_address
    union all
    select id, 'STAFF', status, created_at, decided_at, reviewer_note, chain_registered_at, commitment
      from staff_access_requests where address = p_address
  )
  select jsonb_build_object(
    'open_request', (
      select jsonb_build_object('id', id, 'kind', kind, 'status', status, 'created_at', created_at,
                                'chain_registered_at', chain_registered_at, 'commitment', commitment,
                                'reviewer_note', reviewer_note)
        from apps where status in ('PENDING', 'INFO_REQUESTED') limit 1),
    'last_decision', (
      select jsonb_build_object('id', id, 'kind', kind, 'status', status, 'decided_at', decided_at,
                                'reviewer_note', reviewer_note)
        from apps where status in ('APPROVED', 'REJECTED')
       order by decided_at desc nulls last limit 1)
  )
$$;

create or replace function public.cf_resolve_session(p_token_hash text, p_idle_seconds int)
returns jsonb language plpgsql set search_path = public as $$
declare
  s session_records%rowtype;
  v_status account_status;
  v_apps jsonb;
begin
  select * into s from session_records
   where token_hash = p_token_hash
     and revoked_at is null
     and expires_at > now()
     and absolute_expires_at > now();
  if not found then
    return null;
  end if;

  if s.last_seen_at < now() - interval '60 seconds' then
    update session_records
       set last_seen_at = now(),
           expires_at = least(now() + make_interval(secs => p_idle_seconds), absolute_expires_at)
     where id = s.id
     returning * into s;
  end if;

  select status into v_status from wallet_accounts where address = s.address;
  v_apps := cf_application_summary(s.address);

  return jsonb_build_object(
    'session_id', s.id,
    'address', s.address,
    'chain_id', s.chain_id,
    'created_at', s.created_at,
    'expires_at', s.expires_at,
    'absolute_expires_at', s.absolute_expires_at,
    'account_status', v_status,
    'membership', cf_membership_of(s.address),
    'open_request', v_apps -> 'open_request',
    'last_decision', v_apps -> 'last_decision'
  );
end $$;

-- ── Prepared administrative actions (idempotent retries, commitments) ───────
create table public.admin_actions (
  id              uuid primary key default gen_random_uuid(),
  actor_address   text not null references public.wallet_accounts(address),
  action          text not null check (action in (
                    'GRANT_ROLE', 'REVOKE_ROLE', 'SUSPEND_ACCOUNT', 'REACTIVATE_ACCOUNT',
                    'CREATE_DEPARTMENT', 'SET_DEPARTMENT_ACTIVE', 'UPDATE_DEPARTMENT',
                    'CREATE_SERVICE', 'SET_SERVICE_ACTIVE', 'UPDATE_SERVICE')),
  subject         text not null check (length(subject) between 2 and 160),
  params          jsonb not null default '{}'::jsonb,
  commitment      text check (commitment is null or commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt bytea check (commitment_salt is null or octet_length(commitment_salt) = 32),
  state           text not null default 'PREPARED' check (state in ('PREPARED', 'CONFIRMED', 'ABANDONED', 'SUPERSEDED')),
  chain_seq       bigint,
  chain_tx        text check (chain_tx is null or chain_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz,
  check ((commitment is null) = (commitment_salt is null))
);
create unique index admin_actions_open_uq
  on public.admin_actions (actor_address, action, subject) where state = 'PREPARED';
alter table public.admin_actions enable row level security;
revoke all on public.admin_actions from public, anon, authenticated;

create or replace function public.cf_admin_prepare_action(
  p_actor text, p_action text, p_subject text, p_params jsonb, p_commitment text, p_salt_hex text
) returns jsonb language plpgsql set search_path = public as $$
declare
  existing admin_actions%rowtype;
  v_id uuid;
begin
  insert into wallet_accounts (address) values (p_actor) on conflict (address) do nothing;
  select * into existing from admin_actions
   where actor_address = p_actor and action = p_action and subject = p_subject and state = 'PREPARED'
   for update;
  if found then
    if existing.params = coalesce(p_params, '{}'::jsonb)
       and existing.commitment is not distinct from p_commitment then
      return jsonb_build_object('ok', true, 'id', existing.id, 'reused', true, 'commitment', existing.commitment);
    end if;
    update admin_actions set state = 'SUPERSEDED', resolved_at = now() where id = existing.id;
  end if;
  insert into admin_actions (actor_address, action, subject, params, commitment, commitment_salt)
    values (p_actor, p_action, p_subject, coalesce(p_params, '{}'::jsonb), p_commitment,
            case when p_salt_hex is null then null else decode(p_salt_hex, 'hex') end)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'reused', false, 'commitment', p_commitment);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

create or replace function public.cf_admin_get_action(p_actor text, p_action_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'action', a.action, 'subject', a.subject, 'params', a.params,
                            'commitment', a.commitment, 'state', a.state,
                            'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx)
    from admin_actions a where a.id = p_action_id and a.actor_address = p_actor
$$;

create or replace function public.cf_admin_resolve_action(
  p_actor text, p_action_id uuid, p_state text, p_seq bigint, p_tx text
) returns jsonb language sql set search_path = public as $$
  with u as (
    update admin_actions
       set state = p_state, chain_seq = p_seq, chain_tx = p_tx, resolved_at = now()
     where id = p_action_id and actor_address = p_actor and state = 'PREPARED'
       and p_state in ('CONFIRMED', 'ABANDONED', 'SUPERSEDED')
    returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

-- ── Student-facing catalogue: include the configurable eligibility/instructions ──
create or replace function public.cf_list_services()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', s.code, 'name', s.name, 'description', s.description, 'category_code', c.code,
           'category_name', c.name, 'department_code', d.code, 'processing_days', s.processing_days,
           'eligibility', s.eligibility, 'instructions', s.instructions,
           'requirements', coalesce((
             select jsonb_agg(jsonb_build_object('code', q.code, 'label', q.label, 'kind', q.kind,
                                                 'required', q.required, 'document_purpose', q.document_purpose)
                              order by q.sort_order)
               from service_requirements q where q.service_id = s.id), '[]'::jsonb))
         order by c.sort_order, s.name), '[]'::jsonb)
    from service_catalogue s
    join service_categories c on c.id = s.category_id
    join departments d on d.id = s.department_id
   where s.active and c.active and d.active
$$;

-- ── Full application (reviewer detail) ──────────────────────────────────────
create or replace function public.cf_get_application(p_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('id', id, 'kind', 'STUDENT', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'chain_registration_tx', chain_registration_tx,
                               'reviewer_address', reviewer_address, 'reviewer_note', reviewer_note,
                               'granted_role', null, 'granted_department_code', null,
                               'decision_commitment', decision_commitment,
                               'decision_tx', decision_tx, 'chain_decision_seq', chain_decision_seq,
                               'created_at', created_at, 'decided_at', decided_at)
       from student_verifications where id = p_id),
    (select jsonb_build_object('id', id, 'kind', 'STAFF', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'chain_registration_tx', chain_registration_tx,
                               'reviewer_address', reviewer_address, 'reviewer_note', reviewer_note,
                               'granted_role', granted_role, 'granted_department_code', granted_department_code,
                               'decision_commitment', decision_commitment,
                               'decision_tx', decision_tx, 'chain_decision_seq', chain_decision_seq,
                               'created_at', created_at, 'decided_at', decided_at)
       from staff_access_requests where id = p_id))
$$;

-- All applications for one applicant, newest first (previous decisions).
create or replace function public.cf_application_history(p_address text)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x ->> 'created_at')::timestamptz desc), '[]'::jsonb) from (
    select jsonb_build_object(
             'id', id, 'kind', 'STUDENT', 'status', status, 'created_at', created_at, 'decided_at', decided_at,
             'reviewer_address', reviewer_address, 'reviewer_note', reviewer_note,
             'granted_role', null, 'granted_department_code', null,
             'decision_tx', decision_tx, 'chain_decision_seq', chain_decision_seq,
             'chain_registered', chain_registered_at is not null) as x
      from student_verifications where address = p_address
    union all
    select jsonb_build_object(
             'id', id, 'kind', 'STAFF', 'status', status, 'created_at', created_at, 'decided_at', decided_at,
             'reviewer_address', reviewer_address, 'reviewer_note', reviewer_note,
             'granted_role', granted_role, 'granted_department_code', granted_department_code,
             'decision_tx', decision_tx, 'chain_decision_seq', chain_decision_seq,
             'chain_registered', chain_registered_at is not null)
      from staff_access_requests where address = p_address
  ) t
$$;

-- Records the off-chain application as withdrawn after the realm's
-- WithdrawRegistration entry was verified.
create or replace function public.cf_mark_registration_withdrawn(p_address text)
returns jsonb language plpgsql set search_path = public as $$
declare v_n int := 0; v_k int;
begin
  update student_verifications set status = 'WITHDRAWN', updated_at = now()
   where address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  update staff_access_requests set status = 'WITHDRAWN', updated_at = now()
   where address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  if v_n = 0 then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'updated', v_n);
end $$;

-- ── Departments ─────────────────────────────────────────────────────────────
create or replace function public.cf_admin_departments()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'code', d.code, 'name', d.name, 'description', d.description, 'active', d.active,
           'created_at', d.created_at, 'updated_at', d.updated_at,
           'officers', (select count(*) from institutional_memberships m
                         where m.department_code = d.code and m.role = 'SERVICE_OFFICER' and m.standing = 'ACTIVE'),
           'admins', (select count(*) from institutional_memberships m
                       where m.department_code = d.code and m.role = 'DEPARTMENT_ADMIN' and m.standing = 'ACTIVE'),
           'staff', (select count(*) from institutional_memberships m
                      where m.department_code = d.code and m.role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN')
                        and m.standing = 'ACTIVE'),
           'services', (select count(*) from service_catalogue s where s.department_id = d.id and s.active),
           'open_requests', (select count(*) from service_requests r
                              where r.department_id = d.id
                                and r.status in ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION',
                                                 'APPROVED', 'READY_FOR_COLLECTION'))
         ) order by d.name), '[]'::jsonb)
    from departments d
$$;

create or replace function public.cf_admin_create_department_record(p_code text, p_name text, p_description text)
returns jsonb language plpgsql set search_path = public as $$
declare v_id uuid;
begin
  if p_code !~ '^[A-Z][A-Z0-9_]{1,31}$' then return jsonb_build_object('ok', false, 'reason', 'INVALID_CODE'); end if;
  if p_name is null or length(trim(p_name)) < 2 or length(trim(p_name)) > 120 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  insert into departments (code, name, description, active)
    values (p_code, trim(p_name), nullif(trim(coalesce(p_description, '')), ''), true)
  on conflict (code) do update
    set name = excluded.name, description = excluded.description, updated_at = now()
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.cf_admin_update_department(p_code text, p_name text, p_description text)
returns jsonb language sql set search_path = public as $$
  with u as (
    update departments
       set name = trim(p_name),
           description = nullif(trim(coalesce(p_description, '')), ''),
           updated_at = now()
     where code = p_code
       and length(trim(p_name)) between 2 and 120
    returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

create or replace function public.cf_admin_set_department_active(p_code text, p_active boolean)
returns jsonb language sql set search_path = public as $$
  with u as (
    update departments set active = p_active, updated_at = now() where code = p_code returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

-- ── Service catalogue ───────────────────────────────────────────────────────
create or replace function public.cf_admin_service_categories()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'active', active)
                            order by sort_order, name), '[]'::jsonb)
    from service_categories
$$;

create or replace function public.cf_admin_services()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'code', s.code, 'name', s.name, 'description', s.description,
           'category_code', c.code, 'category_name', c.name,
           'department_id', d.id, 'department_code', d.code, 'department_name', d.name,
           'processing_days', s.processing_days, 'active', s.active, 'eligibility', s.eligibility,
           'instructions', s.instructions, 'created_at', s.created_at, 'updated_at', s.updated_at,
           'requirements', coalesce((
             select jsonb_agg(jsonb_build_object('code', q.code, 'label', q.label, 'description', q.description,
                                                 'kind', q.kind, 'required', q.required,
                                                 'document_purpose', q.document_purpose, 'sort_order', q.sort_order)
                              order by q.sort_order, q.code)
               from service_requirements q where q.service_id = s.id), '[]'::jsonb)
         ) order by c.sort_order, s.name), '[]'::jsonb)
    from service_catalogue s
    join service_categories c on c.id = s.category_id
    join departments d on d.id = s.department_id
$$;

create or replace function public.cf_admin_create_service_record(
  p_code text, p_category_code text, p_department_code text,
  p_name text, p_description text, p_processing_days int, p_eligibility text, p_instructions text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_cat uuid;
  v_dept uuid;
  v_existing uuid;
  v_existing_dept uuid;
  v_id uuid;
begin
  if p_code !~ '^[A-Z][A-Z0-9_]{1,31}$' then return jsonb_build_object('ok', false, 'reason', 'INVALID_CODE'); end if;
  if p_name is null or length(trim(p_name)) < 2 or length(trim(p_name)) > 120 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  select id into v_cat from service_categories where code = p_category_code;
  select id into v_dept from departments where code = p_department_code;
  if v_cat is null or v_dept is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  select id, department_id into v_existing, v_existing_dept from service_catalogue where code = p_code;
  if v_existing is not null then
    if v_existing_dept <> v_dept then
      return jsonb_build_object('ok', false, 'reason', 'DEPARTMENT_MISMATCH');
    end if;
    update service_catalogue
       set name = trim(p_name), description = nullif(trim(coalesce(p_description, '')), ''),
           processing_days = p_processing_days,
           eligibility = nullif(trim(coalesce(p_eligibility, '')), ''),
           instructions = nullif(trim(coalesce(p_instructions, '')), ''),
           category_id = v_cat, updated_at = now()
     where id = v_existing;
    return jsonb_build_object('ok', true, 'id', v_existing, 'updated', true);
  end if;
  insert into service_catalogue (code, category_id, department_id, name, description, processing_days,
                                 active, eligibility, instructions)
    values (p_code, v_cat, v_dept, trim(p_name), nullif(trim(coalesce(p_description, '')), ''),
            p_processing_days, true,
            nullif(trim(coalesce(p_eligibility, '')), ''), nullif(trim(coalesce(p_instructions, '')), ''))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'updated', false);
exception
  when check_violation then return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
end $$;

create or replace function public.cf_admin_update_service(
  p_code text, p_name text, p_description text, p_processing_days int,
  p_eligibility text, p_instructions text, p_category_code text
) returns jsonb language plpgsql set search_path = public as $$
declare v_cat uuid; v_n int;
begin
  if p_name is null or length(trim(p_name)) < 2 or length(trim(p_name)) > 120 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  if p_category_code is not null then
    select id into v_cat from service_categories where code = p_category_code;
    if v_cat is null then return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST'); end if;
  end if;
  update service_catalogue
     set name = trim(p_name), description = nullif(trim(coalesce(p_description, '')), ''),
         processing_days = p_processing_days,
         eligibility = nullif(trim(coalesce(p_eligibility, '')), ''),
         instructions = nullif(trim(coalesce(p_instructions, '')), ''),
         category_id = coalesce(v_cat, category_id), updated_at = now()
   where code = p_code;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n > 0);
exception
  when check_violation then return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
end $$;

create or replace function public.cf_admin_set_service_active(p_code text, p_active boolean)
returns jsonb language sql set search_path = public as $$
  with u as (
    update service_catalogue set active = p_active, updated_at = now() where code = p_code returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

create or replace function public.cf_admin_set_service_requirements(p_code text, p_requirements jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_service uuid;
  r jsonb;
  v_kind text;
  v_purpose text;
  v_idx int := 0;
begin
  select id into v_service from service_catalogue where code = p_code;
  if v_service is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if p_requirements is null or jsonb_typeof(p_requirements) <> 'array' or jsonb_array_length(p_requirements) > 30 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  delete from service_requirements where service_id = v_service;
  for r in select value from jsonb_array_elements(p_requirements) loop
    v_kind := coalesce(r ->> 'kind', '');
    v_purpose := nullif(r ->> 'purpose', '');
    if (r ->> 'code') is null or (r ->> 'code') !~ '^[A-Z][A-Z0-9_]{1,31}$' then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if length(trim(coalesce(r ->> 'label', ''))) not between 2 and 120 then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if v_kind not in ('DOCUMENT', 'FIELD', 'ACKNOWLEDGEMENT') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if v_kind = 'DOCUMENT' and v_purpose not in ('TRANSCRIPT_SUPPORT', 'CLEARANCE', 'ADMIN_ATTACHMENT') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if v_kind <> 'DOCUMENT' then v_purpose := null; end if;
    v_idx := v_idx + 10;
    insert into service_requirements (service_id, code, label, description, kind, required, document_purpose, sort_order)
      values (v_service, r ->> 'code', trim(r ->> 'label'), nullif(trim(coalesce(r ->> 'description', '')), ''),
              v_kind::public.requirement_kind, coalesce((r ->> 'required')::boolean, true),
              v_purpose::public.document_purpose, v_idx);
  end loop;
  return jsonb_build_object('ok', true);
exception
  when unique_violation then return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
  when check_violation or invalid_text_representation then return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
end $$;

-- ── Accounts (staff governance) ─────────────────────────────────────────────
-- Off-chain account lock mirror, applied only after the realm confirmed the
-- SuspendAccount / ReactivateAccount transaction (or for revocation). The lock
-- can only remove access; the realm stays the authority for roles.
create or replace function public.cf_admin_set_account_lock(
  p_address text, p_status public.account_status, p_actor text, p_reason text
) returns jsonb language plpgsql set search_path = public as $$
declare v_n int;
begin
  if p_status not in ('ACTIVE', 'SUSPENDED') then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  update wallet_accounts
     set status = p_status,
         status_reason = nullif(left(coalesce(p_reason, ''), 500), ''),
         status_changed_by = p_actor,
         status_changed_at = now()
   where address = p_address;
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if p_status = 'SUSPENDED' then
    update session_records set revoked_at = now(), revoked_reason = 'ACCOUNT_SUSPENDED'
     where address = p_address and revoked_at is null;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cf_admin_accounts(p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object(
             'address', w.address,
             'name', (select coalesce(nullif(trim(p.preferred_name), ''), p.full_name) from profiles p where p.address = w.address),
             'profile_kind', (select p.kind from profiles p where p.address = w.address),
             'category', coalesce(m.category, 'NONE'),
             'role', coalesce(m.role, 'NONE'),
             'department_code', m.department_code,
             'standing', coalesce(m.standing, 'ACTIVE'),
             'chain_access_state', coalesce(m.chain_access_state, 'UNREGISTERED'),
             'verification', coalesce(m.verification, 'NONE'),
             'account_status', w.status,
             'chain_updated_seq', m.chain_updated_seq,
             'observed_at', m.observed_at
           ) as x
      from wallet_accounts w
      left join institutional_memberships m on m.address = w.address
     order by case coalesce(m.role, 'NONE')
                when 'INSTITUTION_ADMIN' then 0 when 'DEPARTMENT_ADMIN' then 1
                when 'SERVICE_OFFICER' then 2 when 'NONE' then 3 else 4 end,
              w.created_at desc
     limit greatest(1, least(coalesce(p_limit, 200), 500))
  ) t
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_admin_prepare_action', 'cf_admin_get_action', 'cf_admin_resolve_action',
       'cf_application_summary', 'cf_resolve_session',
       'cf_list_services',
       'cf_get_application', 'cf_application_history', 'cf_mark_registration_withdrawn',
       'cf_admin_departments', 'cf_admin_create_department_record', 'cf_admin_update_department',
       'cf_admin_set_department_active', 'cf_admin_service_categories', 'cf_admin_services',
       'cf_admin_create_service_record', 'cf_admin_update_service', 'cf_admin_set_service_active',
       'cf_admin_set_service_requirements', 'cf_admin_set_account_lock', 'cf_admin_accounts')
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%I(%s) to service_role', f.proname, f.sig);
    end if;
  end loop;
end $$;
