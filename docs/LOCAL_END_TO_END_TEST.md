# Local end-to-end test

This checklist covers the full synthetic flow (student → document upload →
commitment → local Gno transaction → staff review → public verify) with the
honest status of each step in this working session.

Synthetic data and development wallets only. No remote deployment and no
real-fund transactions.

## 1. Preconditions

| Component | Required | Status in this session |
|---|---|---|
| Node 22+ and dependencies (`npm install`) | yes | present (`node_modules` installed) |
| Local Supabase (or PGlite in tests) | yes | **live Supabase stack not started** (Docker/Supabase CLI not verified) |
| Local Gno node (`gnodev local .`) | yes | **not started** (shell safety classifier unavailable for tool probes) |
| Adena browser extension | for wallet steps | **not available** in this environment |
| `@adena-wallet/sdk` installed | yes | present in `package.json` |

With Supabase:
```powershell
supabase start            # applies supabase/migrations + seed.sql
supabase status           # copy API URL + secret key into .env.local
```
With Gno (`chain/campusflow`):
```sh
. /d/tools/gnoenv-onyx.sh
gnodev local .            # RPC 127.0.0.1:26657, chain id dev
```
App `.env.local`: `NEXT_PUBLIC_GNO_CHAIN_ID=dev`,
`NEXT_PUBLIC_GNO_RPC_URL=http://127.0.0.1:26657`,
`NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH=gno.land/r/dev/campusflow`,
`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SESSION_TOKEN_PEPPER`,
`DOCUMENT_MAX_BYTES=10485760`, `SIGNED_URL_TTL_SECONDS=60`.

## 2. The 15 steps

| # | Step | Implementation | Verified in this session |
|---|---|---|---|
| 1 | Student connects wallet | `WalletProvider` → `AdenaSDK` / `window.adena`; `/login` | Adapter/UI unit tests only; not with the real extension |
| 2 | Student authenticates | `/api/auth/challenge` → `signArbitrary` → `/api/auth/verify`; `src/lib/auth/handlers.ts`; ADR-036 verification `src/lib/security/wallet-proof.ts` | Handler integration tests with real secp256k1 signatures (PGlite); not Adena UI |
| 3 | Student registers identity | Onboarding `POST /api/onboarding/verification`, `RegisterStudent` call prepared; `applications.ts` | `registration.integration.test.ts` (FakeRealm) |
| 4 | Administrator verifies student | `/api/admin/applications/[id]/decision` prepare/confirm; `VerifyStudent`; `administration.ts` | `administration.integration.test.ts` (FakeRealm) |
| 5 | Student requests a transcript | `/student/requests/new?service=TRANSCRIPT` → `ServiceForm` → `POST /api/requests` | `requests.integration.test.ts` (FakeRealm) |
| 6 | Student uploads required supporting documents | `DocumentUploader` → `POST /api/documents` (multipart) → `handleUploadDocument` → private Storage bucket + `documents` row (catalogue-linked) | Server behavior: `documents.integration.test.ts` (PGlite + in-memory `DocumentStorage`); live Storage **not verified** |
| 7 | Request commitment is generated | `handleSubmitRequest`: payload (incl. `documentIds` for schemas carrying it) + 32-byte salt → SHA-256 commitment; `cf_submit_request` validates evidence | `documents.integration.test.ts` + `requests.integration.test.ts` |
| 8 | Student signs the actual local Gno transaction | `SubmissionWizard` → `wallet.doContract({ pkgPath, func: "SubmitRequest", args: [id, code, commitment] })` | **not run against local Gno** (FakeRealm only in tests) |
| 9 | Request is confirmed | `POST /api/requests/[id]/confirm` re-reads `GetRequest`, `VerifyRequestCommitment`, audit entry, locates tx; `cf_confirm_request_anchor` | Handler integration tests with FakeRealm |
| 10 | Staff opens the request | `/staff/requests/[id]` → `loadStaffWorkspace` (fresh realm role read) | `staff.integration.test.ts` (FakeRealm) |
| 11 | Staff reviews the document | `DocumentList` → `DocumentViewer` (short-lived signed URL) + `POST /api/staff/requests/[id]/documents/[documentId]/review` (`ACCEPTED` / `NEEDS_REPLACEMENT` / `REJECTED`, staff-only note) | `documents.integration.test.ts` |
| 12 | Staff performs an authorized request transition | `/api/staff/requests/[id]/actions` prepare → Adena `DoContract` → confirm; `StartReview`/`RequestInformation`/`ApproveRequest`... | `staff.integration.test.ts` (FakeRealm) |
| 13 | Student sees the updated status | student request detail re-projects chain state via `syncRequestFromChain`; `cf_get_own_request` includes `documents[].reviewStatus` but no staff notes | `documents.integration.test.ts`, `staff.integration.test.ts` |
| 14 | Private document access is tested | `GET /api/documents/[id]` (60 s signed URL, audited), `?download=1`, `DocumentViewer`; cross-wallet → 403; staff of handling dept only; removal rules | `documents.integration.test.ts`, `security.integration.test.ts` |
| 15 | Public verification without personal information | `/verify/[reference]` + `GET /api/verify/[reference]`: status/service/commitment/on-chain agreement only | `requests.integration.test.ts` |

## 3. What was actually executed vs. not

### Ran (automated, local test harness)
- `tsc --noEmit` clean and ESLint over `src` clean.
- **Vitest: 34 test files, 328 tests passed** (run from Windows PowerShell).
- Vitest integration suites use **PGlite** (real Postgres WASM) with every
  migration file applied, including the two new ones, plus the seed catalogue.
- Real secp256k1 wallet signatures for auth and proof verification.
- Server request/document lifecycle against `FakeRealm` (test double).
- An in-memory `DocumentStorage` test double for upload/signed-URL calls.

### Could not be run here
- **Live Supabase Storage** (storage buckets, signed-URL expiry) — no local
  Supabase stack was started; the shell safety classifier returned a temporary
  service error for Docker/Supabase probes. See SUPABASE_STORAGE_SETUP.md §4.
- **Real local Gno node (`gnodev`) and `gnokey` transactions** — the shell
  safety classifier returned a temporary service error for tool probes during
  this session; see LOCAL_GNO_RUNTIME.md §7.
- **Real Adena extension** — no browser with the extension; see
  REAL_ADENA_TESTING.md.

These are environment limitations, not verified results. No claim of live
Storage, live Gno, or live Adena success is made.

## 4. Reproducing the full genuine run

1. Complete SUPABASE_STORAGE_SETUP.md §4 (local Supabase stack).
2. Start `gnodev local .` in `chain/campusflow`.
3. `.env.local` per §1 above.
4. Install Adena in the browser, switch to `dev` / `http://127.0.0.1:26657`
   (or add the network; note the extension limitation in REAL_ADENA_TESTING.md).
5. Walk through steps 1–15 on the page with synthetic wallets.
6. Alternatively, for chain-only verification without Adena: use `gnokey`
   (`Local_Gno_Runtime.md` §5) to sign `SubmitRequest` / staff actions and
   confirm through the app's confirm endpoints.
