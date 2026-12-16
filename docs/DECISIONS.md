# Architecture Decision Records

## ADR-001: Wallet-first identity; no conventional auth
**Decision:** The Gno wallet address is the only account identifier. No email/password,
username/password, magic links or demo login. Email may be collected only as verification
evidence, never as a credential.
**Consequence:** Adena is a hard requirement for portal users. Account recovery means wallet
rotation approved by an admin (Prompt 05).

## ADR-002: Sign-in via Adena `signArbitrary` (ADR-036)
**Context:** We need proof of key control without broadcasting a transaction. The installed
`@adena-wallet/sdk@0.1.3` exposes `signArbitrary({ signer, data })` and a server-side
`verifyArbitrarySignature`. The signed document uses message type `sign/MsgSignData`, which tm2
cannot decode as a transaction, so it can never be broadcast.
**Decision:** Use it with a server-issued, domain- and chain-bound, single-use, expiring message.
Verify on the server with the SDK verifier plus our policy checks.
**Rejected:** `Sign`/`SignTx` over a dummy `MsgCall`. It signs a real, broadcastable transaction,
which confuses users and risks misuse. An invented `signMessage` was also rejected.
**Consequence:** Adena versions without `SignArbitrary` are told to update.

## ADR-003: Opaque server sessions, not JWTs
**Decision:** A random token in an HttpOnly `__Host-` cookie, stored as an HMAC-SHA256 hash, with
idle and absolute expiry. Every request looks up the session.
**Why:** Immediate revocation on suspension or role change, no client-readable claims, and no key-rotation complexity.
**Cost:** One DB lookup per authenticated request. It is acceptable and cacheable within a single request.

## ADR-004: Transaction-based login as documented fallback only
If a required wallet lacked a sign-only primitive, the fallback would be a realm `Login(nonce)`
call. The server would verify the tx on chain (signer, nonce, freshness) before issuing a session.
**Not implemented**, because ADR-002 is supported.

## ADR-005: Realm is the source of truth for roles; app derives access state
**Decision:** Institutional roles and the verified-student flag live in the realm. Supabase keeps a
cache. Access state (`deriveAccessState`) combines on-chain role with off-chain suspension and
onboarding status.
**Why:** Privileged roles must be tamper-evident and impossible to self-assign. Suspension must be
instant and free.

## ADR-006: Service-role-only Supabase access, RLS deny-all
**Decision:** No browser Supabase client. Server DAL uses the service-role key after authorising
the principal. RLS is enabled with no anon/authenticated policies.
**Deferred:** Minting Supabase JWTs per wallet session so that RLS row policies can serve as defence
in depth. Revisit in Prompt 10.

## ADR-007: Opaque on-chain request references
**Decision:** On-chain request keys are random opaque refs, and personal data is committed with a
salted hash. The requester's address is currently stored with each on-chain request so students can
prove history. Revisit whether to commit the address instead, for unlinkability (Prompt 06).

## ADR-008: Who pays gas
**Decision:** The actor whose decision is recorded signs and pays: reviewers for verifications,
admins for role grants, officers for outcomes, and students for request submission if that service
anchors at submission. Prompt 06 may move student-side anchoring to the outcome only, to reduce student friction.
**No relayer or hot wallet** in v1. A server key acting for users would weaken accountability.

## ADR-009: Next.js 16 conventions
`proxy.ts` (formerly middleware) only does optimistic redirects. Authorisation happens in the DAL.
Cache Components are on, so session-reading UI sits behind `<Suspense>`. `use cache: private` is
**not** used for the principal, so revocation stays immediate.

## ADR-010: Dependency pins
- `@gnolang/gno-js-client@3.1.0` and `@gnolang/tm2-js-client@3.3.0` are pinned to the versions
  `@adena-wallet/sdk@0.1.3` depends on, to keep a single copy of the `Tx` types. Newer majors exist
  (4.x). Prompt 04 re-evaluates them against onyx-1.
- Vitest 4.1 instead of 5.x, because npm 11.4's resolver crashes (`edgesOut` bug) on vitest 5's optional peer set.
- `@cosmjs/encoding@0.39`'s `fromBech32` needs an explicit length limit (90). Its default throws.

## ADR-011: Interim off-chain role registry
The realm (ADR-005) isn't deployed yet, but sign-in, onboarding and portal gating need roles now.
Until Prompt 04, roles live in Supabase `role_assignments` (service-role only, RLS deny-all), with a
`source` of `BOOTSTRAP`, `OFFCHAIN_INTERIM` or `CHAIN_SYNC`. Rules carried over from the realm
design: a database constraint forbids granting a role to yourself; the first institution admin is
created only by `npm run bootstrap:admin` / `cf_bootstrap_institution_admin`, which refuses once an
admin exists; no UI grants roles yet. When the realm ships it becomes the source of truth and the
table becomes a cache (`CHAIN_SYNC`). The admin "Staff & roles" page says this plainly.

## ADR-012: Department administrators use the staff portal
A separate `/department` portal duplicated most of `/staff`. Department admins now enter `/staff`,
which adds their department-scoped tools (pending student verifications today; assignment and
workload later). Scope is enforced by the server (`departmentIds` on the principal, permission
checks in loaders and handlers), not by which portal renders.

## ADR-013: Design gallery is development-only
`/design` shows every component and wallet state with labelled sample data. Its layout calls
`notFound()` when `NODE_ENV === "production"` (verified: 404 from `next start`). It has no session,
reads no real data and opens no protected route. Its portal previews use a `preview` prop on the
portal frame that fixes the active path and shows a static account chip. That prop grants nothing:
it is not a role switcher, and real portals are reachable only through the server gate.

## ADR-014: Realm caller identity is `cur.Previous()` of a user call, never an argument
Every realm mutation is a crossing function. The caller is `cur.Previous().Address()` after
`cur.IsCurrent()`, and `cur.Previous().IsUser()` is required, so calls relayed through another
realm are refused (`ERR_USER_ONLY`). `unsafe.OriginCaller()` is not used: it is the signer even
when an intermediate realm made the call, which would let any realm a user touches act as them.
Address parameters only ever name the target of an administrative action. Trade-off: CampusFlow
cannot be composed with other realms that call it on a user's behalf; none is planned.

## ADR-015: Bootstrap administrator from a chain-bound deployment profile
`config.gno` holds `deploymentProfile`, `bootstrapAdmin` and `allowedChainID`; `init()` refuses to
run on any other chain, then creates exactly one institution admin. The committed profile is
`local` (chain `dev`, gnodev's public test key). The Onyx profile is generated outside git by
`deploy/prepare-onyx.mjs` from public addresses in environment variables. No exported function can
create an admin from nothing, so no first caller can claim the realm. This replaces the realm part
of ADR-011's bootstrap; the Supabase bootstrap script stays until the app reads roles from the realm.

## ADR-016: Per-subject audit history as sequence slices
The audit log is one avl tree keyed by the zero-padded global sequence. Each account, request,
department and service keeps a `[]uint64` of its own sequences instead of a second
`subject/seq` index tree. Measured on gnodev: about 35% less storage and 15% less gas per status
transition. Slices grow with the subject's history; a request has at most tens of entries.

## ADR-017: Roles come only from the realm; the interim registry is retired (supersedes ADR-011)
Prompt 05 forbids roles that can be edited in the database. Roles, verification and suspension are
read from the realm (`GetAccount`, via `vm/qeval`). `institutional_memberships` holds the last read:
it is written only by the server right after a chain read, and is reused for at most
`ROLE_CACHE_TTL_SECONDS` (60 s by default). Sensitive operations always re-read the chain
(`getFreshPrincipal`).

If the realm is unconfigured or unreachable, nobody holds a chain role (fail closed).
`wallet_accounts.status` remains an off-chain lock that can only remove access.

The interim registry is retired:
- `role_assignments` is renamed `legacy_interim_role_assignments`, with all privileges revoked and
  no readers;
- `cf_bootstrap_institution_admin` is dropped;
- `npm run bootstrap:admin` now only explains where the first admin comes from (ADR-015).

## ADR-018: No Supabase Auth; server-controlled data access with the secret key
- **Why not Supabase Web3 auth.** Supabase's Web3 sign-in supports Ethereum and Solana only.
- **Why not CampusFlow-issued JWTs.** CampusFlow could issue JWTs that Supabase accepts (custom
  OIDC or an imported signing key). They were not adopted:
  - they would put a bearer credential for PostgREST in the browser;
  - they would still need server checks, because roles live on chain;
  - they would go stale whenever a chain role changes.
- **What the server does instead.** The server uses `SUPABASE_SECRET_KEY` (or the legacy
  `SUPABASE_SERVICE_ROLE_KEY`), which **bypasses RLS**. Protection comes from three things:
  - the central `authorize()` layer;
  - actor-scoped SQL functions that re-check ownership and department;
  - deny-all RLS plus revoked grants for `anon` and `authenticated`. This guards against direct API
    access only. It does not guard against server bugs.
- **The browser holds no Supabase key.**

## ADR-019: Two-step, chain-confirmed review decisions
The server never signs or broadcasts transactions.
- **Prepare.** For an approval or an on-chain rejection, the server returns the exact realm call:
  `VerifyStudent`, `Grant*`, or `RejectRegistration` with a commitment to the private reason. The
  reviewer signs it in Adena.
- **Confirm.** The server then re-reads the realm and records the decision only if two things hold:
  - the account state matches;
  - the realm's audit entry for the account (`GetAuditEntry(updatedSeq)`) shows the expected
    action. Its `actor` becomes the reviewer of record.
- **Transaction hashes** sent by the browser are kept as references only.

## ADR-020: Sessions bound to wallet and chain; rotation; CSRF by origin and content type
- **Binding.** A session belongs to one address and one chain ID.
  - The browser sends `X-CampusFlow-Wallet` with the address Adena reports; a mismatch revokes the
    session (`WALLET_CHANGED`).
  - The client also signs out on account change and disconnect.
  - A network switch keeps the session. The guard warns, and transactions pin `networkInfo`. The
    server never accepts a session for another chain.
- **Rotation.** `POST /api/auth/session/refresh` rotates the token. The absolute lifetime is
  unchanged.
- **CSRF.** Mutations require:
  - an exact `Origin`;
  - `Sec-Fetch-Site: same-origin` when the header is present;
  - `Content-Type: application/json`, which needs a preflight that CampusFlow never answers.
    Multipart uploads rely on the Origin check.
