-- Prompt 06 (continued) — private document management core.
--
-- Forward-only. Does not modify earlier migrations.
--
--   * documents.service_code / requirement_code link an uploaded document to a
--     configured service_requirements row. The admin-configured catalogue is
--     the authority on required evidence.
--   * cf_validate_request_documents enforces ownership, catalogue linkage,
--     single-request use and required evidence server-side.
--   * cf_register_document validates the catalogue link on upload.
--   * cf_remove_document allows removing a draft, or a document attached to a
--     request open to amendment (NEEDS_INFORMATION). Committed evidence stays.
--   * cf_get_document exposes safe metadata and review status (never notes).
--   * cf_get_own_request adds document requirement code + review status (never
--     staff notes). cf_staff_get_request adds requirement_code.
--   * request_missing_evidence: staff-only record that a configured
--     requirement's evidence is missing, with a private note.
--   * Storage buckets are re-asserted private with limits and MIME lists.

-- ── 1. Catalogue link on documents ──────────────────────────────────────────
alter table public.documents
  add column if not exists service_code     text,
  add column if not exists requirement_code text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'documents_service_requirement_pair') then
    alter table public.documents
      add constraint documents_service_requirement_pair
      check ((service_code is null) = (requirement_code is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'documents_service_code_check') then
    alter table public.documents
      add constraint documents_service_code_check
      check (service_code is null or service_code ~ '^[A-Z][A-Z0-9_]{1,31}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'documents_requirement_code_check') then
    alter table public.documents
      add constraint documents_requirement_code_check
      check (requirement_code is null or requirement_code ~ '^[A-Z][A-Z0-9_]{1,31}$');
  end if;
end $$;

create index if not exists documents_service_requirement_idx
  on public.documents (service_code, requirement_code) where deleted_at is null;

-- ── 2. Missing-evidence records (staff only, private note) ──────────────────
create table if not exists public.request_missing_evidence (
  id                uuid primary key default gen_random_uuid(),
  request_id        text not null references public.service_requests(id) on delete cascade,
  requirement_code  text not null check (requirement_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  reviewer_address  text not null references public.wallet_accounts(address),
  note              text not null check (length(note) between 1 and 1000),
  created_at        timestamptz not null default now()
);
create index if not exists request_missing_evidence_request_idx
  on public.request_missing_evidence (request_id, requirement_code, created_at desc);
create trigger request_missing_evidence_append_only before update or delete on public.request_missing_evidence
  for each row execute function public.cf_forbid_mutation();
alter table public.request_missing_evidence enable row level security;
revoke all on public.request_missing_evidence from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.request_missing_evidence to service_role;
  end if;
end $$;

-- ── 3. Request document validation (authority: service_requirements) ────────
-- Returns { ok: true } or { ok: false, reason, missing? }.
--   DOCUMENT_NOT_FOUND   a document is absent, deleted or belongs to someone else
--   DOCUMENT_IN_USE      attached to another request
--   DOCUMENT_MISMATCH    not linked to this service's configured requirements
--   REQUIRED_DOCUMENTS_MISSING  one or more required DOCUMENT requirements lack evidence
create or replace function public.cf_validate_request_documents(
  p_owner text,
  p_service_code text,
  p_document_ids jsonb,
  p_request_id text default null
) returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_item jsonb;
  v_doc documents%rowtype;
  v_missing jsonb;
  v_service_id uuid;
begin
  if p_document_ids is null then p_document_ids := '[]'::jsonb; end if;
  if jsonb_typeof(p_document_ids) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;

  select id into v_service_id from service_catalogue where code = p_service_code;
  if v_service_id is null then
    return jsonb_build_object('ok', false, 'reason', 'UNKNOWN_SERVICE');
  end if;

  for v_item in select value from jsonb_array_elements(p_document_ids) loop
    select * into v_doc from documents d
     where d.id::text = (v_item #>> '{}')
       and d.owner_address = p_owner
       and d.deleted_at is null;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_NOT_FOUND');
    end if;

    if exists (
      select 1 from request_documents rd
       where rd.document_id = v_doc.id
         and (p_request_id is null or rd.request_id <> p_request_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_IN_USE');
    end if;

    if v_doc.service_code is not null then
      if v_doc.service_code <> p_service_code then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_MISMATCH');
      end if;
      if not exists (
        select 1 from service_requirements q
         where q.service_id = v_service_id
           and q.code = v_doc.requirement_code
           and q.kind = 'DOCUMENT'
      ) then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_MISMATCH');
      end if;
    else
      -- Legacy unlinked document: its purpose must match a configured requirement.
      if v_doc.purpose not in ('TRANSCRIPT_SUPPORT', 'CLEARANCE') or not exists (
        select 1 from service_requirements q
         where q.service_id = v_service_id
           and q.kind = 'DOCUMENT'
           and q.document_purpose = v_doc.purpose
      ) then
        return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_MISMATCH');
      end if;
    end if;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('code', q.code, 'label', q.label) order by q.sort_order), '[]'::jsonb)
    into v_missing
    from service_requirements q
   where q.service_id = v_service_id
     and q.kind = 'DOCUMENT'
     and q.required
     and not exists (
       select 1
         from jsonb_array_elements(p_document_ids) as x(item)
         join documents d on d.id::text = (item #>> '{}')
                          and d.owner_address = p_owner
                          and d.deleted_at is null
        where (d.service_code = p_service_code and d.requirement_code = q.code)
           or (d.service_code is null and d.purpose = q.document_purpose)
     );

  if jsonb_array_length(v_missing) > 0 then
    return jsonb_build_object('ok', false, 'reason', 'REQUIRED_DOCUMENTS_MISSING', 'missing', v_missing);
  end if;

  return jsonb_build_object('ok', true);
end $$;

-- ── 4. Document registration (validates the catalogue link) ─────────────────
drop function if exists public.cf_register_document(
  uuid, text, public.document_purpose, text, text, text, int, text, uuid, text
);

create or replace function public.cf_register_document(
  p_id uuid,
  p_owner text,
  p_purpose public.document_purpose,
  p_object_path text,
  p_original_name text,
  p_mime_type text,
  p_size_bytes int,
  p_sha256 text,
  p_application_id uuid,
  p_uploaded_by text,
  p_service_code text default null,
  p_requirement_code text default null
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_student uuid;
  v_staff uuid;
begin
  if p_purpose = 'VERIFICATION' then
    if p_service_code is not null or p_requirement_code is not null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    select id into v_student from student_verifications
     where id = p_application_id and address = p_owner and status in ('PENDING', 'INFO_REQUESTED');
    if v_student is null then
      select id into v_staff from staff_access_requests
       where id = p_application_id and address = p_owner and status in ('PENDING', 'INFO_REQUESTED');
    end if;
    if v_student is null and v_staff is null then
      return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
    end if;
  elsif p_service_code is not null or p_requirement_code is not null then
    if p_service_code is null or p_requirement_code is null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if p_purpose not in ('TRANSCRIPT_SUPPORT', 'CLEARANCE') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    if not exists (
      select 1 from service_requirements q
        join service_catalogue s on s.id = q.service_id
       where s.code = p_service_code and s.active
         and q.code = p_requirement_code
         and q.kind = 'DOCUMENT'
         and q.document_purpose = p_purpose
    ) then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
  end if;

  insert into documents (id, owner_address, purpose, bucket, object_path, original_name, mime_type, size_bytes,
                         sha256, student_verification_id, staff_access_request_id, uploaded_by,
                         service_code, requirement_code)
  values (p_id, p_owner, p_purpose, cf_bucket_for(p_purpose), p_object_path, p_original_name, p_mime_type,
          p_size_bytes, p_sha256, v_student, v_staff, p_uploaded_by,
          p_service_code, p_requirement_code);
  return jsonb_build_object('ok', true, 'id', p_id, 'bucket', cf_bucket_for(p_purpose));
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── 5. Remove a document (draft or amendment only) ──────────────────────────
create or replace function public.cf_remove_document(p_owner text, p_id uuid)
returns jsonb language plpgsql set search_path = public as $$
declare
  d documents%rowtype;
  v_req record;
begin
  select * into d from documents
   where id = p_id and owner_address = p_owner and deleted_at is null
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;

  if d.purpose = 'VERIFICATION' then
    if exists (
      select 1 from student_verifications v
       where v.id = d.student_verification_id and v.address = p_owner
         and v.status in ('PENDING', 'INFO_REQUESTED')
    ) or exists (
      select 1 from staff_access_requests s
       where s.id = d.staff_access_request_id and s.address = p_owner
         and s.status in ('PENDING', 'INFO_REQUESTED')
    ) then
      update documents set deleted_at = now() where id = p_id;
      return jsonb_build_object('ok', true);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_COMMITTED');
  end if;

  -- Attached documents may be removed only while every request using them is
  -- open to amendment (NEEDS_INFORMATION).
  for v_req in
    select r.id, r.status::text as status, r.owner_address, r.chain_confirmed_at
      from request_documents rd
      join service_requests r on r.id = rd.request_id
     where rd.document_id = p_id
  loop
    if v_req.owner_address <> p_owner then
      return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
    end if;
    if v_req.status <> 'NEEDS_INFORMATION' or v_req.chain_confirmed_at is null then
      return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_COMMITTED');
    end if;
  end loop;

  if exists (
    select 1 from request_owner_actions oa
      join request_documents rd on rd.request_id = oa.request_id
     where rd.document_id = p_id and oa.state = 'PREPARED'
       and exists (select 1 from jsonb_array_elements_text(oa.document_ids) as x(v) where v = p_id::text)
  ) then
    return jsonb_build_object('ok', false, 'reason', 'DOCUMENT_COMMITTED');
  end if;

  delete from request_documents rd
   using service_requests r
   where rd.document_id = p_id
     and r.id = rd.request_id
     and r.owner_address = p_owner
     and r.status = 'NEEDS_INFORMATION';

  update documents set deleted_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ── 6. Document metadata for the protected viewer ───────────────────────────
create or replace function public.cf_get_document(p_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', d.id, 'owner_address', d.owner_address, 'purpose', d.purpose, 'bucket', d.bucket,
    'object_path', d.object_path, 'original_name', d.original_name, 'mime_type', d.mime_type,
    'size_bytes', d.size_bytes, 'sha256', d.sha256, 'created_at', d.created_at,
    'service_code', d.service_code, 'requirement_code', d.requirement_code,
    'review_status', (select v.status from request_document_reviews v
                       where v.document_id = d.id order by v.created_at desc limit 1),
    'application_kind', case when d.student_verification_id is not null then 'STUDENT'
                             when d.staff_access_request_id is not null then 'STAFF' end,
    'application_department_code', (select nullif(details ->> 'requestedDepartmentCode', '')
                                      from staff_access_requests where id = d.staff_access_request_id),
    'request_department_codes', coalesce((
      select jsonb_agg(distinct dep.code)
        from request_documents rd
        join service_requests r on r.id = rd.request_id
        join departments dep on dep.id = r.department_id
       where rd.document_id = d.id), '[]'::jsonb))
    from documents d
   where d.id = p_id and d.deleted_at is null
$$;

-- ── 7. Student view: document requirement + review status (never notes) ────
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
             select jsonb_agg(jsonb_build_object(
                      'id', dc.id, 'name', dc.original_name, 'mimeType', dc.mime_type,
                      'purpose', dc.purpose, 'requirementCode', dc.requirement_code,
                      'reviewStatus', (select v.status from request_document_reviews v
                                       where v.request_id = r.id and v.document_id = dc.id
                                       order by v.created_at desc limit 1),
                      'attachedAt', rd.attached_at) order by rd.attached_at)
               from request_documents rd join documents dc on dc.id = rd.document_id
              where rd.request_id = r.id and dc.deleted_at is null), '[]'::jsonb) as documents,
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

-- ── 8. Staff workspace: requirement link + provided check ───────────────────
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
                      'size_bytes', dc.size_bytes, 'purpose', dc.purpose,
                      'requirement_code', dc.requirement_code, 'attached_at', rd.attached_at,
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
                                     where rd.request_id = r.id and dc.deleted_at is null
                                       and ((dc.requirement_code = q.code and dc.service_code = s.code)
                                            or (dc.requirement_code is null and dc.purpose = q.document_purpose))) else null end,
                      'missing_requested', case when q.kind = 'DOCUMENT' then exists (
                                    select 1 from request_missing_evidence me
                                     where me.request_id = r.id and me.requirement_code = q.code) else null end)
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

-- ── 9. Staff: record missing evidence for a configured requirement ──────────
create or replace function public.cf_staff_request_missing_evidence(
  p_actor text, p_id text, p_requirement_code text, p_note text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_id uuid;
  v_service uuid;
  r service_requests%rowtype;
begin
  select * into r from service_requests where id = p_id;
  if not found or r.department_id not in (select cf_staff_work_departments(p_actor)) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if p_note is null or length(trim(p_note)) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  select service_id into v_service from service_requests where id = p_id;
  if not exists (
    select 1 from service_requirements q
     where q.service_id = v_service and q.code = p_requirement_code and q.kind = 'DOCUMENT'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  insert into request_missing_evidence (request_id, requirement_code, reviewer_address, note)
    values (p_id, p_requirement_code, p_actor, left(trim(p_note), 1000))
    returning id into v_id;
  insert into request_activity (request_id, actor_address, action) values (p_id, p_actor, 'DOCUMENT_REVIEW');
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- ── 10. Grants ──────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_validate_request_documents', 'cf_register_document', 'cf_remove_document',
       'cf_get_document', 'cf_get_own_request', 'cf_staff_get_request',
       'cf_staff_request_missing_evidence')
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%I(%s) to service_role', f.proname, f.sig);
    end if;
  end loop;
end $$;

-- ── 11. Storage: private buckets, limits, MIME restrictions ─────────────────
do $$
declare
  b record;
  has_limits boolean;
begin
  if not exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    return;
  end if;
  has_limits := exists (select 1 from information_schema.columns
                         where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types')
            and exists (select 1 from information_schema.columns
                         where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit');
  for b in select * from (values
      ('verification-documents', 10485760),
      ('transcript-support', 10485760),
      ('clearance-documents', 10485760),
      ('admin-attachments', 10485760)) as v(id, size_limit)
  loop
    if has_limits then
      execute format(
        'insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
         values (%L, %L, false, %s, %L::text[])
         on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                        allowed_mime_types = excluded.allowed_mime_types',
        b.id, b.id, b.size_limit, '{application/pdf,image/jpeg,image/png,image/webp}');
    else
      execute format(
        'insert into storage.buckets (id, name, public) values (%L, %L, false)
         on conflict (id) do update set public = false', b.id, b.id);
    end if;
  end loop;
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    -- No public policies are created: only the server (service role) issues
    -- short-lived signed URLs after authorization.
    execute 'alter table storage.objects enable row level security';
  end if;
end $$;
