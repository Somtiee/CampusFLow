-- CampusFlow identity foundation
--
-- Wallet accounts, sign-in challenges, sessions, the interim off-chain role
-- registry and institutional verification requests.
--
-- Access model: only the server (service_role) touches these tables. RLS is
-- enabled with no policies, and all privileges are revoked from anon and
-- authenticated, so the public PostgREST API exposes nothing.
--
-- Multi-step operations are plpgsql functions so that each one is atomic
-- (single-use nonces, one open verification request per wallet, etc.).

-- ── Types ────────────────────────────────────────────────────────────────────
create type public.account_status as enum ('ACTIVE', 'SUSPENDED', 'REVOKED');
create type public.app_role as enum ('STUDENT', 'SERVICE_OFFICER', 'DEPARTMENT_ADMIN', 'INSTITUTION_ADMIN');
create type public.verification_kind as enum ('STUDENT', 'STAFF');
create type public.verification_status as enum ('PENDING', 'INFO_REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- ── Tables ───────────────────────────────────────────────────────────────────
create table public.departments (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9_]{2,16}$'),
  name        text not null check (length(name) between 2 and 120),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.wallet_accounts (
  address            text primary key check (address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  status             public.account_status not null default 'ACTIVE',
  status_reason      text,
  status_changed_by  text references public.wallet_accounts(address),
  status_changed_at  timestamptz,
  created_at         timestamptz not null default now(),
  last_sign_in_at    timestamptz
);

create table public.auth_challenges (
  nonce        text primary key check (nonce ~ '^[A-Za-z0-9_-]{32,64}$'),
  address      text not null check (address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  chain_id     text not null,
  domain       text not null,
  message      text not null check (octet_length(message) <= 4096),
  issued_at    timestamptz not null,
  expires_at   timestamptz not null check (expires_at > issued_at),
  consumed_at  timestamptz,
  ip_hash      text
);
create index auth_challenges_address_issued_idx on public.auth_challenges (address, issued_at);
create index auth_challenges_ip_issued_idx on public.auth_challenges (ip_hash, issued_at);
create index auth_challenges_expires_idx on public.auth_challenges (expires_at);

create table public.sessions (
  id                   uuid primary key default gen_random_uuid(),
  token_hash           text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  address              text not null references public.wallet_accounts(address),
  chain_id             text not null,
  created_at           timestamptz not null default now(),
  last_seen_at         timestamptz not null default now(),
  expires_at           timestamptz not null,
  absolute_expires_at  timestamptz not null,
  revoked_at           timestamptz,
  revoked_reason       text,
  user_agent_hash      text
);
create index sessions_address_active_idx on public.sessions (address) where revoked_at is null;

-- Interim role registry. Until the CampusFlow realm is deployed, roles live
-- here and are only written by the bootstrap function or (later) by
-- authorised administrators. Once the realm is live it becomes the source of
-- truth and rows are written with source = 'CHAIN_SYNC'.
create table public.role_assignments (
  id             uuid primary key default gen_random_uuid(),
  address        text not null references public.wallet_accounts(address),
  role           public.app_role not null,
  department_id  uuid references public.departments(id),
  granted_by     text references public.wallet_accounts(address),
  granted_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  revoked_by     text references public.wallet_accounts(address),
  source         text not null check (source in ('BOOTSTRAP', 'OFFCHAIN_INTERIM', 'CHAIN_SYNC')),
  chain_tx       text,
  check (granted_by is null or granted_by <> address),
  check (source = 'BOOTSTRAP' or granted_by is not null)
);
create unique index role_assignments_active_uq
  on public.role_assignments (address, role, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;

create table public.verification_requests (
  id                uuid primary key default gen_random_uuid(),
  address           text not null references public.wallet_accounts(address),
  kind              public.verification_kind not null,
  details           jsonb not null,
  status            public.verification_status not null default 'PENDING',
  reviewer_address  text references public.wallet_accounts(address),
  reviewer_note     text,
  commitment        text not null check (commitment ~ '^[0-9a-f]{64}$'),
  commitment_salt   bytea not null check (octet_length(commitment_salt) = 32),
  chain_tx          text,
  created_at        timestamptz not null default now(),
  decided_at        timestamptz
);
-- One open request per wallet, whatever its kind.
create unique index verification_requests_open_uq
  on public.verification_requests (address)
  where status in ('PENDING', 'INFO_REQUESTED');

-- ── Lock down ────────────────────────────────────────────────────────────────
alter table public.departments           enable row level security;
alter table public.wallet_accounts       enable row level security;
alter table public.auth_challenges       enable row level security;
alter table public.sessions              enable row level security;
alter table public.role_assignments      enable row level security;
alter table public.verification_requests enable row level security;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
    end if;
  end loop;
end $$;

-- ── Helpers ──────────────────────────────────────────────────────────────────
create or replace function public.cf_role_rank(p_role public.app_role)
returns int language sql immutable as $$
  select case p_role
    when 'INSTITUTION_ADMIN' then 4
    when 'DEPARTMENT_ADMIN'  then 3
    when 'SERVICE_OFFICER'   then 2
    when 'STUDENT'           then 1
  end
$$;

-- ── Sign-in ──────────────────────────────────────────────────────────────────
create or replace function public.cf_issue_challenge(
  p_nonce text, p_address text, p_chain_id text, p_domain text, p_message text,
  p_issued_at timestamptz, p_expires_at timestamptz, p_ip_hash text
) returns jsonb language plpgsql set search_path = public as $$
begin
  -- Housekeeping: expired challenges are useless after an hour.
  delete from auth_challenges where expires_at < now() - interval '1 hour';

  if (select count(*) from auth_challenges
        where address = p_address and issued_at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'RATE_LIMITED');
  end if;
  if p_ip_hash is not null and (select count(*) from auth_challenges
        where ip_hash = p_ip_hash and issued_at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('ok', false, 'reason', 'RATE_LIMITED');
  end if;

  insert into auth_challenges (nonce, address, chain_id, domain, message, issued_at, expires_at, ip_hash)
  values (p_nonce, p_address, p_chain_id, p_domain, p_message, p_issued_at, p_expires_at, p_ip_hash);

  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cf_get_challenge(p_nonce text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(c) from auth_challenges c where c.nonce = p_nonce
$$;

-- Atomically consumes the challenge and opens a session. Signature
-- verification happens in the application before this is called; this
-- function guarantees each nonce yields at most one session.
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

  insert into sessions (token_hash, address, chain_id, expires_at, absolute_expires_at, user_agent_hash)
  values (
    p_token_hash, p_address, p_chain_id,
    now() + make_interval(secs => least(p_idle_seconds, p_absolute_seconds)),
    now() + make_interval(secs => p_absolute_seconds),
    p_user_agent_hash
  )
  returning id into v_session_id;

  return jsonb_build_object('ok', true, 'session_id', v_session_id, 'new_account', v_new);
end $$;

-- Resolves a session token hash to the identity the app needs for
-- authorisation. Returns null for unknown, expired or revoked sessions.
-- Slides the idle window at most once a minute to limit writes.
create or replace function public.cf_resolve_session(p_token_hash text, p_idle_seconds int)
returns jsonb language plpgsql set search_path = public as $$
declare
  s sessions%rowtype;
  v_status account_status;
begin
  select * into s from sessions
   where token_hash = p_token_hash
     and revoked_at is null
     and expires_at > now()
     and absolute_expires_at > now();
  if not found then
    return null;
  end if;

  if s.last_seen_at < now() - interval '60 seconds' then
    update sessions
       set last_seen_at = now(),
           expires_at = least(now() + make_interval(secs => p_idle_seconds), absolute_expires_at)
     where id = s.id
     returning * into s;
  end if;

  select status into v_status from wallet_accounts where address = s.address;

  return jsonb_build_object(
    'session_id', s.id,
    'address', s.address,
    'chain_id', s.chain_id,
    'created_at', s.created_at,
    'expires_at', s.expires_at,
    'absolute_expires_at', s.absolute_expires_at,
    'account_status', v_status,
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object('role', r.role, 'department_id', r.department_id)
                       order by cf_role_rank(r.role) desc)
        from role_assignments r
       where r.address = s.address and r.revoked_at is null
    ), '[]'::jsonb),
    'open_request', (
      select jsonb_build_object('id', v.id, 'kind', v.kind, 'status', v.status, 'created_at', v.created_at)
        from verification_requests v
       where v.address = s.address and v.status in ('PENDING', 'INFO_REQUESTED')
       limit 1
    ),
    'last_decision', (
      select jsonb_build_object('id', v.id, 'kind', v.kind, 'status', v.status,
                                'decided_at', v.decided_at, 'reviewer_note', v.reviewer_note)
        from verification_requests v
       where v.address = s.address and v.status in ('APPROVED', 'REJECTED')
       order by v.decided_at desc nulls last
       limit 1
    )
  );
end $$;

create or replace function public.cf_revoke_session(p_token_hash text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
begin
  update sessions set revoked_at = now(), revoked_reason = p_reason
   where token_hash = p_token_hash and revoked_at is null;
  return jsonb_build_object('ok', true, 'revoked', found);
end $$;

create or replace function public.cf_revoke_all_sessions(p_address text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare v_count int;
begin
  update sessions set revoked_at = now(), revoked_reason = p_reason
   where address = p_address and revoked_at is null;
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'revoked', v_count);
end $$;

-- ── Onboarding ───────────────────────────────────────────────────────────────
create or replace function public.cf_submit_verification(
  p_address text, p_kind public.verification_kind, p_details jsonb,
  p_commitment text, p_commitment_salt_hex text
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_status account_status;
  v_id uuid;
begin
  select status into v_status from wallet_accounts where address = p_address;
  if v_status is null or v_status <> 'ACTIVE' then
    return jsonb_build_object('ok', false, 'reason', 'ACCOUNT_INACTIVE');
  end if;
  if exists (select 1 from role_assignments where address = p_address and revoked_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'ALREADY_AFFILIATED');
  end if;

  begin
    insert into verification_requests (address, kind, details, commitment, commitment_salt)
    values (p_address, p_kind, p_details, p_commitment, decode(p_commitment_salt_hex, 'hex'))
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'REQUEST_ALREADY_OPEN');
  end;

  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.cf_withdraw_verification(p_address text)
returns jsonb language plpgsql set search_path = public as $$
begin
  update verification_requests set status = 'WITHDRAWN', decided_at = now()
   where address = p_address and status in ('PENDING', 'INFO_REQUESTED');
  return jsonb_build_object('ok', found);
end $$;

-- First name only, for greetings. Never returns other personal fields.
create or replace function public.cf_display_name(p_address text)
returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(coalesce(
           nullif(trim(details ->> 'preferredName'), ''),
           split_part(trim(details ->> 'fullName'), ' ', 1)))
    from verification_requests
   where address = p_address and status = 'APPROVED'
   order by decided_at desc nulls last
   limit 1
$$;

-- ── Administration (read) ────────────────────────────────────────────────────
create or replace function public.cf_institution_overview()
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'accounts', (select count(*) from wallet_accounts),
    'verified_students', (select count(distinct address) from role_assignments
                           where role = 'STUDENT' and revoked_at is null),
    'staff', (select count(distinct address) from role_assignments
               where role <> 'STUDENT' and revoked_at is null),
    'pending_student_requests', (select count(*) from verification_requests
                                  where kind = 'STUDENT' and status in ('PENDING', 'INFO_REQUESTED')),
    'pending_staff_requests', (select count(*) from verification_requests
                                where kind = 'STAFF' and status in ('PENDING', 'INFO_REQUESTED')),
    'suspended_accounts', (select count(*) from wallet_accounts where status <> 'ACTIVE'),
    'departments', (select count(*) from departments where active)
  )
$$;

create or replace function public.cf_list_pending_verifications(p_kind public.verification_kind, p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at'), '[]'::jsonb) from (
    select jsonb_build_object('id', id, 'address', address, 'kind', kind, 'status', status, 'created_at', created_at) as x
      from verification_requests
     where (p_kind is null or kind = p_kind) and status in ('PENDING', 'INFO_REQUESTED')
     order by created_at
     limit greatest(1, least(p_limit, 100))
  ) t
$$;

create or replace function public.cf_list_staff(p_limit int)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('address', r.address, 'role', r.role, 'department_code', d.code,
                              'granted_at', r.granted_at, 'source', r.source) as x
      from role_assignments r
      left join departments d on d.id = r.department_id
     where r.role <> 'STUDENT' and r.revoked_at is null
     order by cf_role_rank(r.role) desc, r.granted_at
     limit greatest(1, least(p_limit, 200))
  ) t
$$;

create or replace function public.cf_list_departments()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'active', active)
                            order by name), '[]'::jsonb)
    from departments
$$;

-- ── Bootstrap ────────────────────────────────────────────────────────────────
-- Creates the first institution administrator. Refuses once any active
-- institution admin exists, so it can't be used to add admins later. Only
-- callable with the service-role key (scripts/bootstrap-admin.mjs).
create or replace function public.cf_bootstrap_institution_admin(p_address text)
returns jsonb language plpgsql set search_path = public as $$
begin
  if exists (select 1 from role_assignments where role = 'INSTITUTION_ADMIN' and revoked_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'ADMIN_EXISTS');
  end if;
  insert into wallet_accounts (address) values (p_address) on conflict (address) do nothing;
  insert into role_assignments (address, role, source) values (p_address, 'INSTITUTION_ADMIN', 'BOOTSTRAP');
  return jsonb_build_object('ok', true);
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
