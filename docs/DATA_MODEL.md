# Data Model

> **Prompt 05 update: the authoritative schema is now the migrations.**
>
> - **Migrations.** `supabase/migrations/20261208000100_identity_foundation.sql` and
>   `20261210000100_wallet_auth_data_model.sql` are applied in tests (PGlite) and verified by
>   `src/lib/auth/security.integration.test.ts` test 19.
> - **Changes from the design below:**
>   - `role_assignments` is retired. Roles come from the realm and are mirrored in
>     `institutional_memberships` (ADR-017).
>   - `verification_requests` is split into `student_verifications` and `staff_access_requests`.
>   - `sessions` is renamed `session_records`.
>   - New tables: `authentication_events`, `access_audit_logs`, `rate_limits`, `profiles`,
>     `documents` (four private buckets instead of one), `service_categories`,
>     `service_catalogue`, `service_requirements`, `service_requests`, `request_submissions`,
>     `request_documents`, `request_assignments`, `request_internal_notes`, `request_activity`.
> - **Where the details live.** [AUTH_DATA_ARCHITECTURE.md](AUTH_DATA_ARCHITECTURE.md) §9
>   summarises the tables, and [SUPABASE_SETUP.md](SUPABASE_SETUP.md) covers setup. The SQL
>   below is the earlier target design, kept for its rationale. Where it differs from the
>   migrations, the migrations win.

Status (pre-Prompt 05): **designed**. The SQL below is the target schema.

## 1. Supabase access model

- The browser never calls Supabase. There is no anon-key client in the app.
- All access goes through server code (route handlers, server actions, server components) that
  first resolves the principal via the DAL, then uses the **service-role** client
  (`src/lib/supabase/server.ts`, `server-only`), scoping every query to that principal explicitly.
- **RLS is enabled on every table with no policies** for `anon` and `authenticated`, so PostgREST
  denies by default even if the anon key leaks. Only `service_role` (which bypasses RLS) can read or write.
- We considered minting Supabase-compatible JWTs per wallet session so that RLS policies could
  enforce row ownership as defence in depth. That is deferred: see DECISIONS ADR-006.
- Storage: one **private** bucket. Objects are keyed by opaque IDs, never by names or student
  numbers. Downloads go through short-lived (≤ 60 s) signed URLs issued after an authorisation check.

## 2. Schema

```sql
-- ── Identity & auth ─────────────────────────────────────────────────────────
create type account_status as enum ('ACTIVE','SUSPENDED','REVOKED');
create type app_role       as enum ('STUDENT','SERVICE_OFFICER','DEPARTMENT_ADMIN','INSTITUTION_ADMIN');

create table wallet_accounts (
  address          text primary key check (address ~ '^g1[02-9ac-hj-np-z]{38}$'),
  status           account_status not null default 'ACTIVE',
  status_reason    text,
  status_changed_by text references wallet_accounts(address),
  status_changed_at timestamptz,
  created_at       timestamptz not null default now(),
  last_sign_in_at  timestamptz
);

create table auth_challenges (
  nonce        text primary key,               -- 256-bit base64url
  address      text not null,
  chain_id     text not null,
  domain       text not null,
  message      text not null,                  -- exact text issued; signature must cover it
  issued_at    timestamptz not null,
  expires_at   timestamptz not null,
  consumed_at  timestamptz,
  ip_hash      text                            -- for rate limiting/abuse analysis, salted
);
create index on auth_challenges (expires_at);  -- purge job deletes expired rows

create table sessions (
  id                  uuid primary key default gen_random_uuid(),
  token_hash          text not null unique,     -- HMAC-SHA256(pepper, token), hex
  address             text not null references wallet_accounts(address),
  chain_id            text not null,
  created_at          timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  expires_at          timestamptz not null,     -- idle expiry (sliding)
  absolute_expires_at timestamptz not null,
  revoked_at          timestamptz,
  revoked_reason      text,
  user_agent_hash     text
);
create index on sessions (address) where revoked_at is null;

-- Mirror of on-chain roles (source of truth: realm). Refreshed from chain.
create table wallet_roles_cache (
  address        text not null references wallet_accounts(address),
  role           app_role not null,
  department_id  uuid references departments(id),
  granted_by     text,
  granted_tx     text,                           -- tx hash on onyx-1
  granted_height bigint,
  synced_at      timestamptz not null default now(),
  primary key (address, role, department_id)
);

-- ── Private profiles (personal data — never on-chain) ───────────────────────
create table student_profiles (
  address              text primary key references wallet_accounts(address),
  legal_name           text not null,
  student_number       text not null unique,
  institutional_email  text not null unique,
  phone                text,
  programme            text,
  department_id        uuid references departments(id),
  updated_at           timestamptz not null default now()
);

create table staff_profiles (
  address              text primary key references wallet_accounts(address),
  full_name            text not null,
  staff_number         text not null unique,
  institutional_email  text not null unique,
  position             text,
  updated_at           timestamptz not null default now()
);

create type verification_kind   as enum ('STUDENT','STAFF');
create type verification_status as enum ('PENDING','INFO_REQUESTED','APPROVED','REJECTED','WITHDRAWN');

create table verification_requests (
  id               uuid primary key default gen_random_uuid(),
  address          text not null references wallet_accounts(address),
  kind             verification_kind not null,
  requested_role   app_role,                          -- staff requests
  department_id    uuid references departments(id),
  submitted_data   jsonb not null,                    -- private evidence
  status           verification_status not null default 'PENDING',
  reviewer_address text references wallet_accounts(address),
  reviewer_note    text,
  commitment       text,                              -- hex sha256, anchored on-chain
  commitment_salt  bytea,                             -- 32 bytes, never leaves server
  chain_tx         text,
  created_at       timestamptz not null default now(),
  decided_at       timestamptz
);
create unique index on verification_requests (address, kind) where status in ('PENDING','INFO_REQUESTED');

-- ── Institution configuration ───────────────────────────────────────────────
create table departments (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9_]{2,16}$'),  -- public, on-chain
  name        text not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table services (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique,             -- e.g. TRANSCRIPT, ENROLLMENT_VERIFICATION
  department_id      uuid not null references departments(id),
  name               text not null,
  description        text,
  category           text not null,                    -- transcript|enrollment|clearance|enquiry|document_collection
  form_schema        jsonb not null,                   -- fields the student must supply
  required_documents jsonb not null default '[]',
  sla_hours          integer not null check (sla_hours > 0),
  requires_dept_approval boolean not null default false,
  anchors_on_chain   boolean not null default true,
  active             boolean not null default true
);

-- ── Requests ────────────────────────────────────────────────────────────────
create type request_status as enum (
  'DRAFT','SUBMITTED','IN_REVIEW','INFO_REQUESTED','APPROVED','REJECTED',
  'READY_FOR_COLLECTION','COMPLETED','CANCELLED');

create table service_requests (
  id               uuid primary key default gen_random_uuid(),
  public_ref       text not null unique,            -- opaque, used on-chain (no PII)
  service_id       uuid not null references services(id),
  requester        text not null references wallet_accounts(address),
  assigned_to      text references wallet_accounts(address),
  status           request_status not null default 'DRAFT',
  form_data        jsonb not null,                  -- private
  commitment       text,                            -- sha256 over salted canonical record
  commitment_salt  bytea,
  chain_status     text not null default 'NOT_ANCHORED',  -- NOT_ANCHORED|PENDING_CHAIN|ANCHORED|FAILED
  chain_tx         text,
  sla_due_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table request_events (                       -- append-only (no UPDATE/DELETE grants)
  id          bigint generated always as identity primary key,
  request_id  uuid not null references service_requests(id),
  actor       text not null references wallet_accounts(address),
  from_status request_status,
  to_status   request_status not null,
  note        text,                                 -- private
  chain_tx    text,
  created_at  timestamptz not null default now()
);

create table request_documents (
  id            uuid primary key default gen_random_uuid(),
  request_id    uuid not null references service_requests(id),
  uploaded_by   text not null references wallet_accounts(address),
  storage_path  text not null,                      -- private bucket, opaque key
  mime_type     text not null,
  size_bytes    integer not null,
  sha256        text not null,                      -- integrity of the file itself
  kind          text not null,                      -- supporting|issued_transcript|letter|…
  created_at    timestamptz not null default now()
);

create table admin_notes (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references service_requests(id),
  author      text not null references wallet_accounts(address),
  body        text not null,
  created_at  timestamptz not null default now()
);

-- ── Queues & appointments ───────────────────────────────────────────────────
create table queues (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references departments(id),
  name text not null, active boolean not null default true
);
create table queue_tickets (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid not null references queues(id),
  holder text not null references wallet_accounts(address),
  request_id uuid references service_requests(id),
  number integer not null,
  status text not null,                 -- WAITING|CALLED|SERVING|DONE|NO_SHOW|CANCELLED
  called_by text references wallet_accounts(address),
  created_at timestamptz not null default now(), called_at timestamptz, closed_at timestamptz
);
create table appointment_slots (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references departments(id),
  starts_at timestamptz not null, ends_at timestamptz not null, capacity integer not null default 1
);
create table appointments (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references appointment_slots(id),
  holder text not null references wallet_accounts(address),
  request_id uuid references service_requests(id),
  status text not null,                 -- BOOKED|CANCELLED|ATTENDED|NO_SHOW
  created_at timestamptz not null default now()
);

-- ── Notifications ───────────────────────────────────────────────────────────
create table notifications (
  id uuid primary key default gen_random_uuid(),
  recipient text not null references wallet_accounts(address),
  kind text not null, payload jsonb not null,
  read_at timestamptz, created_at timestamptz not null default now()
);

-- ── Security baseline for every table above ─────────────────────────────────
-- alter table <t> enable row level security;   (no policies ⇒ anon/authenticated denied)
-- revoke all on <t> from anon, authenticated;
-- request_events / audit tables: revoke update, delete from service_role via trigger guard.
```

(Table order is illustrative. The migration will create `departments` before the tables that reference it.)

## 3. On-chain data (realm) [built in Prompt 03, not deployed]

> The realm as built is documented in [GNO_IDENTITY_REGISTRY](GNO_IDENTITY_REGISTRY.md) §1 and
> [GNO_REQUEST_ENGINE](GNO_REQUEST_ENGINE.md) §2 and §6. It differs from this original sketch:
> one `account` record holds category, verification, role, department and standing; grants are
> recorded in the audit log (actor, sequence, height) rather than on the role; and the audit log
> is hash-chained. The sketch below is kept for history.

Only non-personal, opaque values are stored:

```
registry:      address → { registeredAt }
roles:         address → { role, deptCode, grantedBy, grantedAt }
students:      address → { verified: bool, verificationCommitment, verifiedBy, verifiedAt }
requests:      publicRef → { serviceCode, deptCode, requester address, commitment, status, updatedAt }
audit:         append-only list of { seq, kind, subject, actor, fromStatus, toStatus, commitment?, height }
```

`publicRef` is a random opaque identifier, not derived from personal data. The requester address on
a request is a deliberate trade-off: it lets a student prove their own request history. ADR-007
records whether to replace it with a per-request commitment to the address.

## 4. Commitment scheme [built] `src/lib/security/commitment.ts`

```
commitment = SHA-256( "campusflow:commitment:v1:" || kind || "\n" || salt[32] || canonicalJson(record) )
```

- 32-byte CSPRNG salt per record, stored only in Supabase (`commitment_salt`).
- `kind` domain-separates record types.
- Canonical JSON: sorted keys, finite numbers, no whitespace.
- To verify: anyone given the record and salt by the data owner can recompute the hash and compare it with the realm.
