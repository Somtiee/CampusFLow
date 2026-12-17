-- Prompt 06 (continued) — request submission / resubmission document enforcement.
--
-- Forward-only. Does not modify earlier migrations.
--
--   * cf_submit_request validates the attached documents against the admin-
--     configured service requirements (cf_validate_request_documents) and
--     refuses a request that lacks required evidence. When the payload has a
--     documentIds field, it must be the same set as the attached list so the
--     salted commitment stored on-chain stays consistent with the attachments.
--   * cf_owner_prepare_action (RESUBMIT) takes the document ids of the new
--     revision. Required evidence is checked at prepare time against the
--     existing attachments plus the new documents; the new documents are
--     attached to the request only once the realm confirms the resubmission
--     in cf_staff_apply_chain.
--   * request_documents records the revision on which a document was attached.
--   * The submission and resubmission responses carry the missing requirement
--     labels when evidence is missing.

-- ── 1. Per-revision attachments ─────────────────────────────────────────────
alter table public.request_documents
  add column if not exists revision int not null default 1 check (revision >= 1);

-- ── 2. Owner resubmission documents ─────────────────────────────────────────
alter table public.request_owner_actions
  add column if not exists document_ids jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'request_owner_actions_document_ids_array') then
    alter table public.request_owner_actions
      add constraint request_owner_actions_document_ids_array
      check (jsonb_typeof(document_ids) = 'array');
  end if;
end $$;

-- ── 3. Request submission with requirement validation ───────────────────────
create or replace function public.cf_submit_request(
  p_owner text,
  p_service_code text,
  p_id text,
  p_commitment text,
  p_salt_hex text,
  p_payload jsonb,
  p_documents jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  svc_id uuid;
  dept_id uuid;
  v_doc uuid;
  v_check jsonb;
begin
  -- Serialise per owner so concurrent submits don't both pass the open check.
  perform pg_advisory_xact_lock(hashtext('cf_submit_request:'||p_owner));

  if not exists (select 1 from wallet_accounts w where w.address = p_owner and w.status = 'ACTIVE') then
    return jsonb_build_object('ok', false, 'reason', 'ACCOUNT_INACTIVE');
  end if;

  select s.id, s.department_id into svc_id, dept_id
    from service_catalogue s join departments d on d.id = s.department_id
   where s.code = p_service_code and s.active and d.active;
  if svc_id is null then
    return jsonb_build_object('ok', false, 'reason', 'UNKNOWN_SERVICE');
  end if;

  if exists (
    select 1 from service_requests r
     where r.owner_address = p_owner and r.service_id = svc_id
       and r.status in ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'REQUEST_ALREADY_OPEN');
  end if;

  if p_documents is null then p_documents := '[]'::jsonb; end if;
  if jsonb_typeof(p_documents) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  -- The commitment covers payload.documentIds when the schema has that field;
  -- the attached list must be the same set (order-insensitive).
  if jsonb_exists(p_payload, 'documentIds') then
    if jsonb_typeof(p_payload -> 'documentIds') <> 'array' then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if (select jsonb_agg(x order by x) from (select distinct value #>> '{}' as x from jsonb_array_elements(p_payload -> 'documentIds')) a)
       is distinct from
       (select jsonb_agg(y order by y) from (select distinct value #>> '{}' as y from jsonb_array_elements(p_documents)) b) then
      return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_MISMATCH');
    end if;
  end if;

  v_check := cf_validate_request_documents(p_owner, p_service_code, p_documents, p_id);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;

  -- Attached documents must belong to the owner.
  if jsonb_array_length(p_documents) > 0 then
    for v_doc in select (value #>> '{}')::uuid from jsonb_array_elements(p_documents) loop
      if not exists (select 1 from documents d where d.id = v_doc and d.owner_address = p_owner and d.deleted_at is null) then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_NOT_FOUND');
      end if;
    end loop;
  end if;

  insert into service_requests (id, owner_address, service_id, department_id, commitment)
    values (p_id, p_owner, svc_id, dept_id, p_commitment);
  insert into request_submissions (request_id, revision, payload, commitment, commitment_salt, submitted_by)
    values (p_id, 1, p_payload, p_commitment, decode(p_salt_hex, 'hex'), p_owner);
  if jsonb_array_length(p_documents) > 0 then
    insert into request_documents (request_id, document_id, revision)
      select p_id, (value #>> '{}')::uuid, 1 from jsonb_array_elements(p_documents)
      on conflict do nothing;
  end if;
  insert into request_activity (request_id, actor_address, action, to_status, chain_tx)
    values (p_id, p_owner, 'SUBMIT', 'SUBMITTED', null);

  return jsonb_build_object('ok', true, 'id', p_id);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── 4. Owner prepare action (RESUBMIT carries documents) ────────────────────
drop function if exists public.cf_owner_prepare_action(text, text, text, text, text, jsonb, text);

create or replace function public.cf_owner_prepare_action(
  p_owner text, p_id text, p_action text, p_commitment text, p_salt_hex text,
  p_payload jsonb, p_reason text, p_documents jsonb default '[]'::jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  existing request_owner_actions%rowtype;
  v_id uuid;
  v_service_code text;
  v_effective jsonb;
  v_check jsonb;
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

  if p_documents is null then p_documents := '[]'::jsonb; end if;
  if jsonb_typeof(p_documents) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  if p_action = 'RESUBMIT' then
    select s.code into v_service_code from service_catalogue s where s.id = r.service_id;

    -- The new revision's documents must match payload.documentIds when present.
    if jsonb_exists(p_payload, 'documentIds') then
      if (select jsonb_agg(x order by x) from (select distinct value #>> '{}' as x from jsonb_array_elements(p_payload -> 'documentIds')) a)
         is distinct from
         (select jsonb_agg(y order by y) from (select distinct value #>> '{}' as y from jsonb_array_elements(p_documents)) b) then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_MISMATCH');
      end if;
    end if;

    -- Evidence already attached to this request stays available for the new
    -- revision; validate the union of existing attachments and new documents.
    select coalesce(jsonb_agg(to_jsonb(ids.v)), '[]'::jsonb) into v_effective
      from (
        select distinct value #>> '{}' as v from jsonb_array_elements(p_documents)
        union
        select dc.id::text as v
          from request_documents rd join documents dc on dc.id = rd.document_id
         where rd.request_id = p_id and dc.deleted_at is null
      ) ids;
    v_check := cf_validate_request_documents(p_owner, v_service_code, v_effective, p_id);
    if not (v_check ->> 'ok')::boolean then
      return v_check;
    end if;
  end if;

  select * into existing from request_owner_actions where request_id = p_id and state = 'PREPARED';
  if found then
    if existing.expires_at > now() and existing.action = p_action and existing.from_status = r.status
       and existing.payload is not distinct from p_payload and existing.reason is not distinct from p_reason
       and existing.document_ids is not distinct from p_documents then
      return jsonb_build_object('ok', true, 'id', existing.id, 'reused', true, 'commitment', existing.commitment);
    end if;
    update request_owner_actions
       set state = case when existing.expires_at <= now() then 'EXPIRED' else 'ABANDONED' end, resolved_at = now()
     where id = existing.id;
  end if;

  insert into request_owner_actions (request_id, owner_address, action, from_status, commitment, commitment_salt,
                                     payload, reason, document_ids)
    values (p_id, p_owner, p_action, r.status, p_commitment,
            case when p_salt_hex is null then null else decode(p_salt_hex, 'hex') end, p_payload, p_reason,
            p_documents)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'reused', false, 'commitment', p_commitment);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── 5. Project realm state: attach resubmission documents on confirmation ──
-- Replaces the 20261214000100 version. Only the RESUBMIT block changes: it
-- now attaches request_owner_actions.document_ids to the request at the new
-- revision once the realm confirms the commitment they belong to.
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
  v_from text;
  v_to text;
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
    v_from := nullif(e ->> 'from', '');
    v_to := nullif(e ->> 'to', '');

    select * into m from request_staff_actions a
     where a.request_id = p_id and a.actor_address = v_actor and a.action = v_action
       and a.state <> 'CONFIRMED' and a.chain_seq is null
       and ((v_commitment is not null and a.commitment = v_commitment)
            or (v_commitment is null and a.commitment is null
                and (v_action <> 'ASSIGN' or a.target_address is not distinct from v_target)
                and (v_from is null or a.from_status::text = v_from)
                and (v_to is null or a.to_status::text = v_to)))
       and (v_from is null or a.from_status::text = v_from)
       and (v_to is null or a.to_status::text = v_to)
     order by
       case
         when a.phase = 'BROADCAST_UNKNOWN' or a.reported_tx is not null then 0
         when a.phase = 'AWAITING_SIGNATURE' then 1
         when a.state = 'PREPARED' then 2
         when a.state = 'SUPERSEDED' then 3
         when a.state = 'EXPIRED' then 4
         when a.state = 'FAILED' then 5
         else 6 end,
       a.created_at desc
     limit 1;

    if found then
      update request_staff_actions
         set state = 'CONFIRMED', phase = 'CONFIRMED', chain_seq = v_seq,
             chain_tx = v_tx, resolved_at = now()
       where id = m.id;
      v_matched := v_matched || to_jsonb(m.id::text);
      if m.student_message is not null then
        insert into request_messages (request_id, author_address, kind, body, staff_action_id, chain_seq)
          values (p_id, m.actor_address,
                  case m.action when 'REQUEST_INFORMATION' then 'INFORMATION_REQUEST' when 'REJECT' then 'REJECTION'
                                when 'APPROVE' then 'DECISION' when 'MARK_READY_FOR_COLLECTION' then 'COLLECTION'
                                else 'COMPLETION' end,
                  m.student_message, m.id, v_seq)
          on conflict do nothing;
      end if;
      if m.private_note is not null then
        insert into request_internal_notes (request_id, author_address, body)
          values (p_id, m.actor_address, m.private_note);
      end if;
    end if;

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
          -- Attach the new revision's documents only now that the realm has
          -- confirmed the commitment they belong to. Documents already attached
          -- keep their original attachment revision.
          if o.document_ids is not null and jsonb_array_length(o.document_ids) > 0 then
            insert into request_documents (request_id, document_id, revision)
              select p_id, (value #>> '{}')::uuid, v_rev
                from jsonb_array_elements(o.document_ids)
               where exists (select 1 from documents d
                              where d.id = (value #>> '{}')::uuid
                                and d.owner_address = r.owner_address
                                and d.deleted_at is null)
              on conflict (request_id, document_id) do nothing;
          end if;
        else
          update service_requests
             set cancelled_at = coalesce(cancelled_at, now()), cancelled_reason_commitment = o.commitment
           where id = p_id;
        end if;
      end if;
    end if;

    if v_action = 'ASSIGN' then
      v_officer := coalesce(v_target,
                            case when m.id is not null then m.target_address end,
                            case when v_seq = p_updated_seq then nullif(p_assignee, '') end);
      update request_assignments set unassigned_at = now() where request_id = p_id and unassigned_at is null;
      if v_officer is not null and exists (select 1 from wallet_accounts where address = v_officer)
         and exists (select 1 from wallet_accounts where address = v_actor) then
        insert into request_assignments (request_id, officer_address, assigned_by, chain_tx)
          values (p_id, v_officer, v_actor, v_tx);
        insert into notification_events (kind, request_id, recipient_address, chain_seq, idempotency_key, staff_action_id, delivery_status)
          values ('OFFICER_ASSIGNED', p_id, v_officer, v_seq,
                  'request:' || p_id || ':seq:' || v_seq || ':officer_assigned',
                  case when m.id is not null then m.id end, 'PENDING')
          on conflict do nothing;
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

  update request_staff_actions
     set state = 'SUPERSEDED', phase = 'SUPERSEDED', superseded_at = coalesce(superseded_at, now()),
         resolved_at = case
           when phase in ('AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN') or reported_tx is not null then null
           else now() end
   where request_id = p_id and state = 'PREPARED'
     and (from_status::text <> p_status or (action = 'ASSIGN' and target_address = p_assignee)
          or (action = 'UNASSIGN' and nullif(p_assignee, '') is null));
  update request_owner_actions set state = 'SUPERSEDED', resolved_at = now()
   where request_id = p_id and state = 'PREPARED' and from_status::text <> p_status;

  return jsonb_build_object('ok', true, 'applied', v_applied, 'matched', v_matched, 'owner_matched', v_owner_matched);
end $$;

-- ── 6. Grants ───────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_submit_request', 'cf_owner_prepare_action', 'cf_staff_apply_chain')
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%I(%s) to service_role', f.proname, f.sig);
    end if;
  end loop;
end $$;
