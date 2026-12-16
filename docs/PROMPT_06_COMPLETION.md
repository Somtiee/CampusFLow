# Prompt 06 — Student portal, service catalogue, on-chain request submission

This is the completion record for Prompt 06. It covers what shipped, why,
and what is still mocked, so a reviewer can follow the end-to-end student
flow and understand which boundaries are proven versus stubbed.

## 1. End-to-end flow (8 steps)

1. **Connect** — Adena is detected (`src/components/wallet/wallet-provider.tsx`).
   Unsupported versions and missing accounts render the shared "not available"
   views. Nothing happens on-chain yet.
2. **Authenticate** — The challenge / ADR-036 signature / verify handshake
   from Prompt 05 opens a server session. The student lands on
   `/student` via `portalPrincipal("student")`.
3. **Onboarding** — If the student is not yet `VERIFIED_STUDENT`, the
   dashboard shows a verification alert and the catalogue blocks new
   submissions behind `/onboarding`.
4. **Catalogue** — `/student/services` lists the seven seeded services with
   eligibility, required documents and whether a signature is needed. The
   data comes from `src/lib/services/catalogue.ts` and the realm's
   institution config via the service catalogue table.
5. **Compose** — `/student/requests/new?service=CODE` runs the
   per-service form (`src/components/requests/service-form.tsx`) with inline
   zod validation. Only the typed payload is sent to the server.
6. **Commit and save (off-chain)** — `POST /api/requests` validates again,
   assigns an opaque `R-…` id, generates a 32-byte salt, computes the
   SHA-256 commitment and writes a SUBMITTED row plus its revision
   payload inside a transaction. The salt and payload never leave the
   server. See `cf_submit_request` in
   `supabase/migrations/20261211000100_request_engine.sql`.
7. **Sign and broadcast** — The wizard calls Adena's `DoContract` with
   `SubmitRequest(id, service, commitment)`. Only the opaque reference and
   the commitment hash cross the chain boundary — no PII. Rejections,
   insufficient balance, mismatched networks and unsupported wallet
   versions are surfaced with their own copy and keep the private row
   around for retry.
8. **Confirm** — `POST /api/requests/:id/confirm` re-reads the realm,
   verifies the commitment matches via `VerifyRequestCommitment` and only
   then writes the tx reference and `chain_confirmed_at`. Until that
   call succeeds the request stays in a "pending anchor" state, and the
   detail page offers a retry that re-sends the SAME transaction.

Public verification lives at `/verify/[reference]`. It reads
`publicRequestSummary` + `getRequest` + `verifyRequestCommitment` and
intentionally shows only status, service, department, commitment hash
and audit sequence. No owner, no payload, no documents.

## 2. New files

Client/pages

- `src/app/student/services/page.tsx`
- `src/app/student/requests/page.tsx`
- `src/app/student/requests/new/page.tsx`
- `src/app/student/requests/[id]/page.tsx`
- `src/app/student/notifications/page.tsx`
- `src/app/verify/[reference]/page.tsx`
- `src/components/requests/submission-wizard.tsx`
- `src/components/requests/service-form.tsx`
- `src/components/requests/anchor-recovery.tsx`

API routes

- `src/app/api/requests/route.ts` (GET list / POST submit)
- `src/app/api/requests/[id]/route.ts`
- `src/app/api/requests/[id]/confirm/route.ts`
- `src/app/api/requests/[id]/cancel/route.ts`
- `src/app/api/requests/[id]/resubmit/route.ts`
- `src/app/api/verify/[reference]/route.ts`

Server lib

- `src/lib/services/catalogue.ts` — codes, zod payload schemas, UI meta
- `src/lib/services/status.ts` — status label + tone
- `src/lib/auth/requests.ts` — handlers (submit / confirm / cancel / resubmit / own-list / own-read / public verify)
- `src/lib/auth/requests.integration.test.ts` — full engine test harness
- `src/lib/services/catalogue.test.ts` — zod form validation

Updated

- `src/lib/identity/store.ts` — new RPC wrappers + types
- `src/lib/gno/realm-reader.ts` — `getRequest`, `verifyRequestCommitment`, `getRequestHistory`
- `src/lib/wallet/adena-adapter.ts` — `doContract` with typed outcomes
- `src/components/wallet/wallet-provider.tsx` — exposes `doContract`
- `src/test/fake-realm.ts` — full request lifecycle in-process
- `src/test/fake-wallet.ts` — mock `doContract`
- `src/components/dashboard/student-dashboard.tsx` — request stats, shortcuts, announcements, verification alert
- `src/lib/dashboard/loaders.ts` — real request stats in dashboard data
- `supabase/migrations/20261211000100_request_engine.sql` — schema, uniques, RPCs
- `supabase/seed.sql` — two new services

## 3. On-chain / off-chain contract

The flow preserves the privacy guarantee of Prompt 03:

- The **commitment** is `SHA-256("campusflow:commitment:v1:" || "service_request" || "\n" || salt[32] || canonicalJson(payload))`.
- The **payload** stays in `request_submissions` (`payload jsonb`, `commitment_salt bytea`).
- The **chain** sees only `(id, serviceCode, commitment)`.
- The **transaction hash** is recorded after the server has re-read the
  realm and confirmed the commitment matches; the browser-supplied hash
  is a reference, not proof.

The migration adds `service_requests_commitment_uq` so a replay cannot
reuse a commitment, matching the realm's `ValidatorErrCommitmentReused`.

## 4. Failure modes handled

| Failure | What the user sees | What the system does |
| --- | --- | --- |
| Adena rejected | "You declined the transaction." | Private payload kept, reference shown, retry button re-signs the same call. |
| Insufficient balance | Explicit gas-fee message | Same as above; no new row, no new commitment. |
| Network mismatch | Named wallet network vs CampusFlow's chain | Same as above. |
| RPC / timeout | "Confirming is taking longer than expected." | Up to 6 retries with backoff on `CHAIN_STATE_MISMATCH`; the request lives in "pending anchor" until it resolves. |
| Failed transaction on chain | Alert; detail page shows Pending anchor | DB never writes `chain_confirmed_at` without a commitment match. |
| Duplicate submission | `REQUEST_ALREADY_OPEN` error | Unique index on open requests per (owner, service) blocks the second one. |
| User navigated away | Request stays in list with "Pending anchor" chip | `/student/requests/[id]` offers the same chain call for retry. |

Gas UX: Adena shows its own fee; CampusFlow never adds a platform fee or
invents a number. The wizard tells the student the fee comes from Adena
and does not display a value the server did not get back from Adena.

## 5. Tests

Final numbers from `npm run check`:

- typecheck: ok
- lint: ok
- vitest: 187 tests across 22 files, all passing

Highlights added in this prompt:

- `src/lib/auth/requests.integration.test.ts` — 11 tests covering submit
  + confirm, service-specific validation, verification gate, suspension,
  duplicate open request, scoped reads and writes, cancel on chain,
  resubmit flow, public verification, idempotent retry, CSRF, wallet
  mismatch.
- `src/lib/services/catalogue.test.ts` — 6 tests on the per-service
  payload schemas (transcript delivery requirement, enquiry minimum
  length, document collection postal address, clearance
  acknowledgement).
- `src/lib/auth/security.integration.test.ts` — updated to generate a
  distinct commitment per inserted test row, so the new uniqueness
  constraint cannot false-positive.

## 6. What is still mocked

- **The chain itself.** The fake realm models the full request lifecycle
  in-process; a devnet Onyx integration is still Prompt 07's work.
- **Announcements.** `/student/notifications` renders a hand-authored
  announcement list; CampusFlow does not yet have an announcements
  table.
- **Document uploads at submit-time.** The request API accepts
  `documentIds` that reference the existing upload table; the service
  forms do not yet expose file pickers for the new services. Transcript
  and clearance forms show the attach step and record ids when
  provided.
- **Queue and appointments.** Still feature-pending tiles on the
  dashboard — they are not part of Prompt 06's scope.

## 7. Where to look

- `src/lib/services/catalogue.ts` — the spine: codes, schemas, UI meta.
- `src/lib/auth/requests.ts` — the only writer for `service_requests`;
  everything flows through it.
- `supabase/migrations/20261211000100_request_engine.sql` — DB RPCs with
  a per-owner advisory lock; grants EXECUTE to `service_role` only.
- `src/components/requests/submission-wizard.tsx` — the client state
  machine (form → saving → signing → confirming → done | error), with
  explicit recovery paths.
- `src/app/verify/[reference]/page.tsx` — shows exactly what a public
  viewer may see and no more.
