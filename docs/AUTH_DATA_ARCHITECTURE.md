# Authentication, Data Access and Private Storage: Architecture (Prompt 05)

This document records the design **before** it was implemented, as Prompt 05 required. Section 10
lists what is built and tested and what is not.

## 1. Findings that drive the design

| Question | Finding | Source |
|---|---|---|
| Does Supabase's built-in Web3 sign-in support Gno? | **No.** `signInWithWeb3` supports Solana and Ethereum wallets only. Gno and Cosmos are not mentioned. | supabase.com/docs/guides/auth/auth-web3 |
| Current Supabase key names | `sb_publishable_…` and `sb_secret_…`. `anon` and `service_role` are the **legacy** JWT keys, being deprecated in early 2027. The secret key bypasses RLS and must never reach a browser (Supabase rejects it from browser user agents). | supabase.com/docs/guides/api/api-keys |
| Can our own JWTs drive RLS? | Yes, in two ways: a third-party **custom OIDC** provider (asymmetric JWTs only, with `kid` and an issuer discovery URL), or **importing a signing key** and minting JWTs whose `role` claim is a Postgres role. | supabase.com/docs/guides/auth/third-party/overview, …/auth/signing-keys |
| Does the service role bypass RLS? | Yes: `service_role` has `bypassrls` when the request carries no user token. | supabase.com/docs/guides/database/postgres/row-level-security |
| Private storage | Buckets are private unless `public = true`. Size and MIME limits are per bucket. `createSignedUrl(path, seconds)` issues short-lived links. | …/storage/buckets/creating-buckets, …/storage/serving/downloads |
| Adena signing | `signArbitrary({ signer, data })` signs text (ADR-036) and `verifyArbitrarySignature` verifies it. `signTransaction` / `Sign` sign a transaction without broadcasting it. `DoContract` signs and broadcasts. | installed `@adena-wallet/sdk@0.1.3` typings, docs.adena.app |
| Realm reads | `@gnolang/gno-js-client@3.1.0` exposes `evaluateExpression(pkgPath, expr)` (`vm/qeval`). The tm2 client exposes `getGasPrice()` (`auth/gasprice`) and `getTransaction(hash)`. | installed package source |
| Realm functions (Prompt 03) | `RegisterStudent(commitment)`, `RegisterStaff(commitment)`, `VerifyStudent(student)` (institution admin), `RejectRegistration(applicant, reasonCommitment)` (institution admin), `GrantServiceOfficer(staff, dept)` (institution admin or that department's admin), `GrantDepartmentAdmin(staff, dept)` and `GrantInstitutionAdmin(staff)` (institution admin). Queries: `GetAccount(addr)` (JSON), `GetAccessState(addr)`, `VerifyAccountCommitment(addr, c)`, `GetAccountHistory(addr, offset, limit)` (audit entries with `action` and `actor`). | `chain/campusflow/*.gno` |

## 2. Wallet authentication (decision: keep ADR-036 challenge signing)

Sign-in already uses the best available mechanism: a one-time nonce challenge signed with Adena
`signArbitrary`, verified on the server with the SDK verifier (see
[WALLET_AUTHENTICATION.md](WALLET_AUTHENTICATION.md)). The challenge binds:

- the **domain** and origin;
- the **network** (chain ID);
- the **address**;
- a 256-bit **nonce**;
- the **issue and expiry times** (5 minutes by default).

The server stores the exact message. It rejects a proof that:
- is expired or was already consumed (one-time use is enforced by an atomic conditional `UPDATE`);
- was issued for another domain or chain;
- is signed by any key other than the claimed address's.

Signing the challenge costs no gas and moves no funds. The fallbacks (a signed transaction, or an
on-chain nonce that would cost gas) stay documented but unbuilt, because no target wallet lacks
`signArbitrary`. There is **no address-only path**.

Supabase Auth is **not** used for sign-in. Its Web3 provider cannot verify Gno signatures, and
there is no Gno provider.

## 3. Sessions

- **Token.** 256 random bits in an HTTP-only cookie, `SameSite=Lax`, `Secure` in production, with
  the `__Host-` prefix in production. The database stores only `HMAC-SHA256(pepper, token)`.
- **Lifetime.** A sliding idle window (30 min default) inside an absolute lifetime (8 h default).
- **Renewal.** `POST /api/auth/session/refresh` rotates the token: a new random token replaces the
  old hash, and the absolute expiry stays fixed.
- **Logout and revocation.** Logout revokes this session, or every session with `?scope=all`. A
  revoked or expired session resolves to nothing on its very next request (there is no principal
  cache across requests).
- **CSRF.**
  - Every state-changing endpoint requires `Origin` to equal the app origin.
  - It rejects `Sec-Fetch-Site` values other than `same-origin` when the header is present.
  - JSON endpoints require `Content-Type: application/json`, which a cross-site form cannot send
    without a CORS preflight. The app answers no preflight.
- **Wallet binding.** Each session is bound to one address and one chain ID.
  - The browser sends its current wallet address in `X-CampusFlow-Wallet` on API calls. If that
    differs from the session's address, the server **revokes the session** (`WALLET_CHANGED`) and
    answers 401. A switched account therefore never acts with the old account's session, and the
    new account must sign its own challenge.
  - The client revokes the session itself on Adena `changedAccount`, `changedNetwork`, lock or
    disconnect (`POST /api/auth/logout` with a reason).
  - The server also rejects a session whose chain ID is not the configured network.
- **Rate limiting.** Challenges are limited per address and per IP (existing). Failed
  verifications, uploads and submissions are limited through a generic fixed-window table
  `rate_limits`. IPs and user agents are stored only as keyed hashes.
- **Auth audit.** `authentication_events` records:
  - challenge issued;
  - sign-in success and failure, with the reason;
  - rate limiting;
  - sign-out;
  - rotation;
  - revocation for wallet change, network change or lock.
- **No tokens in `localStorage`.** The browser never sees a token other than the HTTP-only cookie.

## 4. Supabase data access (decision: server-controlled DAL; no Supabase JWTs)

Two ways to let RLS see the wallet identity were evaluated:

1. **Third-party custom OIDC.** This would need CampusFlow to run an OIDC issuer (discovery
   document plus JWKS) for an asymmetric key.
2. **Imported signing key.** CampusFlow would mint JWTs with `role = authenticated` and
   `sub = <address>`.

Both are possible. **Neither is adopted now**, for three reasons:

- Neither removes the need for server checks, because roles come from the realm, not the JWT.
- Either would put a bearer credential in the browser that works directly against PostgREST,
  which is a second attack surface.
- Minted claims would have to be re-issued whenever a chain role changes.

The decision may be revisited if the browser ever needs direct Supabase access. It does not today.

Adopted design:

- **The browser never talks to Supabase.** No publishable or anon key is shipped. All data access
  goes through Next.js route handlers and server components.
- **One server-only client** (`import "server-only"`) using `SUPABASE_SECRET_KEY` (or the legacy
  `SUPABASE_SERVICE_ROLE_KEY`). This key **bypasses RLS**, so RLS does **not** protect these
  queries. That is stated, not glossed over.
- **Every endpoint derives the principal from the session cookie** (`getPrincipal()`), never from
  a body, query string or header. An address in a request is only ever a *target* that the
  principal acts on, and is authorised as such.
- **Central permission layer** (`src/lib/auth/authorize.ts`). It combines the role-level matrix
  (`can()`) with resource scope:
  - ownership for students;
  - department membership for officers and department admins;
  - institution scope for institution admins.

  Every DAL function calls it before touching data. Denials return `403` with a stable code and
  are written to `access_audit_logs`.
- **The database enforces scope again.** Data functions take the acting address and re-check
  ownership and department scope in SQL against the chain-membership mirror. A DAL bug therefore
  still cannot return another wallet's rows.
- **RLS as an additional layer.** RLS is enabled on every table with **no policies**, and all
  privileges are revoked from `anon` and `authenticated`. If the publishable key leaks or PostgREST
  is exposed, nothing is readable. This protects against direct API access, **not** against bugs
  in server code that uses the secret key.

## 5. Roles come from the realm (supersedes ADR-011)

The interim off-chain role registry (`role_assignments`, `npm run bootstrap:admin`) is
**retired**. It made roles editable in the database, which Prompt 05 forbids.

- **Source of truth.** Roles, verification state and suspension come from the realm through
  `GetAccount(address)` (a `vm/qeval` query: no gas, no signature).
- **Mirror.** `institutional_memberships` caches the last chain read per address: access state,
  role, department, category, standing, commitment and `observed_at`. It is written **only** by
  the server immediately after a chain read (`cf_record_chain_membership`). No endpoint or
  function lets anyone set a role directly.
- **Freshness.** `getPrincipal()` uses the mirror when it is younger than `ROLE_CACHE_TTL_SECONDS`
  (60 s default) and otherwise re-reads the chain. `requireFreshPrincipal()` **always** re-reads
  the chain and is used before every sensitive operation: approvals, role grants, and access to
  another person's documents.
- **Failure mode.** If the realm is not configured or the RPC is unreachable, the principal gets
  **no chain role** (fail closed). It can still sign in and use onboarding. `principal.chain`
  reports `UNCONFIGURED` or `UNAVAILABLE` so the UI can say why.
- **Access state.** The app derives access state from:
  - the chain account;
  - an off-chain `wallet_accounts.status`, which is a **lock only** that can remove access but
    never grant it;
  - the off-chain onboarding application.

  Realm `VERIFICATION_REJECTED`, `REGISTRATION_WITHDRAWN`, `ROLE_REVOKED` and `UNREGISTERED` map
  to `CONNECTED`.
- **First administrator.** This is the realm's bootstrap admin (ADR-015), not a database row.
- **Local development** uses a real local chain: `gnodev` with the realm, and
  `NEXT_PUBLIC_GNO_RPC_URL=http://127.0.0.1:26657`. Mock chain adapters exist only under
  `src/test/`.

## 6. Student verification workflow

1. **Sign in.** The wallet signs in and gets a `CONNECTED` session.
2. **Submit the application.** The student calls `POST /api/onboarding/verification` with
   private details. The server validates them, stores them in `student_verifications` (status
   `PENDING`), computes `commitment = SHA-256(domain-tag ‖ salt ‖ canonical JSON)`, and returns the
   commitment plus the realm call to sign: `RegisterStudent(commitment)`.
3. **Register on chain.** The student signs `RegisterStudent(commitment)` with Adena
   (`DoContract`). This costs gas, paid by the student. The gas fee comes from the chain's
   `auth/gasprice` query and Adena's own estimate. CampusFlow never hard-codes a gas price.
4. **Confirm registration.** `POST /api/onboarding/verification/registration`. The server reads
   the chain itself and requires all of the following before setting `chain_registered_at`:
   - `verification = PENDING_VERIFICATION`;
   - `category = STUDENT`;
   - `VerifyAccountCommitment(address, storedCommitment) = true`.

   A transaction hash sent by the browser is stored only as a reference; it is never trusted.
5. **Upload documents.** The student uploads supporting documents to the private bucket and links
   them to the application (§8).
6. **Review.** An **institution administrator** reviews the application. The server re-reads the
   admin's role from the chain.
   - **Approve.** `POST /api/admin/verifications/{id}/approve` with `{ step: "prepare" }` returns
     the `VerifyStudent(student)` call. The admin signs it in Adena, then calls the endpoint again
     with `{ step: "confirm", txHash }`. The server then requires:
     - the chain account is `VERIFIED_STUDENT`;
     - the newest realm audit entry for the student is `VERIFY_STUDENT`.

     Only then does it set `APPROVED`, record the **chain's** actor as the reviewer, and create the
     private `profiles` row.
   - **Reject.** The same two-step flow with `RejectRegistration(applicant, reasonCommitment)`.
     The reason stays off-chain; only its commitment goes on chain. An application never
     registered on chain is rejected off-chain only.
   - **Request more information.** This is off-chain only (`INFO_REQUESTED`).
7. **Who may approve.** Nobody can approve themselves: the realm enforces it (`ERR_SELF_ACTION`)
   and so does the server. A browser-supplied role is never consulted.

## 7. Staff access workflow

1. **Apply.** The applicant submits a private staff application to `staff_access_requests` with
   their staff details, the **requested department code** and the **requested role**
   (`SERVICE_OFFICER` or `DEPARTMENT_ADMIN`).
2. **Register on chain.** The applicant signs `RegisterStaff(commitment)`. Registration grants no
   role.
3. **Review.**
   - **Institution admins** may approve any staff application.
   - **Department admins** may approve only `SERVICE_OFFICER` applications for their own
     department, mirroring `GrantServiceOfficer` and `mustDepartmentManager`.
   - **Rejecting** a chain-registered application requires an institution admin (the realm's
     `RejectRegistration` rule).
4. **Approve.** Approval is the same prepare / sign / confirm flow, using
   `GrantServiceOfficer(staff, dept)`, `GrantDepartmentAdmin(staff, dept)` or
   `GrantInstitutionAdmin(staff)`. Confirmation requires the chain account to hold exactly the
   requested role and department. Staff access exists **only** because the chain says so; the
   database row records the decision, not the authority.
5. **No self-assignment.** Self-assignment is impossible at three layers:
   - the realm (`mustNotSelf`);
   - the server (`authorize`);
   - a database check (`reviewer_address <> applicant`).

## 8. Private document storage

- **Buckets.** Four private buckets: `verification-documents`, `transcript-support`,
  `clearance-documents` and `admin-attachments`. Each has a size limit and a MIME allow-list
  (PDF, JPEG, PNG, WebP). The migration creates them only when the `storage` schema exists, and
  `supabase/config.toml` declares the same buckets for local development.
- **Uploads go through the server.** `POST /api/documents` (multipart). The server:
  - authenticates, authorises the purpose and rate-limits;
  - checks size;
  - **sniffs the magic bytes** against the declared type;
  - computes SHA-256;
  - stores the object at an **unguessable path** (`<address>/<uuid>`);
  - records it in `documents`.

  The browser never receives a storage key or a permanent URL.
- **Downloads.** `GET /api/documents/{id}` authorises the read: the owner, the institution admin
  for verification documents, or department staff for request documents. It writes an
  `access_audit_logs` row and returns a **60-second signed URL**.
- **Nothing about documents goes on chain**, neither URLs nor paths. Only commitments do.

## 9. Database (Supabase migrations)

`supabase/migrations/20261210000100_wallet_auth_data_model.sql` evolves the Prompt 02 schema. It
does not rewrite it.

| Area | Tables |
|---|---|
| Identity | `profiles`, `wallet_accounts`, `student_verifications`, `staff_access_requests`, `institutional_memberships` (chain mirror), `departments` |
| Services | `service_categories`, `service_catalogue`, `service_requirements` |
| Requests | `service_requests`, `request_documents`, `request_submissions`, `request_assignments`, `request_internal_notes`, `request_activity` |
| Documents | `documents` |
| Security | `authentication_events`, `session_records` (renamed from `sessions`), `access_audit_logs`, `rate_limits`, `auth_challenges` |

- **Migration of existing data.** `verification_requests` rows are copied by kind into
  `student_verifications` and `staff_access_requests`, then the table is dropped.
  `role_assignments` is renamed to `legacy_interim_role_assignments`. It is kept for history but
  read by nothing, and all its privileges are revoked.
- `seed.sql` contains departments, service categories, services and requirements for local
  development. It contains **no wallets and no roles**, because roles come only from the chain.

## 10. Status

Updated at completion in [PROMPT_05_COMPLETION.md](PROMPT_05_COMPLETION.md).
