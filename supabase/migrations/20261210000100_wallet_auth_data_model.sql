-- CampusFlow: wallet-first auth hardening, realm-backed roles and the
-- institutional data model (Prompt 05). See docs/AUTH_DATA_ARCHITECTURE.md.
--
-- Evolves 20261208000100_identity_foundation.sql; does not rewrite it.
--
-- Access model (unchanged): only the server, with the Supabase secret key
-- (service_role), reaches these tables. The secret key BYPASSES RLS, so RLS
-- is not what protects server queries: the server's permission layer and
-- the actor-scoped functions below are. RLS is enabled everywhere with no
-- policies and anon/authenticated hold no privileges, so a leaked
-- publishable key or an exposed PostgREST endpoint reads nothing.
--
-- Roles are NOT stored here as editable state. institutional_memberships is a
-- cache of the CampusFlow realm, written only by the server right after it
-- has read the chain (cf_record_chain_membership).

-- ── Retire the interim off-chain role registry (supersedes ADR-011) ──────────
drop function if exists public.cf_bootstrap_institution_admin(text);
alter table public.role_assignments rename to legacy_interim_role_assignments;
comment on table public.legacy_interim_role_assignments is
  'Retired by Prompt 05. Roles come from the CampusFlow realm; nothing reads this table.';

-- Department codes follow the realm rule (isCode): 2-32 of A-Z, 0-9, _, starting with a letter.
alter table public.departments drop constraint if exists departments_code_check;
alter table public.departments add constraint departments_code_check check (code ~ '^[A-Z][A-Z0-9_]{1,31}$');
alter table public.departments add column if not exists description text check (length(description) <= 500);
alter table public.departments add column if not exists updated_at timestamptz not null default now();

-- ── Sessions → session_records ──────────────────────────────────────────────
alter table public.sessions rename to session_records;
alter index public.sessions_address_active_idx rename to session_records_address_active_idx;
alter table public.session_records
  add column if not exists rotated_at timestamptz,
  add column if not exists rotation_count int not null default 0,
  add column if not exists ip_hash text;
create index if not exists session_records_expiry_idx on public.session_records (absolute_expires_at);

-- ── Security: auth events, access audit, rate limits ─────────────────────────
create type public.auth_event_type as enum (
  'CHALLENGE_ISSUED', 'SIGN_IN_SUCCEEDED', 'SIGN_IN_FAILED', 'RATE_LIMITED',
  'SIGNED_OUT', 'SIGNED_OUT_EVERYWHERE', 'SESSION_ROTATED', 'SESSION_REVOKED',
  'WALLET_CHANGED', 'NETWORK_CHANGED', 'WALLET_LOCKED', 'WALLET_DISCONNECTED'
);

create table public.authentication_events (
  id               bigint generated always as identity primary key,
  event_type       public.auth_event_type not null,
  address          text check (address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  session_id       uuid references public.session_records(id) on delete set null,
  reason           text check (length(reason) <= 64),
  ip_hash          text check (length(ip_hash) <= 64),
  user_agent_hash  text check (length(user_agent_hash) <= 64),
  created_at       timestamptz not null default now()
);
create index authentication_events_address_idx on public.authentication_events (address, created_at desc);
create index authentication_events_created_idx on public.authentication_events (created_at);

create table public.access_audit_logs (
  id             bigint generated always as identity primary key,
  actor_address  text check (actor_address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  action         text not null check (length(action) between 3 and 64),
  resource_type  text not null check (length(resource_type) between 3 and 40),
  resource_id    text check (length(resource_id) <= 80),
  outcome        text not null check (outcome in ('ALLOWED', 'DENIED')),
  reason         text check (length(reason) <= 64),
  created_at     timestamptz not null default now()
);
create index access_audit_logs_actor_idx on public.access_audit_logs (actor_address, created_at desc);
create index access_audit_logs_resource_idx on public.access_audit_logs (resource_type, resource_id, created_at desc);

create table public.rate_limits (
  bucket        text not null check (length(bucket) between 3 and 160),
  window_start  timestamptz not null,
  hits          int not null default 0,
  primary key (bucket, window_start)
);
create index rate_limits_window_idx on public.rate_limits (window_start);

-- Audit tables are append-only, even for the server.
create or replace function public.cf_forbid_mutation()
returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;

create trigger authentication_events_append_only before update or delete on public.authentication_events
  for each row execute function public.cf_forbid_mutation();
create trigger access_audit_logs_append_only before update or delete on public.access_audit_logs
  for each row execute function public.cf_forbid_mutation();

-- ── Chain membership mirror ──────────────────────────────────────────────────
create table public.institutional_memberships (
  address             text primary key references public.wallet_accounts(address),
  chain_access_state  text not null check (chain_access_state in (
                        'UNREGISTERED', 'PENDING_VERIFICATION', 'VERIFICATION_REJECTED',
                        'REGISTRATION_WITHDRAWN', 'VERIFIED_STUDENT', 'SERVICE_OFFICER',
                        'DEPARTMENT_ADMIN', 'INSTITUTION_ADMIN', 'ROLE_REVOKED', 'SUSPENDED')),
  category            text not null check (category in ('NONE', 'STUDENT', 'STAFF')),
  verification        text not null check (verification in ('NONE', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'WITHDRAWN')),
  role                text not null check (role in ('NONE', 'SERVICE_OFFICER', 'DEPARTMENT_ADMIN', 'INSTITUTION_ADMIN')),
  department_code     text check (department_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  standing            text not null check (standing in ('ACTIVE', 'SUSPENDED')),
  commitment          text check (commitment ~ '^[0-9a-f]{64}$'),
  chain_updated_seq   bigint,
  realm_path          text not null,
  chain_id            text not null,
  observed_at         timestamptz not null,
  check ((role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN')) = (department_code is not null))
);
create index institutional_memberships_role_idx on public.institutional_memberships (role, department_code) where role <> 'NONE';

-- ── Profiles (private personal data; never on-chain) ─────────────────────────
create table public.profiles (
  address              text primary key references public.wallet_accounts(address),
  kind                 public.verification_kind not null,
  full_name            text not null check (length(full_name) between 2 and 120),
  preferred_name       text check (length(preferred_name) <= 60),
  institutional_email  text not null check (length(institutional_email) <= 254),
  phone                text check (length(phone) <= 20),
  student_number       text check (student_number ~ '^[A-Za-z0-9/-]{3,32}$'),
  staff_number         text check (staff_number ~ '^[A-Za-z0-9/-]{3,32}$'),
  programme            text check (length(programme) <= 120),
  year_of_study        text check (length(year_of_study) <= 16),
  position             text check (length(position) <= 120),
  department_label     text check (length(department_label) <= 120),
  source_application   uuid not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check ((kind = 'STUDENT') = (student_number is not null)),
  check ((kind = 'STAFF') = (staff_number is not null))
);
create unique index profiles_email_uq on public.profiles (lower(institutional_email));
create unique index profiles_student_number_uq on public.profiles (upper(student_number)) where student_number is not null;
create unique index profiles_staff_number_uq on public.profiles (upper(staff_number)) where staff_number is not null;

-- ── Applications: split verification_requests by kind ────────────────────────
create table public.student_verifications (
  id                     uuid primary key default gen_random_uuid(),
  address                text not null references public.wallet_accounts(address),
  details                jsonb not null,
  status                 public.verification_status not null default 'PENDING',
  commitment             text not null unique check (commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt        bytea not null check (octet_length(commitment_salt) = 32),
  chain_registered_at    timestamptz,
  chain_registration_tx  text check (chain_registration_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  reviewer_address       text references public.wallet_accounts(address),
  reviewer_note          text check (length(reviewer_note) <= 1000),
  decision_commitment    text check (decision_commitment ~ '^[0-9a-f]{64}$'),
  decision_salt          bytea check (octet_length(decision_salt) = 32),
  decision_tx            text check (decision_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  chain_decision_seq     bigint,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  decided_at             timestamptz,
  check (reviewer_address is null or reviewer_address <> address),
  check ((status in ('APPROVED', 'REJECTED')) = (decided_at is not null) or status = 'WITHDRAWN')
);
create unique index student_verifications_open_uq on public.student_verifications (address)
  where status in ('PENDING', 'INFO_REQUESTED');
create index student_verifications_queue_idx on public.student_verifications (status, created_at);

create table public.staff_access_requests (
  id                       uuid primary key default gen_random_uuid(),
  address                  text not null references public.wallet_accounts(address),
  details                  jsonb not null,
  status                   public.verification_status not null default 'PENDING',
  commitment               text not null unique check (commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt          bytea not null check (octet_length(commitment_salt) = 32),
  chain_registered_at      timestamptz,
  chain_registration_tx    text check (chain_registration_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  granted_role             text check (granted_role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN', 'INSTITUTION_ADMIN')),
  granted_department_code  text check (granted_department_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  reviewer_address         text references public.wallet_accounts(address),
  reviewer_note            text check (length(reviewer_note) <= 1000),
  decision_commitment      text check (decision_commitment ~ '^[0-9a-f]{64}$'),
  decision_salt            bytea check (octet_length(decision_salt) = 32),
  decision_tx              text check (decision_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  chain_decision_seq       bigint,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  decided_at               timestamptz,
  check (reviewer_address is null or reviewer_address <> address),
  check (status <> 'APPROVED' or granted_role is not null),
  check (granted_role is null or (granted_role = 'INSTITUTION_ADMIN') = (granted_department_code is null))
);
create unique index staff_access_requests_open_uq on public.staff_access_requests (address)
  where status in ('PENDING', 'INFO_REQUESTED');
create index staff_access_requests_queue_idx on public.staff_access_requests (status, created_at);

insert into public.student_verifications
  (id, address, details, status, commitment, commitment_salt, reviewer_address, reviewer_note, created_at, updated_at, decided_at)
select id, address, details, status, commitment, commitment_salt, reviewer_address, reviewer_note, created_at,
       coalesce(decided_at, created_at), case when status in ('APPROVED', 'REJECTED') then coalesce(decided_at, created_at) end
  from public.verification_requests where kind = 'STUDENT';
-- Legacy approved staff requests carried no granted role; keep them as decided history only.
insert into public.staff_access_requests
  (id, address, details, status, commitment, commitment_salt, reviewer_address, reviewer_note, created_at, updated_at, decided_at)
select id, address, details,
       case when status = 'APPROVED' then 'WITHDRAWN'::public.verification_status else status end,
       commitment, commitment_salt, reviewer_address, reviewer_note, created_at,
       coalesce(decided_at, created_at), case when status = 'REJECTED' then coalesce(decided_at, created_at) end
  from public.verification_requests where kind = 'STAFF';
drop table public.verification_requests;

-- ── Private documents ────────────────────────────────────────────────────────
create type public.document_purpose as enum ('VERIFICATION', 'TRANSCRIPT_SUPPORT', 'CLEARANCE', 'ADMIN_ATTACHMENT');

create or replace function public.cf_bucket_for(p_purpose public.document_purpose)
returns text language sql immutable as $$
  select case p_purpose
    when 'VERIFICATION'       then 'verification-documents'
    when 'TRANSCRIPT_SUPPORT' then 'transcript-support'
    when 'CLEARANCE'          then 'clearance-documents'
    when 'ADMIN_ATTACHMENT'   then 'admin-attachments'
  end
$$;

create table public.documents (
  id                       uuid primary key default gen_random_uuid(),
  owner_address            text not null references public.wallet_accounts(address),
  purpose                  public.document_purpose not null,
  bucket                   text not null,
  object_path              text not null check (object_path ~ '^g1[02-9ac-hj-np-z]{38}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'),
  original_name            text not null check (length(original_name) between 1 and 160),
  mime_type                text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes               int not null check (size_bytes > 0 and size_bytes <= 10485760),
  sha256                   text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  student_verification_id  uuid references public.student_verifications(id),
  staff_access_request_id  uuid references public.staff_access_requests(id),
  uploaded_by              text not null references public.wallet_accounts(address),
  created_at               timestamptz not null default now(),
  deleted_at               timestamptz,
  unique (bucket, object_path),
  check (bucket = public.cf_bucket_for(purpose)),
  check (split_part(object_path, '/', 1) = owner_address),
  check (num_nonnulls(student_verification_id, staff_access_request_id) <= 1),
  check (purpose = 'VERIFICATION' or num_nonnulls(student_verification_id, staff_access_request_id) = 0)
);
create index documents_owner_idx on public.documents (owner_address, created_at desc) where deleted_at is null;
create index documents_student_verification_idx on public.documents (student_verification_id) where student_verification_id is not null;
create index documents_staff_request_idx on public.documents (staff_access_request_id) where staff_access_request_id is not null;

-- ── Services ─────────────────────────────────────────────────────────────────
create table public.service_categories (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  name        text not null check (length(name) between 2 and 80),
  description text check (length(description) <= 500),
  sort_order  int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.service_catalogue (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  category_id      uuid not null references public.service_categories(id),
  department_id    uuid not null references public.departments(id),
  name             text not null check (length(name) between 2 and 120),
  description      text check (length(description) <= 2000),
  processing_days  int check (processing_days between 0 and 365),
  active           boolean not null default true,
  chain_registered boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index service_catalogue_department_idx on public.service_catalogue (department_id) where active;
create index service_catalogue_category_idx on public.service_catalogue (category_id) where active;

create type public.requirement_kind as enum ('DOCUMENT', 'FIELD', 'ACKNOWLEDGEMENT');

create table public.service_requirements (
  id                 uuid primary key default gen_random_uuid(),
  service_id         uuid not null references public.service_catalogue(id) on delete cascade,
  code               text not null check (code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  label              text not null check (length(label) between 2 and 120),
  description        text check (length(description) <= 1000),
  kind               public.requirement_kind not null,
  required           boolean not null default true,
  document_purpose   public.document_purpose,
  sort_order         int not null default 0,
  unique (service_id, code),
  check ((kind = 'DOCUMENT') = (document_purpose is not null))
);

-- ── Requests (private side of the realm's request engine) ────────────────────
create type public.request_status as enum (
  'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION', 'APPROVED',
  'READY_FOR_COLLECTION', 'COMPLETED', 'REJECTED', 'CANCELLED'
);

create table public.service_requests (
  id                  text primary key check (id ~ '^[A-Z0-9](?:[A-Z0-9]|-(?=[A-Z0-9])){7,63}$'),
  owner_address       text not null references public.wallet_accounts(address),
  service_id          uuid not null references public.service_catalogue(id),
  department_id       uuid not null references public.departments(id),
  status              public.request_status not null default 'SUBMITTED',
  current_revision    int not null default 1 check (current_revision >= 1),
  commitment          text not null check (commitment ~ '^[0-9a-f]{64}$'),
  assignee_address    text references public.wallet_accounts(address),
  chain_tx            text check (chain_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$'),
  chain_confirmed_at  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (assignee_address is null or assignee_address <> owner_address)
);
create index service_requests_owner_idx on public.service_requests (owner_address, created_at desc);
create index service_requests_department_idx on public.service_requests (department_id, status, created_at);
create index service_requests_assignee_idx on public.service_requests (assignee_address) where assignee_address is not null;

create table public.request_submissions (
  id               uuid primary key default gen_random_uuid(),
  request_id       text not null references public.service_requests(id) on delete cascade,
  revision         int not null check (revision >= 1),
  payload          jsonb not null,
  commitment       text not null check (commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt  bytea not null check (octet_length(commitment_salt) = 32),
  submitted_by     text not null references public.wallet_accounts(address),
  submitted_at     timestamptz not null default now(),
  unique (request_id, revision)
);

create table public.request_documents (
  request_id      text not null references public.service_requests(id) on delete cascade,
  document_id     uuid not null references public.documents(id),
  requirement_id  uuid references public.service_requirements(id),
  revision        int not null default 1,
  attached_at     timestamptz not null default now(),
  primary key (request_id, document_id)
);
create index request_documents_document_idx on public.request_documents (document_id);

create table public.request_assignments (
  id               uuid primary key default gen_random_uuid(),
  request_id       text not null references public.service_requests(id) on delete cascade,
  officer_address  text not null references public.wallet_accounts(address),
  assigned_by      text not null references public.wallet_accounts(address),
  assigned_at      timestamptz not null default now(),
  unassigned_at    timestamptz,
  chain_tx         text
);
create unique index request_assignments_active_uq on public.request_assignments (request_id) where unassigned_at is null;
create index request_assignments_officer_idx on public.request_assignments (officer_address) where unassigned_at is null;

create table public.request_internal_notes (
  id              uuid primary key default gen_random_uuid(),
  request_id      text not null references public.service_requests(id) on delete cascade,
  author_address  text not null references public.wallet_accounts(address),
  body            text not null check (length(body) between 1 and 4000),
  created_at      timestamptz not null default now()
);
create index request_internal_notes_request_idx on public.request_internal_notes (request_id, created_at);

create table public.request_activity (
  id             bigint generated always as identity primary key,
  request_id     text not null references public.service_requests(id) on delete cascade,
  actor_address  text references public.wallet_accounts(address),
  action         text not null check (length(action) between 3 and 40),
  from_status    public.request_status,
  to_status      public.request_status,
  chain_tx       text,
  created_at     timestamptz not null default now()
);
create index request_activity_request_idx on public.request_activity (request_id, created_at);
create trigger request_activity_append_only before update on public.request_activity
  for each row execute function public.cf_forbid_mutation();

-- ── Lock down: RLS on every table, nothing for anon/authenticated ────────────
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
      execute format('alter default privileges in schema public revoke all on functions from %I', r);
    end if;
  end loop;
end $$;
revoke all on public.legacy_interim_role_assignments from public;

-- ── Sign-in and sessions ─────────────────────────────────────────────────────
create or replace function public.cf_record_auth_event(
  p_type public.auth_event_type, p_address text, p_session_id uuid, p_reason text,
  p_ip_hash text, p_user_agent_hash text
) returns jsonb language plpgsql set search_path = public as $$
begin
  insert into authentication_events (event_type, address, session_id, reason, ip_hash, user_agent_hash)
  values (p_type, p_address, p_session_id, left(p_reason, 64), p_ip_hash, p_user_agent_hash);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cf_complete_sign_in(
  p_nonce text, p_address text, p_chain_id text, p_token_hash text,
  p_idle_seconds int, p_absolute_seconds int, p_user_agent_hash text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_session_id uuid;
  v_new boolean;
begin
  update auth_challenges
     set consumed_at = now()
   where nonce = p_nonce
     and address = p_address
     and chain_id = p_chain_id
     and consumed_at is null
     and expires_at > now();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'CHALLENGE_CONSUMED');
  end if;

  v_new := not exists (select 1 from wallet_accounts where address = p_address);
  insert into wallet_accounts (address, last_sign_in_at)
  values (p_address, now())
  on conflict (address) do update set last_sign_in_at = excluded.last_sign_in_at;

  insert into session_records (token_hash, address, chain_id, expires_at, absolute_expires_at, user_agent_hash)
  values (
    p_token_hash, p_address, p_chain_id,
    now() + make_interval(secs => least(p_idle_seconds, p_absolute_seconds)),
    now() + make_interval(secs => p_absolute_seconds),
    p_user_agent_hash
  )
  returning id into v_session_id;

  insert into authentication_events (event_type, address, session_id, user_agent_hash)
  values ('SIGN_IN_SUCCEEDED', p_address, v_session_id, p_user_agent_hash);

  return jsonb_build_object('ok', true, 'session_id', v_session_id, 'new_account', v_new);
end $$;

-- The open application (either kind) and the latest decision for a wallet.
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
                                'chain_registered_at', chain_registered_at, 'commitment', commitment)
        from apps where status in ('PENDING', 'INFO_REQUESTED') limit 1),
    'last_decision', (
      select jsonb_build_object('id', id, 'kind', kind, 'status', status, 'decided_at', decided_at,
                                'reviewer_note', reviewer_note)
        from apps where status in ('APPROVED', 'REJECTED')
       order by decided_at desc nulls last limit 1)
  )
$$;

-- Resolves a session token hash to the identity the server authorises with.
-- Returns null for unknown, expired or revoked sessions. Membership is the
-- last chain read (may be stale or absent: the caller decides whether to
-- refresh it from the chain).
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

-- Token rotation: replaces the token hash of a live session. The absolute
-- lifetime never moves; the idle window restarts.
create or replace function public.cf_rotate_session(p_old_hash text, p_new_hash text, p_idle_seconds int)
returns jsonb language plpgsql set search_path = public as $$
declare v_id uuid; v_address text;
begin
  update session_records
     set token_hash = p_new_hash,
         rotated_at = now(),
         rotation_count = rotation_count + 1,
         last_seen_at = now(),
         expires_at = least(now() + make_interval(secs => p_idle_seconds), absolute_expires_at)
   where token_hash = p_old_hash
     and revoked_at is null
     and expires_at > now()
     and absolute_expires_at > now()
  returning id, address into v_id, v_address;
  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'UNAUTHENTICATED');
  end if;
  insert into authentication_events (event_type, address, session_id) values ('SESSION_ROTATED', v_address, v_id);
  return jsonb_build_object('ok', true, 'session_id', v_id);
end $$;

create or replace function public.cf_revoke_session(p_token_hash text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare v_id uuid; v_address text;
begin
  update session_records set revoked_at = now(), revoked_reason = left(p_reason, 64)
   where token_hash = p_token_hash and revoked_at is null
  returning id, address into v_id, v_address;
  if v_id is not null then
    insert into authentication_events (event_type, address, session_id, reason)
    values (case p_reason
              when 'SIGN_OUT' then 'SIGNED_OUT'
              when 'WALLET_CHANGED' then 'WALLET_CHANGED'
              when 'NETWORK_CHANGED' then 'NETWORK_CHANGED'
              when 'WALLET_LOCKED' then 'WALLET_LOCKED'
              when 'WALLET_DISCONNECTED' then 'WALLET_DISCONNECTED'
              else 'SESSION_REVOKED' end::auth_event_type,
            v_address, v_id, left(p_reason, 64));
  end if;
  return jsonb_build_object('ok', true, 'revoked', v_id is not null);
end $$;

create or replace function public.cf_revoke_session_by_id(p_session_id uuid, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare v_address text;
begin
  update session_records set revoked_at = now(), revoked_reason = left(p_reason, 64)
   where id = p_session_id and revoked_at is null
  returning address into v_address;
  if v_address is not null then
    insert into authentication_events (event_type, address, session_id, reason)
    values (case p_reason
              when 'WALLET_CHANGED' then 'WALLET_CHANGED'
              when 'NETWORK_CHANGED' then 'NETWORK_CHANGED'
              else 'SESSION_REVOKED' end::auth_event_type,
            v_address, p_session_id, left(p_reason, 64));
  end if;
  return jsonb_build_object('ok', true, 'revoked', v_address is not null);
end $$;

create or replace function public.cf_revoke_all_sessions(p_address text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare v_count int;
begin
  update session_records set revoked_at = now(), revoked_reason = left(p_reason, 64)
   where address = p_address and revoked_at is null;
  get diagnostics v_count = row_count;
  insert into authentication_events (event_type, address, reason)
  values (case when p_reason = 'SIGN_OUT_EVERYWHERE' then 'SIGNED_OUT_EVERYWHERE' else 'SESSION_REVOKED' end::auth_event_type,
          p_address, left(p_reason, 64));
  return jsonb_build_object('ok', true, 'revoked', v_count);
end $$;

-- Fixed-window rate limiter. Returns ok=false once p_max hits are used.
create or replace function public.cf_hit_rate_limit(p_bucket text, p_window_seconds int, p_max int)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits int;
begin
  delete from rate_limits where window_start < now() - interval '1 day';
  insert into rate_limits (bucket, window_start, hits) values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set hits = rate_limits.hits + 1
  returning hits into v_hits;
  return jsonb_build_object('ok', v_hits <= p_max, 'remaining', greatest(p_max - v_hits, 0));
end $$;

create or replace function public.cf_record_access(
  p_actor text, p_action text, p_resource_type text, p_resource_id text, p_outcome text, p_reason text
) returns jsonb language plpgsql set search_path = public as $$
begin
  insert into access_audit_logs (actor_address, action, resource_type, resource_id, outcome, reason)
  values (p_actor, p_action, p_resource_type, left(p_resource_id, 80), p_outcome, left(p_reason, 64));
  return jsonb_build_object('ok', true);
end $$;

-- ── Chain membership mirror ──────────────────────────────────────────────────
-- The mirrored membership in the shape the session resolver returns.
create or replace function public.cf_membership_of(p_address text)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'chain_access_state', m.chain_access_state, 'category', m.category,
    'verification', m.verification, 'role', m.role, 'department_code', m.department_code,
    'department_id', d.id, 'standing', m.standing, 'commitment', m.commitment,
    'realm_path', m.realm_path, 'chain_id', m.chain_id, 'observed_at', m.observed_at)
    from institutional_memberships m
    left join departments d on d.code = m.department_code
   where m.address = p_address
$$;

-- Called by the server only, immediately after reading GetAccount(address)
-- from the realm. p_snapshot is that chain account (or null: unregistered).
create or replace function public.cf_record_chain_membership(
  p_address text, p_snapshot jsonb, p_realm_path text, p_chain_id text
) returns jsonb language plpgsql set search_path = public as $$
begin
  insert into wallet_accounts (address) values (p_address) on conflict (address) do nothing;
  insert into institutional_memberships as m (
    address, chain_access_state, category, verification, role, department_code, standing,
    commitment, chain_updated_seq, realm_path, chain_id, observed_at)
  values (
    p_address,
    coalesce(p_snapshot ->> 'accessState', 'UNREGISTERED'),
    coalesce(p_snapshot ->> 'category', 'NONE'),
    coalesce(p_snapshot ->> 'verification', 'NONE'),
    coalesce(p_snapshot ->> 'role', 'NONE'),
    nullif(p_snapshot ->> 'department', ''),
    coalesce(p_snapshot ->> 'standing', 'ACTIVE'),
    nullif(p_snapshot ->> 'commitment', ''),
    (p_snapshot ->> 'updatedSeq')::bigint,
    p_realm_path, p_chain_id, now())
  on conflict (address) do update set
    chain_access_state = excluded.chain_access_state,
    category = excluded.category,
    verification = excluded.verification,
    role = excluded.role,
    department_code = excluded.department_code,
    standing = excluded.standing,
    commitment = excluded.commitment,
    chain_updated_seq = excluded.chain_updated_seq,
    realm_path = excluded.realm_path,
    chain_id = excluded.chain_id,
    observed_at = excluded.observed_at;
  return cf_membership_of(p_address);
end $$;

-- ── Onboarding applications ──────────────────────────────────────────────────
drop function if exists public.cf_submit_verification(text, public.verification_kind, jsonb, text, text);
create or replace function public.cf_submit_verification(
  p_address text, p_kind public.verification_kind, p_details jsonb,
  p_commitment text, p_commitment_salt_hex text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_status account_status;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('cf_application:' || p_address));
  select status into v_status from wallet_accounts where address = p_address;
  if v_status is null or v_status <> 'ACTIVE' then
    return jsonb_build_object('ok', false, 'reason', 'ACCOUNT_INACTIVE');
  end if;
  if exists (select 1 from institutional_memberships
              where address = p_address
                and (role <> 'NONE' or chain_access_state in ('VERIFIED_STUDENT', 'SUSPENDED'))) then
    return jsonb_build_object('ok', false, 'reason', 'ALREADY_AFFILIATED');
  end if;
  if exists (select 1 from student_verifications where address = p_address and status in ('PENDING', 'INFO_REQUESTED'))
     or exists (select 1 from staff_access_requests where address = p_address and status in ('PENDING', 'INFO_REQUESTED')) then
    return jsonb_build_object('ok', false, 'reason', 'REQUEST_ALREADY_OPEN');
  end if;

  if p_kind = 'STUDENT' then
    insert into student_verifications (address, details, commitment, commitment_salt)
    values (p_address, p_details, p_commitment, decode(p_commitment_salt_hex, 'hex'))
    returning id into v_id;
  else
    insert into staff_access_requests (address, details, commitment, commitment_salt)
    values (p_address, p_details, p_commitment, decode(p_commitment_salt_hex, 'hex'))
    returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Withdraws the caller's open application. Once registered on chain the
-- applicant must withdraw there first (realm WithdrawRegistration), so the
-- two records cannot disagree.
create or replace function public.cf_withdraw_verification(p_address text)
returns jsonb language plpgsql set search_path = public as $$
declare v_registered boolean;
begin
  select bool_or(chain_registered_at is not null) into v_registered from (
    select chain_registered_at from student_verifications where address = p_address and status in ('PENDING', 'INFO_REQUESTED')
    union all
    select chain_registered_at from staff_access_requests where address = p_address and status in ('PENDING', 'INFO_REQUESTED')
  ) open_apps;
  if v_registered is null then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if v_registered then
    return jsonb_build_object('ok', false, 'reason', 'CHAIN_REGISTERED');
  end if;
  update student_verifications set status = 'WITHDRAWN', updated_at = now()
   where address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  update staff_access_requests set status = 'WITHDRAWN', updated_at = now()
   where address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  return jsonb_build_object('ok', true);
end $$;

-- Marks the applicant's open application as registered on chain. The server
-- calls this only after reading the realm and matching the commitment.
create or replace function public.cf_mark_chain_registered(p_address text, p_application_id uuid, p_tx text)
returns jsonb language plpgsql set search_path = public as $$
begin
  update student_verifications set chain_registered_at = coalesce(chain_registered_at, now()),
         chain_registration_tx = coalesce(p_tx, chain_registration_tx), updated_at = now()
   where id = p_application_id and address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  if found then return jsonb_build_object('ok', true); end if;
  update staff_access_requests set chain_registered_at = coalesce(chain_registered_at, now()),
         chain_registration_tx = coalesce(p_tx, chain_registration_tx), updated_at = now()
   where id = p_application_id and address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  if found then return jsonb_build_object('ok', true); end if;
  return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
end $$;

-- Full application for review (institution/department administrators; the
-- caller authorises first). Includes private details; never sent to others.
create or replace function public.cf_get_application(p_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('id', id, 'kind', 'STUDENT', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'reviewer_address', reviewer_address, 'granted_role', null, 'granted_department_code', null,
                               'decision_commitment', decision_commitment,
                               'created_at', created_at, 'decided_at', decided_at)
       from student_verifications where id = p_id),
    (select jsonb_build_object('id', id, 'kind', 'STAFF', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'reviewer_address', reviewer_address, 'granted_role', granted_role,
                               'granted_department_code', granted_department_code,
                               'decision_commitment', decision_commitment,
                               'created_at', created_at, 'decided_at', decided_at)
       from staff_access_requests where id = p_id))
$$;

-- Stores the commitment (and its salt) to a private rejection reason before
-- the administrator signs RejectRegistration, so the confirmation can match
-- it against the realm's audit entry.
create or replace function public.cf_prepare_decision(p_id uuid, p_commitment text, p_salt_hex text, p_note text)
returns jsonb language plpgsql set search_path = public as $$
begin
  update student_verifications set decision_commitment = p_commitment, decision_salt = decode(p_salt_hex, 'hex'),
         reviewer_note = p_note, updated_at = now()
   where id = p_id and status in ('PENDING', 'INFO_REQUESTED');
  if found then return jsonb_build_object('ok', true); end if;
  update staff_access_requests set decision_commitment = p_commitment, decision_salt = decode(p_salt_hex, 'hex'),
         reviewer_note = p_note, updated_at = now()
   where id = p_id and status in ('PENDING', 'INFO_REQUESTED');
  if found then return jsonb_build_object('ok', true); end if;
  return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
end $$;

-- Records a review decision. For APPROVED/REJECTED of a chain-registered
-- application the server has already confirmed the outcome on chain and
-- passes the chain's actor as p_reviewer. Approval of a student creates the
-- private profile from the application details.
create or replace function public.cf_decide_application(
  p_id uuid, p_decision public.verification_status, p_reviewer text, p_note text,
  p_decision_commitment text, p_decision_salt_hex text, p_tx text, p_chain_seq bigint,
  p_granted_role text, p_granted_department_code text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_app jsonb := cf_get_application(p_id);
  v_details jsonb;
  v_address text;
begin
  if v_app is null then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if p_decision not in ('APPROVED', 'REJECTED', 'INFO_REQUESTED') then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
  end if;
  if v_app ->> 'status' not in ('PENDING', 'INFO_REQUESTED') then
    return jsonb_build_object('ok', false, 'reason', 'ALREADY_DECIDED');
  end if;
  v_address := v_app ->> 'address';
  v_details := v_app -> 'details';
  if p_reviewer = v_address then
    return jsonb_build_object('ok', false, 'reason', 'SELF_ACTION');
  end if;
  insert into wallet_accounts (address) values (p_reviewer) on conflict (address) do nothing;

  if v_app ->> 'kind' = 'STUDENT' then
    update student_verifications set
      status = p_decision, reviewer_address = p_reviewer, reviewer_note = coalesce(p_note, reviewer_note),
      decision_commitment = coalesce(p_decision_commitment, decision_commitment),
      decision_salt = coalesce(decode(p_decision_salt_hex, 'hex'), decision_salt),
      decision_tx = p_tx, chain_decision_seq = p_chain_seq, updated_at = now(),
      decided_at = case when p_decision in ('APPROVED', 'REJECTED') then now() end
     where id = p_id;
    if p_decision = 'APPROVED' then
      insert into profiles (address, kind, full_name, preferred_name, institutional_email, phone,
                            student_number, programme, year_of_study, source_application)
      values (v_address, 'STUDENT', v_details ->> 'fullName', nullif(v_details ->> 'preferredName', ''),
              v_details ->> 'institutionalEmail', nullif(v_details ->> 'phone', ''),
              v_details ->> 'studentNumber', v_details ->> 'programme', v_details ->> 'yearOfStudy', p_id)
      on conflict (address) do update set
        kind = excluded.kind, full_name = excluded.full_name, preferred_name = excluded.preferred_name,
        institutional_email = excluded.institutional_email, phone = excluded.phone,
        student_number = excluded.student_number, staff_number = null, programme = excluded.programme,
        year_of_study = excluded.year_of_study, position = null, department_label = null,
        source_application = excluded.source_application, updated_at = now();
    end if;
  else
    if p_decision = 'APPROVED' and p_granted_role is null then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_REQUEST');
    end if;
    update staff_access_requests set
      status = p_decision, reviewer_address = p_reviewer, reviewer_note = coalesce(p_note, reviewer_note),
      granted_role = case when p_decision = 'APPROVED' then p_granted_role end,
      granted_department_code = case when p_decision = 'APPROVED' then p_granted_department_code end,
      decision_commitment = coalesce(p_decision_commitment, decision_commitment),
      decision_salt = coalesce(decode(p_decision_salt_hex, 'hex'), decision_salt),
      decision_tx = p_tx, chain_decision_seq = p_chain_seq, updated_at = now(),
      decided_at = case when p_decision in ('APPROVED', 'REJECTED') then now() end
     where id = p_id;
    if p_decision = 'APPROVED' then
      insert into profiles (address, kind, full_name, institutional_email, phone, staff_number,
                            position, department_label, source_application)
      values (v_address, 'STAFF', v_details ->> 'fullName', v_details ->> 'institutionalEmail',
              nullif(v_details ->> 'phone', ''), v_details ->> 'staffNumber', v_details ->> 'position',
              v_details ->> 'department', p_id)
      on conflict (address) do update set
        kind = excluded.kind, full_name = excluded.full_name, preferred_name = null,
        institutional_email = excluded.institutional_email, phone = excluded.phone,
        student_number = null, staff_number = excluded.staff_number, programme = null, year_of_study = null,
        position = excluded.position, department_label = excluded.department_label,
        source_application = excluded.source_application, updated_at = now();
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- First name only, for greetings. Never returns other personal fields.
create or replace function public.cf_display_name(p_address text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(coalesce(nullif(trim(preferred_name), ''), split_part(trim(full_name), ' ', 1)))
    from profiles where address = p_address
$$;

-- Own profile, for the student/staff portal. Scoped by construction.
create or replace function public.cf_get_own_profile(p_address text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(p) - 'source_application' from profiles p where p.address = p_address
$$;

-- ── Administration (read) ────────────────────────────────────────────────────
create or replace function public.cf_institution_overview()
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'accounts', (select count(*) from wallet_accounts),
    'verified_students', (select count(*) from institutional_memberships where chain_access_state = 'VERIFIED_STUDENT'),
    'staff', (select count(*) from institutional_memberships where role <> 'NONE' and standing = 'ACTIVE'),
    'pending_student_requests', (select count(*) from student_verifications where status in ('PENDING', 'INFO_REQUESTED')),
    'pending_staff_requests', (select count(*) from staff_access_requests where status in ('PENDING', 'INFO_REQUESTED')),
    'suspended_accounts', (select count(*) from wallet_accounts w
                            where w.status <> 'ACTIVE'
                               or exists (select 1 from institutional_memberships m
                                           where m.address = w.address and m.standing = 'SUSPENDED')),
    'departments', (select count(*) from departments where active)
  )
$$;

create or replace function public.cf_list_pending_verifications(p_kind public.verification_kind, p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at'), '[]'::jsonb) from (
    select x from (
      select jsonb_build_object('id', id, 'address', address, 'kind', 'STUDENT', 'status', status,
                                'created_at', created_at, 'chain_registered', chain_registered_at is not null) as x, created_at
        from student_verifications
       where (p_kind is null or p_kind = 'STUDENT') and status in ('PENDING', 'INFO_REQUESTED')
      union all
      select jsonb_build_object('id', id, 'address', address, 'kind', 'STAFF', 'status', status,
                                'created_at', created_at, 'chain_registered', chain_registered_at is not null), created_at
        from staff_access_requests
       where (p_kind is null or p_kind = 'STAFF') and status in ('PENDING', 'INFO_REQUESTED')
    ) u
    order by created_at
    limit greatest(1, least(p_limit, 100))
  ) t
$$;

-- Staff as last read from the chain (mirror), not an editable registry.
create or replace function public.cf_list_staff(p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('address', m.address, 'role', m.role, 'department_code', m.department_code,
                              'granted_at', m.observed_at, 'source', 'CHAIN') as x
      from institutional_memberships m
     where m.role <> 'NONE' and m.standing = 'ACTIVE'
     order by case m.role when 'INSTITUTION_ADMIN' then 3 when 'DEPARTMENT_ADMIN' then 2 else 1 end desc, m.observed_at
     limit greatest(1, least(p_limit, 200))
  ) t
$$;

-- ── Documents ────────────────────────────────────────────────────────────────
create or replace function public.cf_register_document(
  p_id uuid, p_owner text, p_purpose public.document_purpose, p_object_path text, p_original_name text,
  p_mime_type text, p_size_bytes int, p_sha256 text, p_application_id uuid, p_uploaded_by text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_student uuid;
  v_staff uuid;
begin
  if p_purpose = 'VERIFICATION' then
    select id into v_student from student_verifications
     where id = p_application_id and address = p_owner and status in ('PENDING', 'INFO_REQUESTED');
    if v_student is null then
      select id into v_staff from staff_access_requests
       where id = p_application_id and address = p_owner and status in ('PENDING', 'INFO_REQUESTED');
    end if;
    if v_student is null and v_staff is null then
      return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
    end if;
  end if;
  insert into documents (id, owner_address, purpose, bucket, object_path, original_name, mime_type, size_bytes,
                         sha256, student_verification_id, staff_access_request_id, uploaded_by)
  values (p_id, p_owner, p_purpose, cf_bucket_for(p_purpose), p_object_path, p_original_name, p_mime_type,
          p_size_bytes, p_sha256, v_student, v_staff, p_uploaded_by);
  return jsonb_build_object('ok', true, 'id', p_id, 'bucket', cf_bucket_for(p_purpose));
end $$;

-- Everything the permission layer needs to decide on a document read.
create or replace function public.cf_get_document(p_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', d.id, 'owner_address', d.owner_address, 'purpose', d.purpose, 'bucket', d.bucket,
    'object_path', d.object_path, 'original_name', d.original_name, 'mime_type', d.mime_type,
    'size_bytes', d.size_bytes, 'created_at', d.created_at,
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

create or replace function public.cf_list_application_documents(p_application_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'original_name', original_name, 'mime_type', mime_type,
                                               'size_bytes', size_bytes, 'created_at', created_at)
                            order by created_at), '[]'::jsonb)
    from documents
   where deleted_at is null
     and (student_verification_id = p_application_id or staff_access_request_id = p_application_id)
$$;

-- ── Actor-scoped request reads (defence in depth) ────────────────────────────
-- Scope is re-derived here from the chain-membership mirror, so even a bug in
-- the server's permission layer cannot return another wallet's requests:
--   owner                         → own requests
--   SERVICE_OFFICER/DEPARTMENT_ADMIN (ACTIVE) → requests of their department
--   INSTITUTION_ADMIN (ACTIVE)    → all requests (read-only oversight)
create or replace function public.cf_actor_can_read_request(p_actor text, p_request_id text)
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from service_requests r
     where r.id = p_request_id
       and (
         r.owner_address = p_actor
         or exists (select 1 from institutional_memberships m
                     where m.address = p_actor and m.standing = 'ACTIVE' and m.role = 'INSTITUTION_ADMIN')
         or exists (select 1 from institutional_memberships m
                      join departments d on d.code = m.department_code
                     where m.address = p_actor and m.standing = 'ACTIVE'
                       and m.role in ('SERVICE_OFFICER', 'DEPARTMENT_ADMIN')
                       and d.id = r.department_id)
       )
  )
$$;

create or replace function public.cf_get_request_for_actor(p_actor text, p_request_id text)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'owner_address', r.owner_address, 'service_code', s.code, 'service_name', s.name,
    'department_code', d.code, 'status', r.status, 'revision', r.current_revision,
    'assignee_address', r.assignee_address, 'created_at', r.created_at, 'updated_at', r.updated_at,
    -- Internal notes are staff-only: never returned to the owner.
    'internal_notes', case when r.owner_address = p_actor then null else coalesce((
      select jsonb_agg(jsonb_build_object('author', n.author_address, 'body', n.body, 'created_at', n.created_at)
                       order by n.created_at)
        from request_internal_notes n where n.request_id = r.id), '[]'::jsonb) end)
    from service_requests r
    join service_catalogue s on s.id = r.service_id
    join departments d on d.id = r.department_id
   where r.id = p_request_id and cf_actor_can_read_request(p_actor, r.id)
$$;

create or replace function public.cf_list_requests_for_actor(p_actor text, p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', r.id, 'owner_address', r.owner_address, 'service_code', s.code,
                              'department_code', d.code, 'status', r.status, 'created_at', r.created_at) as x
      from service_requests r
      join service_catalogue s on s.id = r.service_id
      join departments d on d.id = r.department_id
     where cf_actor_can_read_request(p_actor, r.id)
     order by r.created_at desc
     limit greatest(1, least(p_limit, 200))
  ) t
$$;

create or replace function public.cf_list_services()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', s.code, 'name', s.name, 'description', s.description, 'category_code', c.code,
           'category_name', c.name, 'department_code', d.code, 'processing_days', s.processing_days,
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

-- ── Storage buckets (private) ────────────────────────────────────────────────
-- Created only where Supabase Storage exists (not in plain Postgres test
-- runs). Limits are set when the installed storage schema has the columns.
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
end $$;

-- ── Function privileges ──────────────────────────────────────────────────────
do $$
declare f text;
begin
  for f in
    select p.oid::regprocedure::text
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'cf\_%'
  loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on function %s from anon', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on function %s from authenticated', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
end $$;
