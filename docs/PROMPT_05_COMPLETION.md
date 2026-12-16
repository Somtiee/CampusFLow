# Prompt 05 Completion: Wallet-First Authentication, Supabase Database, Private Data, Session Security

Design record: [AUTH_DATA_ARCHITECTURE.md](AUTH_DATA_ARCHITECTURE.md). Setup:
[SUPABASE_SETUP.md](SUPABASE_SETUP.md). Decisions: ADR-017 to ADR-020 in [DECISIONS.md](DECISIONS.md).

## 1. What was built

| Area | Built | Where |
|---|---|---|
| Sign-in | ADR-036 challenge with domain, URI, chain ID, nonce, issued-at and expiry. Single use. Verified on the server with `verifyArbitrarySignature`. | `src/lib/auth/handlers.ts`, `src/lib/security/*` |
| Sessions | HttpOnly cookie (`__Host-`, `Secure` in production), HMAC-hashed token, idle and absolute expiry, rotation, logout / logout everywhere, wallet and chain binding | `handlers.ts`, `handler-kit.ts`, `cf_*_session` SQL |
| CSRF and abuse | Origin, `Sec-Fetch-Site` and JSON content-type checks; rate limits backed by the database | `handler-kit.ts`, `cf_hit_rate_limit` |
| Auth audit | Append-only `authentication_events` and `access_audit_logs` | migration 20261210000100 |
| Roles from the realm | `GetAccount` read via `vm/qeval`, 60 s mirror, fresh read for sensitive operations, fail closed | `src/lib/gno/realm-reader.ts`, `src/lib/auth/principal-resolver.ts` |
| Central permissions | `authorize(principal, action)`: role matrix plus ownership, department and institution scope | `src/lib/auth/authorize.ts` |
| Student verification | Submit, then the student registers on chain (`RegisterStudent`) and the server confirms the commitment. An admin prepares `VerifyStudent`, signs it in Adena, and the server confirms from realm state and the audit entry. | `src/lib/auth/applications.ts` |
| Staff access | The same flow with `RegisterStaff` and `GrantServiceOfficer` / `GrantDepartmentAdmin` / `GrantInstitutionAdmin`. Department admins are limited to service officers in their own department. | `applications.ts`, `authorize.ts` |
| Private documents | Four private buckets. Uploads are proxied with size and magic-byte checks and unguessable paths. Downloads use 60 s signed URLs after authorisation, and each read is audited. | `src/lib/auth/documents.ts`, `src/lib/storage/*` |
| Database | Identity, service, request, document and security tables, RLS on with no policies, no `anon` / `authenticated` grants, `seed.sql`, `config.toml` | `supabase/` |
| Client | `X-CampusFlow-Wallet` header on every API call; sign-out on account change or disconnect, and a warning on the wrong network | `src/lib/http/fetch-json.ts`, `src/components/wallet/wallet-provider.tsx` |

## 2. What was not done (and why)

- **Not deployed.** Nothing is deployed to Onyx and no testnet funds were spent. While
  `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH` is empty, every principal is CONNECTED or
  PENDING_VERIFICATION and no role is granted. This is intentional (ADR-017).
- **Untested against live services.** Nothing was run against a live Supabase project or a real
  Adena extension. The tests use PGlite (the real migrations) and a test-only realm double
  (`src/test/fake-realm.ts`). That double is never imported by app code.
- **Storage bucket SQL untested.** The bucket-creation block in the migration only runs where the
  `storage` schema exists (Supabase), so PGlite does not exercise it.
- **No reviewer console UI.** The admin APIs exist. The admin, staff and student portal screens
  for these flows are not built (Prompt 05 said not to start the student portal).
- **Supabase Web3 auth not used.** It supports only Ethereum and Solana. Custom JWTs were
  evaluated and not adopted (ADR-018).

## 3. Tests

The 20 required cases are in `src/lib/auth/security.integration.test.ts`, one `describe` per
number. Each one runs the real handlers against real Postgres (PGlite) with real secp256k1
signatures:

| # | Case | Key assertions |
|---|---|---|
| 1 | Valid auth | 200, session cookie, CONNECTED, events `CHALLENGE_ISSUED`→`SIGN_IN_SUCCEEDED`, only an HMAC stored |
| 2 | Invalid signature | Wrong key, altered message or malformed proof is rejected and logged; no session |
| 3 | Expired nonce | Rejected by the app clock and, independently, by the database |
| 4 | Replayed nonce | Second use fails; 3 concurrent verifies give exactly 1 session |
| 5 | Incorrect domain | Challenge from another origin gives `DOMAIN_MISMATCH`; bad or missing Origin, cross-site fetch and `text/plain` are rejected |
| 6 | Wrong network | Wrong chain challenge, signature from another chain, session on another deployment and network-change logout are all rejected |
| 7 | Wallet change | Header mismatch gives 401 `WALLET_MISMATCH` and revokes the session; the new wallet must sign in itself |
| 8 | Wallet disconnection | Logout `WALLET_DISCONNECTED`; the session reads as unauthenticated |
| 9 | Expired session | Idle and absolute expiry; rotation invalidates the old token |
| 10 | Session revocation | Single and everywhere; a chain suspension shows on a fresh read |
| 11 | Unauthorised student data | CONNECTED users can't upload request documents or read applications; owners never see internal notes |
| 12 | Cross-wallet access | Another student's document gives 403 plus a `DENIED` audit row; other wallets' requests and applications are refused |
| 13 | Unauthorised staff access | An APPROVED database row or a forged mirror row grants nothing; the fresh chain read wins |
| 14 | Department scope | Officers see their own department's requests and documents only; department admins get `OUT_OF_SCOPE` outside their department |
| 15 | Admin escalation | DA→DA/IA grants are refused; a confirm without chain state gives `CHAIN_STATE_MISMATCH`; the realm refuses too |
| 16 | Private documents | No URL in responses; disguised file gives 415, oversized file 413; 60 s signed URLs; audited; owner-prefix constraint |
| 17 | Self-verification | `SELF_ACTION` in the handler, the SQL and the realm; full approve and reject flows confirmed from chain state |
| 18 | Unauthorised Gno role claims | Body role fields ignored; foreign realm mirror, stale mirror while offline, impersonated answer, revoked role and unconfigured realm all give no role |
| 19 | Migration correctness | All tables, RLS everywhere, no policies or grants, append-only triggers, seed contents, constraints |
| 20 | Server-only secrets | Secrets read only in `server-only` modules; no client component imports server modules; no `NEXT_PUBLIC_` secrets; bundle scan |

Also: `handlers.integration.test.ts` (rate limits, onboarding, withdrawal, off-chain lock) and unit
tests for `realm-reader`, `authorize` and document sniffing.

Results are recorded in §5. The bundle scan in case 20 needs a production build: run
`npm run build`, then `npm run check:bundle`.

## 4. Student portal: exact frontend integration instructions

These instructions are for building the student portal (`src/app/student/**`) on the APIs above.
**Rules:**
- Every call goes through `fetchJson` (`src/lib/http/fetch-json.ts`). It adds the
  `X-CampusFlow-Wallet` header and JSON content type, and sends cookies.
- Never read or store a token in JavaScript. The session is the HttpOnly cookie.
- Never decide access in the browser. Render what the server returns, and treat a `401` as
  "signed out".

### 4.1 Page access (server components)

```ts
// src/app/student/<page>/page.tsx  (server component)
import { portalPrincipal } from "@/lib/auth/portal";
const principal = await portalPrincipal("student"); // PortalGate already enforces VERIFIED_STUDENT
```

- Use `getPrincipal()` for ordinary pages. It may reuse a chain read up to 60 s old.
- Use `getFreshPrincipal()` before showing anything sensitive (documents, request details).
- Read data through server-only store methods scoped to the principal:
  - `getIdentityStore().listRequestsForActor(principal.address)`;
  - `getRequestForActor(principal.address, id)`. Owners get `internal_notes: null`.
  - `getOwnProfile(principal.address)`;
  - `listServices()`.
- Never pass an address that came from the browser to these methods.

### 4.2 Session lifecycle (client)

The `WalletProvider` already handles the session lifecycle. The portal must not add a second
mechanism.

| Event | What already happens | Portal responsibility |
|---|---|---|
| Account switched in Adena | `POST /api/auth/logout {reason:"WALLET_CHANGED"}`, then the guard screen | none |
| Network switched | Session kept; `WalletGuard` shows "Adena is on …" with a Switch button | Disable "Sign" buttons while `wallet.network.chainId !== gnoNetwork.chainId` |
| Disconnected | Logout `WALLET_DISCONNECTED` | none |
| Locked | Session kept; signing fails | Show "Unlock Adena to sign" when a `DoContract` call is rejected |
| Any API `401` (`UNAUTHENTICATED`, `WALLET_MISMATCH`) | Cookie cleared by the server | Call `refreshSession()` from `useWallet()`; the guard then redirects to `/login` |
| Long-lived tab | none | Every ~20 min while the tab is visible, `POST /api/auth/session/refresh` with **no body**. Stop after a `401`. |

- **Session state.** `GET /api/auth/session` returns `{ authenticated, address, chainId, accessState, homePath,
  chainStatus, onboarding, expiresAt, absoluteExpiresAt }`.
- **Unreachable realm.** If `chainStatus` is `"UNAVAILABLE"`, show a
  non-blocking banner: "Can't reach the Gno network; some actions are paused".
- **Sign-out.** Sign-out buttons call `signOut()` from `useWallet()`. "Sign out everywhere" posts to
  `/api/auth/logout?scope=all`.

### 4.3 Verification onboarding (`/onboarding`, CONNECTED → PENDING → VERIFIED)

1. **Submit the form.** `POST /api/onboarding/verification` with
   `{ kind: "STUDENT", details: {...} }` (schema: `src/lib/onboarding/schemas.ts`).
   - `201` returns `{ id, commitment, chainAction }`.
   - `422` returns `error.fields`; show them inline.
   - `409 REQUEST_ALREADY_OPEN` means: load the existing application (step 3).
2. **Attach evidence (optional).** `POST /api/documents` as `multipart/form-data` with `purpose=VERIFICATION`,
   `applicationId=<id>` and `file`.
   - Do **not** set `Content-Type` yourself; let the browser add the boundary.
   - Send the `X-CampusFlow-Wallet` header manually here, because `fetchJson` is JSON-only.
   - Possible errors: `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_FILE_TYPE` (PDF, JPEG, PNG or WebP
     only, checked by content) and `429`.
   - The response is `{ id, name, mimeType, size }`. It never includes a URL.
3. **Register on chain.** If `chainAction` is not `null` (the realm is configured), ask the student to sign it:

   ```ts
   const { pkgPath, func, args, caller } = chainAction; // never build these in the browser
   const res = await adena.DoContract({
     messages: [{ type: "/vm.m_call", value: { caller, send: "", max_deposit: "", pkg_path: pkgPath, func, args } }],
     gasFee,     // from the network gas price: see GNO_FUNCTION_REFERENCE.md "Gas"; never a constant
     gasWanted,  // from simulation (+~5%), never a constant
     networkInfo: { chainId: gnoNetwork.chainId, rpcUrl: gnoNetwork.rpcUrl }, // @/lib/config/network
   });
   ```

   Then call `POST /api/onboarding/verification/registration` with `{ txHash }`. The server
   ignores the hash as proof and re-reads the realm.
   - `200` returns `{ chainRegistered: true }`.
   - `409 CHAIN_STATE_MISMATCH` means the transaction isn't visible yet. Retry after a few seconds
     with backoff, up to about 30 s, then show "Still waiting for the network".
4. **Show status.** `GET /api/onboarding/verification` returns
   `{ open: { id, kind, status, createdAt, commitment, chainRegistered, chainAction, documents } | null, lastDecision }`.
   - Status `INFO_REQUESTED`: show the reviewer's request.
   - `lastDecision.status === "REJECTED"`: show the outcome and offer a new application.
   - `chainRegistered: false` with a `chainAction`: offer "Finish registration" (step 3).
5. **Withdraw.** `DELETE /api/onboarding/verification` with no body. This is only allowed before
   chain registration; after that the server returns `409 CHAIN_REGISTERED`.
6. **After approval.** The admin's `VerifyStudent` transaction is confirmed by the server, and
   `getFreshPrincipal()` returns `VERIFIED_STUDENT`. Call `refreshSession()`; the home path becomes `/student`.

### 4.4 Student documents (inside the portal)

- **Upload.** `POST /api/documents` with `purpose` set to `TRANSCRIPT_SUPPORT` or `CLEARANCE`.
  It requires `VERIFIED_STUDENT`.
- **View.** Call `GET /api/documents/{id}` **when the user clicks**. It returns
  `{ url, expiresAt, name, mimeType }`.
  - Open `url` right away, e.g. `window.open(url, "_blank", "noopener")`.
  - Never store it, put it in `src` attributes that render later, or cache it. It expires in 60 s.
  - On `403` or `404`, show "This document isn't available".
- **Never** build storage URLs or object paths in the browser. Never show bucket names.

### 4.5 Requests (read-only until request submission is built)

- List and detail pages read through `listRequestsForActor` / `getRequestForActor` on the server.
- Display `status`, `activity` and `documents`. `internal_notes` is always `null` for students;
  don't render the section.
- Submitting requests (`SubmitRequest` on the realm plus `service_requests`) is **not built**.
  Show the existing "Coming soon" state; don't fake submissions.

### 4.6 Error codes to handle

| Code | HTTP | UI |
|---|---|---|
| `UNAUTHENTICATED`, `WALLET_MISMATCH` | 401 | Signed out: `refreshSession()` |
| `ACCOUNT_INACTIVE` | 403 | "Your access is suspended": link to support |
| `FORBIDDEN`, `NOT_FOUND` | 403/404 | Generic "not available" (don't reveal existence) |
| `RATE_LIMITED` | 429 | "Too many attempts. Wait a few minutes." |
| `CHAIN_UNAVAILABLE`, `REALM_NOT_CONFIGURED` | 503 | "The Gno network can't be reached. Try again shortly." |
| `CHAIN_STATE_MISMATCH` | 409 | Waiting for the transaction to appear: retry with backoff |
| `BAD_ORIGIN`, `BAD_CONTENT_TYPE` | 403/415 | Bug: report it, don't retry |

## 5. Verification results

See the run recorded below. These are actual command outputs, not expectations.

Run on 2026-12-10 (Windows 11, Node 25):

| Command | Result |
|---|---|
| `npm run check` (`next typegen` + `tsc --noEmit`, ESLint, Vitest) | Typecheck clean, lint clean, **21 test files, 171 tests passed** |
| `npm run build` | Compiled successfully. All 11 API routes are dynamic (`ƒ`). |
| `npm run check:bundle` | 79 client bundle files checked: no server secret names or values |

**Fixed on the way to green** (none of these were skipped):
- `sanitizeFileName` did not split on Windows `\` paths. Fixed.
- A source-scanning test exceeded Vitest's default 5 s timeout under load. It now has a 60 s
  timeout.
- One test expectation was corrected: a DA granting another department returns `OUT_OF_SCOPE`.
- A regression was reverted: the wallet provider had started signing out on a network switch,
  which removed the existing "wrong network" warning. The warning is back and the session is kept
  (ADR-020).

**Not verified here:**
- a live Supabase project (bucket SQL, PostgREST lockdown from outside);
- a real Adena extension (`SignArbitrary`, `DoContract`);
- a deployed realm. Realm behaviour in these tests comes from `FakeRealm`, a test-only double
  that models `GetAccount`, `GetAuditEntry` and the realm's authorisation rules. It is not
  on-chain state.
