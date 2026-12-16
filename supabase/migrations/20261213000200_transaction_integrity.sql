-- Pre-Prompt 08 remediation — transaction integrity (docs/TRANSACTION_INTEGRITY.md).
--
-- D1  A resubmission no longer changes the request before the realm does.
--     The revised payload waits in request_owner_actions (PREPARED) and only
--     becomes a revision when the realm's RESUBMIT audit entry, with exactly
--     that commitment and the owner as actor, is projected.
-- D3  A cancellation stores ONE salted commitment to the private reason at
--     prepare time; the realm's CANCEL entry must carry that same commitment.
-- D2/I1  Transaction hashes are never taken from the browser. The server
--     finds the transaction that wrote each audit entry on the node itself
--     (the block at the entry's height, the CampusFlowAudit event with that
--     sequence number) and passes it per entry. A missing hash stays NULL.
-- I2  The realm's ASSIGN entry now names the officer (audit `target`); the
--     projection takes the assignee from the entry, not from local guesses.
--
-- cf_staff_apply_chain stays the only writer of chain-driven status.

-- ── Owner (student) transactions: explicit pending state ───────────────────
create table public.request_owner_actions (
  id               uuid primary key default gen_random_uuid(),
  request_id       text not null references public.service_requests(id) on delete cascade,
  owner_address    text not null references public.wallet_accounts(address),
  action           text not null check (action in ('RESUBMIT', 'CANCEL')),
  from_status      public.request_status not null,
  commitment       text check (commitment is null or commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt  bytea check (commitment_salt is null or octet_length(commitment_salt) = 32),
  payload          jsonb,
  reason           text check (reason is null or length(reason) between 1 and 500),
  state            text not null default 'PREPARED'
                     check (state in ('PREPARED', 'CONFIRMED', 'ABANDONED', 'SUPERSEDED', 'EXPIRED')),
  chain_seq        bigint,
  chain_tx         text check (chain_tx is null or chain_tx ~ '^[0-9a-f]{64}$'),
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '1 hour',
  resolved_at      timestamptz,
  check ((commitment is null) = (commitment_salt is null)),
  check (action <> 'RESUBMIT' or (commitment is not null and payload is not null)),
  check (action <> 'CANCEL' or payload is null),
  check ((reason is null) or (commitment is not null))
);
-- One open owner transaction per request.
create unique index request_owner_actions_open_uq
  on public.request_owner_actions (request_id) where state = 'PREPARED';
create unique index request_owner_actions_commitment_uq
  on public.request_owner_actions (commitment) where commitment is not null;

alter table public.request_owner_actions enable row level security;
revoke all on public.request_owner_actions from public, anon, authenticated;

-- Activity rows learn who an administrative action named, and which owner
-- transaction they confirmed.
alter table public.request_activity
  add column if not exists chain_target text check (chain_target is null or chain_target ~ '^g1[02-9ac-hj-np-z]{38}$'),
  add column if not exists owner_action_id uuid references public.request_owner_actions(id);

-- request_activity stays append-only, with one exception: a transaction hash
-- the server could not locate when the row was written may be filled in ONCE,
-- later, by cf_reconcile_chain_tx. Every other column is frozen.
create or replace function public.cf_activity_tx_fill_only()
returns trigger language plpgsql as $$
begin
  if old.chain_tx is null and new.chain_tx is not null
     and (to_jsonb(new) - 'chain_tx') = (to_jsonb(old) - 'chain_tx') then
    return new;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;
drop trigger if exists request_activity_append_only on public.request_activity;
create trigger request_activity_append_only before update on public.request_activity
  for each row execute function public.cf_activity_tx_fill_only();

-- ── Replace the pre-chain write paths (D1, D3) ─────────────────────────────
drop function if exists public.cf_resubmit_request(text, text, text, text, jsonb);
drop function if exists public.cf_cancel_request(text, text, text, bigint);

create or replace function public.cf_owner_prepare_action(
  p_owner text, p_id text, p_action text, p_commitment text, p_salt_hex text, p_payload jsonb, p_reason text
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  existing request_owner_actions%rowtype;
  v_id uuid;
begin
  select * into r from service_requests where id = p_id for update;
  if not found or r.owner_address <> p_owner then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if r.chain_confirmed_at is null then return jsonb_build_object('ok', false, 'reason', 'NOT_ANCHORED'); end if;
  if p_action = 'RESUBMIT' and r.status <> 'NEEDS_INFORMATION' then
    return jsonb_build_object('ok', false, 'reason', 'NOT_RESUBMITTABLE');
  end if;
  if p_action = 'CANCEL' and r.status not in ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION') then
    return jsonb_build_object('ok', false, 'reason', 'NOT_CANCELLABLE');
  end if;

  select * into existing from request_owner_actions where request_id = p_id and state = 'PREPARED';
  if found then
    -- The same transaction asked for again: hand back the SAME commitment
    -- (same salt), so a retry signs exactly what was prepared.
    if existing.expires_at > now() and existing.action = p_action and existing.from_status = r.status
       and existing.payload is not distinct from p_payload and existing.reason is not distinct from p_reason then
      return jsonb_build_object('ok', true, 'id', existing.id, 'reused', true, 'commitment', existing.commitment);
    end if;
    update request_owner_actions
       set state = case when existing.expires_at <= now() then 'EXPIRED' else 'ABANDONED' end, resolved_at = now()
     where id = existing.id;
  end if;

  insert into request_owner_actions (request_id, owner_address, action, from_status, commitment, commitment_salt, payload, reason)
    values (p_id, p_owner, p_action, r.status, p_commitment,
            case when p_salt_hex is null then null else decode(p_salt_hex, 'hex') end, p_payload, p_reason)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'reused', false, 'commitment', p_commitment);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

create or replace function public.cf_owner_get_action(p_owner text, p_action_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'request_id', a.request_id, 'action', a.action, 'state', a.state,
                            'from', a.from_status::text, 'commitment', a.commitment,
                            'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx,
                            'created_at', a.created_at, 'expires_at', a.expires_at)
    from request_owner_actions a where a.id = p_action_id and a.owner_address = p_owner
$$;

create or replace function public.cf_owner_abandon_action(p_owner text, p_action_id uuid)
returns jsonb language sql set search_path = public as $$
  with u as (
    update request_owner_actions set state = 'ABANDONED', resolved_at = now()
     where id = p_action_id and owner_address = p_owner and state = 'PREPARED'
    returning id)
  select jsonb_build_object('ok', exists (select 1 from u))
$$;

-- ── Project realm state (replaces the Prompt 07 version) ───────────────────
-- p_entries: realm audit entries newer than chain_updated_seq, read by the
-- server (GetRequestHistory), each with the transaction hash the server
-- located on the node for it (or null). Nothing here comes from a browser.
drop function if exists public.cf_staff_apply_chain(text, text, text, bigint, jsonb, text);

create or replace function public.cf_staff_apply_chain(
  p_id text, p_status text, p_assignee text, p_updated_seq bigint, p_entries jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  e jsonb;
  v_seq bigint;
  v_actor text;
  v_action text;
  v_commitment text;
  v_target text;
  v_tx text;
  m request_staff_actions%rowtype;
  o request_owner_actions%rowtype;
  v_officer text;
  v_rev int;
  v_applied int := 0;
  v_matched jsonb := '[]'::jsonb;
  v_owner_matched jsonb := '[]'::jsonb;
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
    v_target := nullif(e ->> 'target', '');
    v_tx := nullif(e ->> 'tx', '');

    -- A staff transaction this actor prepared, identified by actor, action
    -- and commitment.
    select * into m from request_staff_actions
     where request_id = p_id and state = 'PREPARED' and actor_address = v_actor and action = v_action
       and commitment is not distinct from v_commitment
       and (v_action <> 'ASSIGN' or target_address is not distinct from v_target)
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

    -- An owner transaction (resubmission or cancellation). The commitment is
    -- unique, so an owner action that was abandoned in the browser but
    -- signed anyway is still recognised; nothing is applied without it.
    o := null;
    if m.id is null and v_actor = r.owner_address and v_action in ('RESUBMIT', 'CANCEL') then
      select * into o from request_owner_actions
       where request_id = p_id and state <> 'CONFIRMED' and owner_address = v_actor and action = v_action
         and commitment is not distinct from v_commitment
       order by (state = 'PREPARED') desc, created_at desc limit 1;
      if found then
        update request_owner_actions set state = 'CONFIRMED', chain_seq = v_seq, chain_tx = v_tx, resolved_at = now()
         where id = o.id;
        v_owner_matched := v_owner_matched || to_jsonb(o.id::text);
        if o.action = 'RESUBMIT' then
          select coalesce(max(revision), 0) + 1 into v_rev from request_submissions where request_id = p_id;
          insert into request_submissions (request_id, revision, payload, commitment, commitment_salt, submitted_by)
            values (p_id, v_rev, o.payload, o.commitment, o.commitment_salt, o.owner_address);
          update service_requests set commitment = o.commitment, current_revision = v_rev where id = p_id;
        else
          update service_requests
             set cancelled_at = coalesce(cancelled_at, now()), cancelled_reason_commitment = o.commitment
           where id = p_id;
        end if;
      end if;
    end if;

    if v_action = 'ASSIGN' then
      -- The realm names the officer (I2). Older entries without a target fall
      -- back to the prepared transaction, then to the realm's current assignee.
      v_officer := coalesce(v_target,
                            case when m.id is not null then m.target_address end,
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
                                  chain_seq, chain_actor, chain_height, staff_action_id, chain_target, owner_action_id)
      values (p_id,
              case when exists (select 1 from wallet_accounts where address = v_actor) then v_actor end,
              left(v_action, 40),
              nullif(e ->> 'from', '')::request_status, nullif(e ->> 'to', '')::request_status,
              v_tx, v_seq, v_actor, nullif(e ->> 'height', '')::bigint,
              m.id, v_target, o.id);
    v_applied := v_applied + 1;
  end loop;

  if p_updated_seq <= coalesce(r.chain_updated_seq, 0) and v_applied = 0 then
    return jsonb_build_object('ok', true, 'applied', 0, 'matched', v_matched, 'owner_matched', v_owner_matched);
  end if;

  update service_requests
     set status = p_status::request_status,
         assignee_address = case when nullif(p_assignee, '') is not null
                                   and exists (select 1 from wallet_accounts where address = p_assignee)
                                 then p_assignee end,
         cancelled_at = case when p_status = 'CANCELLED' then coalesce(cancelled_at, now()) else cancelled_at end,
         chain_updated_seq = greatest(coalesce(chain_updated_seq, 0), p_updated_seq),
         updated_at = case when v_applied > 0 then now() else updated_at end
   where id = p_id;

  -- A prepared transaction whose starting state is gone can never confirm.
  update request_staff_actions set state = 'SUPERSEDED', resolved_at = now()
   where request_id = p_id and state = 'PREPARED'
     and (from_status::text <> p_status or (action = 'ASSIGN' and target_address = p_assignee)
          or (action = 'UNASSIGN' and nullif(p_assignee, '') is null));
  update request_owner_actions set state = 'SUPERSEDED', resolved_at = now()
   where request_id = p_id and state = 'PREPARED' and from_status::text <> p_status;

  return jsonb_build_object('ok', true, 'applied', v_applied, 'matched', v_matched, 'owner_matched', v_owner_matched);
end $$;

-- ── Late reconciliation of a transaction hash (I1 recovery path) ──────────
-- Only fills a hash that is still missing for that exact audit sequence; a
-- recorded hash is never replaced.
create or replace function public.cf_reconcile_chain_tx(p_id text, p_seq bigint, p_tx text)
returns jsonb language plpgsql set search_path = public as $$
declare v_n int := 0; v_k int;
begin
  if p_tx !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'reason', 'INVALID_TX'); end if;
  update request_activity set chain_tx = p_tx where request_id = p_id and chain_seq = p_seq and chain_tx is null;
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  update request_staff_actions set chain_tx = p_tx where request_id = p_id and chain_seq = p_seq and chain_tx is null;
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  update request_owner_actions set chain_tx = p_tx where request_id = p_id and chain_seq = p_seq and chain_tx is null;
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  return jsonb_build_object('ok', true, 'updated', v_n);
end $$;

-- Hashes recorded for one request: what the server still has to locate.
create or replace function public.cf_request_missing_tx(p_id text)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('seq', chain_seq, 'height', chain_height) order by chain_seq), '[]'::jsonb)
    from request_activity
   where request_id = p_id and chain_seq is not null and chain_tx is null and chain_height is not null
$$;

-- The anchoring hash, filled only once and only by the server.
create or replace function public.cf_set_request_anchor_tx(p_id text, p_tx text)
returns jsonb language plpgsql set search_path = public as $$
begin
  if p_tx !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'reason', 'INVALID_TX'); end if;
  update service_requests set chain_tx = p_tx where id = p_id and chain_tx is null;
  return jsonb_build_object('ok', true);
end $$;

-- ── Student view: the open owner transaction (no salt, no payload) ────────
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
               from request_messages m where m.request_id = r.id), '[]'::jsonb) as messages,
           (select jsonb_build_object('id', oa.id, 'action', oa.action, 'from', oa.from_status::text,
                                      'commitment', oa.commitment, 'createdAt', oa.created_at,
                                      'expiresAt', oa.expires_at)
              from request_owner_actions oa
             where oa.request_id = r.id and oa.state = 'PREPARED') as pending_action
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join service_categories c on c.id = s.category_id
      join departments d on d.id = r.department_id
     where r.id = p_id and r.owner_address = p_owner
  ) x
$$;

-- ── Reviewer console: applications by state ───────────────────────────────
-- Institution admins read all; department admins pass their department and
-- see only staff applications for it. Authorisation happens in the server
-- first; this scoping is defence in depth.
create or replace function public.cf_list_applications(
  p_kind public.verification_kind, p_open boolean, p_department_code text, p_limit int
) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x ->> 'created_at')::timestamptz desc), '[]'::jsonb) from (
    select x from (
      select jsonb_build_object(
               'id', v.id, 'kind', 'STUDENT', 'address', v.address, 'status', v.status, 'details', v.details,
               'created_at', v.created_at, 'decided_at', v.decided_at, 'reviewer_address', v.reviewer_address,
               'chain_registered', v.chain_registered_at is not null, 'chain_registration_tx', v.chain_registration_tx,
               'decision_tx', v.decision_tx, 'chain_decision_seq', v.chain_decision_seq,
               'granted_role', null, 'granted_department_code', null, 'requested_department_code', null,
               'document_count', (select count(*) from documents dc where dc.student_verification_id = v.id and dc.deleted_at is null)
             ) as x, v.created_at
        from student_verifications v
       where (p_kind is null or p_kind = 'STUDENT') and p_department_code is null
         and (v.status in ('PENDING', 'INFO_REQUESTED')) = p_open
      union all
      select jsonb_build_object(
               'id', s.id, 'kind', 'STAFF', 'address', s.address, 'status', s.status, 'details', s.details,
               'created_at', s.created_at, 'decided_at', s.decided_at, 'reviewer_address', s.reviewer_address,
               'chain_registered', s.chain_registered_at is not null, 'chain_registration_tx', s.chain_registration_tx,
               'decision_tx', s.decision_tx, 'chain_decision_seq', s.chain_decision_seq,
               'granted_role', s.granted_role, 'granted_department_code', s.granted_department_code,
               'requested_department_code', nullif(s.details ->> 'requestedDepartmentCode', ''),
               'document_count', (select count(*) from documents dc where dc.staff_access_request_id = s.id and dc.deleted_at is null)
             ), s.created_at
        from staff_access_requests s
       where (p_kind is null or p_kind = 'STAFF')
         and (p_department_code is null or s.details ->> 'requestedDepartmentCode' = p_department_code)
         and (s.status in ('PENDING', 'INFO_REQUESTED')) = p_open
    ) u
    order by created_at desc
    limit greatest(1, least(p_limit, 200))
  ) t
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_activity_tx_fill_only', 'cf_owner_prepare_action', 'cf_owner_get_action', 'cf_owner_abandon_action',
       'cf_staff_apply_chain', 'cf_reconcile_chain_tx', 'cf_request_missing_tx', 'cf_set_request_anchor_tx',
       'cf_get_own_request', 'cf_list_applications')
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.sig);
    if f.proname <> 'cf_activity_tx_fill_only' then
      execute format('grant execute on function public.%I(%s) to service_role', f.proname, f.sig);
    end if;
  end loop;
end $$;
