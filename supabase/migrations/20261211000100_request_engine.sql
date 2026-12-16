-- CampusFlow Prompt 06: student request engine.
--
--   * two more services (GENERAL_ENQUIRY, DOCUMENT_COLLECTION) + requirements;
--   * a chain_updated_seq column on service_requests so the server can show
--     realm audit linkage without re-reading on every page view;
--   * SQL functions for the request lifecycle:
--       cf_submit_request, cf_confirm_request_anchor, cf_cancel_request,
--       cf_resubmit_request, cf_get_own_request, cf_list_own_requests,
--       cf_public_request_summary.
--
-- All execute privileges are granted to service_role only (see the loop at
-- the end of migration 20261210000100). This migration adds grants for the
-- new functions at its own foot.

alter table public.service_requests
  add column if not exists chain_updated_seq bigint,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_reason_commitment text
    check (cancelled_reason_commitment is null or cancelled_reason_commitment ~ '^[0-9a-f]{64}$');

create unique index if not exists service_requests_commitment_uq
  on public.service_requests (commitment);

-- ── New services (Prompt 06 required list) ──────────────────────────────────
insert into public.service_categories (code, name, description, sort_order) values
  ('ENQUIRY',    'General enquiries', 'Administrative enquiries to departments.', 40),
  ('COLLECTION', 'Document collection', 'Collect documents that are ready for pickup.', 50)
  on conflict (code) do nothing;

insert into public.service_catalogue (code, category_id, department_id, name, description, processing_days)
select v.code, c.id, d.id, v.name, v.description, null::int
  from (values
    ('GENERAL_ENQUIRY',    'ENQUIRY',    'REGISTRY',        'General enquiry',     'Ask a department about an administrative matter.'),
    ('DOCUMENT_COLLECTION','COLLECTION', 'REGISTRY',        'Document collection', 'Request pickup or dispatch of a document that is ready.')
  ) as v(code, category, department, name, description)
  join public.service_categories c on c.code = v.category
  join public.departments d on d.code = v.department
  on conflict (code) do nothing;

insert into public.service_requirements (service_id, code, label, description, kind, required, document_purpose, sort_order)
select s.id, v.code, v.label, v.description, v.kind::public.requirement_kind, v.required,
       v.purpose::public.document_purpose, v.sort_order
  from (values
    ('GENERAL_ENQUIRY',     'SUBJECT',     'Subject', 'A short subject line.', 'FIELD', true, null, 10),
    ('GENERAL_ENQUIRY',     'DETAILS',     'Enquiry details', 'What you need to know. 20–2000 characters.', 'FIELD', true, null, 20),
    ('DOCUMENT_COLLECTION', 'RELATED_REF', 'Related request reference', 'The reference of the earlier request, if any.', 'FIELD', false, null, 10),
    ('DOCUMENT_COLLECTION', 'DELIVERY',    'Pickup or dispatch', 'How you want to receive the document.', 'FIELD', true, null, 20),
    ('DOCUMENT_COLLECTION', 'ACKNOWLEDGE', 'I will present ID on collection', null, 'ACKNOWLEDGEMENT', true, null, 30)
  ) as v(service, code, label, description, kind, required, purpose, sort_order)
  join public.service_catalogue s on s.code = v.service
  on conflict (service_id, code) do nothing;

-- ── Unique open-request guard (per owner + service, non-terminal) ───────────
create unique index if not exists service_requests_open_per_service_uq
  on public.service_requests (owner_address, service_id)
  where status in ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION');

-- ── Request submission ──────────────────────────────────────────────────────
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

  -- Attached documents must belong to the owner.
  if p_documents is not null and jsonb_array_length(p_documents) > 0 then
    for v_doc in select (value #>> '{}')::uuid from jsonb_array_elements(p_documents) loop
      if not exists (select 1 from documents d where d.id = v_doc and d.owner_address = p_owner) then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_NOT_FOUND');
      end if;
    end loop;
  end if;

  insert into service_requests (id, owner_address, service_id, department_id, commitment)
    values (p_id, p_owner, svc_id, dept_id, p_commitment);
  insert into request_submissions (request_id, revision, payload, commitment, commitment_salt, submitted_by)
    values (p_id, 1, p_payload, p_commitment, decode(p_salt_hex, 'hex'), p_owner);
  if p_documents is not null and jsonb_array_length(p_documents) > 0 then
    insert into request_documents (request_id, document_id)
      select p_id, (value #>> '{}')::uuid from jsonb_array_elements(p_documents)
      on conflict do nothing;
  end if;
  insert into request_activity (request_id, actor_address, action, to_status, chain_tx)
    values (p_id, p_owner, 'SUBMIT', 'SUBMITTED', null);

  return jsonb_build_object('ok', true, 'id', p_id);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── Anchor confirmation (after chain read) ──────────────────────────────────
create or replace function public.cf_confirm_request_anchor(
  p_owner text,
  p_id text,
  p_tx text,
  p_updated_seq bigint
) returns jsonb language plpgsql set search_path = public as $$
declare r service_requests%rowtype;
begin
  select * into r from service_requests where id = p_id for update;
  if r.id is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if r.owner_address <> p_owner then return jsonb_build_object('ok', false, 'reason', 'FORBIDDEN'); end if;
  update service_requests
     set chain_tx = coalesce(r.chain_tx, p_tx),
         chain_confirmed_at = coalesce(r.chain_confirmed_at, now()),
         chain_updated_seq = greatest(coalesce(r.chain_updated_seq, 0), p_updated_seq),
         updated_at = now()
   where id = p_id;
  if r.chain_confirmed_at is null then
    insert into request_activity (request_id, actor_address, action, chain_tx)
      values (p_id, p_owner, 'CHAIN_CONFIRMED', p_tx);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ── Off-chain cancellation request (chain cancel is confirmed separately) ──
create or replace function public.cf_cancel_request(
  p_owner text,
  p_id text,
  p_reason_commitment text,
  p_updated_seq bigint
) returns jsonb language plpgsql set search_path = public as $$
declare r service_requests%rowtype;
begin
  select * into r from service_requests where id = p_id for update;
  if r.id is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if r.owner_address <> p_owner then return jsonb_build_object('ok', false, 'reason', 'FORBIDDEN'); end if;
  if r.status not in ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION') then
    return jsonb_build_object('ok', false, 'reason', 'NOT_CANCELLABLE');
  end if;
  update service_requests
     set status = 'CANCELLED', cancelled_at = now(),
         cancelled_reason_commitment = p_reason_commitment,
         chain_updated_seq = greatest(coalesce(r.chain_updated_seq, 0), p_updated_seq),
         updated_at = now()
   where id = p_id;
  insert into request_activity (request_id, actor_address, action, from_status, to_status)
    values (p_id, p_owner, 'CANCEL', r.status, 'CANCELLED');
  return jsonb_build_object('ok', true);
end $$;

-- ── Resubmit after NEEDS_INFORMATION (new revision + commitment) ───────────
create or replace function public.cf_resubmit_request(
  p_owner text,
  p_id text,
  p_commitment text,
  p_salt_hex text,
  p_payload jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare r service_requests%rowtype;
        next_rev int;
begin
  select * into r from service_requests where id = p_id for update;
  if r.id is null then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if r.owner_address <> p_owner then return jsonb_build_object('ok', false, 'reason', 'FORBIDDEN'); end if;
  if r.status <> 'NEEDS_INFORMATION' then return jsonb_build_object('ok', false, 'reason', 'NOT_RESUBMITTABLE'); end if;
  next_rev := r.current_revision + 1;
  update service_requests
     set status = 'UNDER_REVIEW', commitment = p_commitment,
         current_revision = next_rev, updated_at = now()
   where id = p_id;
  insert into request_submissions (request_id, revision, payload, commitment, commitment_salt, submitted_by)
    values (p_id, next_rev, p_payload, p_commitment, decode(p_salt_hex, 'hex'), p_owner);
  insert into request_activity (request_id, actor_address, action, from_status, to_status)
    values (p_id, p_owner, 'RESUBMIT', 'NEEDS_INFORMATION', 'UNDER_REVIEW');
  return jsonb_build_object('ok', true, 'revision', next_rev);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── Owner-scoped reads ──────────────────────────────────────────────────────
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
                                                 'fromStatus', a.from_status::text, 'toStatus', a.to_status::text, 'chainTx', a.chain_tx) order by a.created_at)
               from request_activity a where a.request_id = r.id), '[]'::jsonb) as activity
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join service_categories c on c.id = s.category_id
      join departments d on d.id = r.department_id
     where r.id = p_id and r.owner_address = p_owner
  ) x
$$;

create or replace function public.cf_list_own_requests(p_owner text, p_limit int default 100)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'status', r.status::text, 'service_code', s.code,
      'service_name', s.name, 'department_code', d.code,
      'created_at', r.created_at, 'updated_at', r.updated_at,
      'chain_anchored', r.chain_confirmed_at is not null,
      'needs_action', r.status in ('NEEDS_INFORMATION', 'READY_FOR_COLLECTION')
    ) order by r.updated_at desc), '[]'::jsonb)
    from service_requests r
    join service_catalogue s on s.id = r.service_id
    join departments d on d.id = r.department_id
   where r.owner_address = p_owner
   limit greatest(p_limit, 1)
$$;

-- ── Public verification: no personal data, no payload, no documents ────────
create or replace function public.cf_public_request_summary(p_id text)
returns jsonb language sql stable set search_path = public as $$
  select case when r.id is null then null else jsonb_build_object(
    'id', r.id,
    'status', r.status::text,
    'service_code', s.code,
    'service_name', s.name,
    'department_code', d.code,
    'department_name', d.name,
    'category_code', c.code,
    'commitment', r.commitment,
    'revision', r.current_revision,
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'chain_tx', r.chain_tx,
    'chain_anchored', r.chain_confirmed_at is not null,
    'chain_updated_seq', r.chain_updated_seq
  ) end
    from service_requests r
    left join service_catalogue s on s.id = r.service_id
    left join service_categories c on c.id = s.category_id
    left join departments d on d.id = r.department_id
   where r.id = p_id
$$;

-- ── Grants (service_role only; matches the earlier migration's policy) ─────
do $$
declare f record;
begin
  for f in
    select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_submit_request', 'cf_confirm_request_anchor', 'cf_cancel_request',
       'cf_resubmit_request', 'cf_get_own_request', 'cf_list_own_requests',
       'cf_public_request_summary')
  loop
    execute format('revoke all on function %I.%I(%s) from public, anon, authenticated',
                   f.nspname, f.proname, f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %I.%I(%s) to service_role',
                     f.nspname, f.proname, f.sig);
    end if;
  end loop;
end $$;
