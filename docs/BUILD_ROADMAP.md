# Build Roadmap: Ten Prompts

Each prompt ends with: passing `npm run check` + `npm run build`, updated docs, and an explicit
list of what is built vs. still designed. No prompt claims a feature works without a test or a
recorded manual verification.

## Prompt 01: Architecture, wallet-first identity & foundation ✅
- Next.js 16 scaffold (strict TS, Tailwind v4, Framer Motion, Lucide, Vitest)
- Research: Adena SDK typings/source → `signArbitrary` (ADR-036) chosen for sign-in
- Built + tested: auth message, wallet-proof verification (real keys), session token hashing,
  salted commitments, address validation, access-state derivation, permission matrix, grant rules,
  redirect safety, proxy, PortalGate (verified against prod server), Adena detection UI
- Docs: product, architecture, identity, wallet auth, data model, security, roles, flows, roadmap, decisions

## Prompt 02: Product design, responsive UI/UX and Adena wallet experience ✅
Delivered (this prompt also pulled in the sign-in backend planned for 02 and the shells planned for 03):
- Supabase migration (identity tables, RLS deny-all, `cf_*` RPC functions); `/api/auth/*` and
  `/api/onboarding/verification`; real `getPrincipal()`; interim role registry (ADR-011); admin bootstrap script
- Design system (tokens, typography, 20+ components), brand mark, landing page, `/verify`
- Adena adapter + wallet state machine + provider: detect, connect, account/network/connection
  events, switch/add network, ADR-036 signing; states A–O; account-change and disconnect sign-out
- `/login` (steps 1–3), `/onboarding` (steps 4–6), three portal frames, dashboards with real
  identity data and honest "coming soon" sections, settings with session and sign-out-everywhere
- Route protection: proxy → PortalGate (Access denied) → per-page/loader checks; `WalletGuard`
- Tests: 141 (PGlite integration, component, axe a11y, gate); responsive sweep 360–1440
- Not yet done: run against a live Supabase project and real Adena on onyx-1; dark mode;
  transaction-explainer/gas components (move to Prompt 04)

## Prompt 03: Gno identity registry, role authorization, request engine, audit ✅ (as issued)
Delivered (this pulls the realm work planned for Prompt 04 forward; see docs/PROMPT_03_COMPLETION.md):
- Portable gno toolchain (Onyx `chain/mainnet` line); `chain/campusflow` realm: registration,
  verification, role grants/revocation (no self-grant, scoped department admins, last-admin
  invariant), suspension, departments/services, request registry, 8-status engine, assignment,
  hash-chained append-only audit log with events, read-only JSON queries, Render pages
- Bootstrap admin from a deployment profile bound to a chain ID; `deploy/prepare-onyx.mjs`
  generates the Onyx build from environment addresses (never keys)
- 43 Gno tests (required scenarios 1–34 plus extras and 3 filetests), fmt/lint clean; 7 mutation
  checks; measured gas and storage on gnodev
- Not done: Onyx deployment; frontend integration; dark mode, transaction-explainer and gas
  components (still open from the original plan)

## Delivered as Prompt 05: Wallet-first auth, Supabase database, private data, session security ✅
The user's Prompt 04 was the theme system. Prompt 05 delivered the parts of the planned
Prompts 04–06 listed below. Details: [PROMPT_05_COMPLETION.md](PROMPT_05_COMPLETION.md).

| Area | Delivered |
|---|---|
| Realm reads | `src/lib/gno` qeval read client and role mirror (`institutional_memberships`, ADR-017). The interim registry is retired. |
| Sessions | Rotation, wallet and chain binding, CSRF checks, rate limits, auth audit events |
| Data model | Identity, services, requests, documents and security tables. `seed.sql`, `config.toml`. |
| Workflows | Verification and staff-access APIs with the chain-confirmed decision flow (ADR-019) |
| Storage | Private buckets, magic-byte checks, signed URLs |
| Tests | 20-case security suite |

**Still open:**
- deployment to Onyx;
- the reviewer console UI;
- the staff request operations (`StartReview`, `RequestInformation`, `ApproveRequest`, `RejectRequest`, `MarkReadyForCollection`, `CompleteRequest`).

## Delivered as Prompt 06: Student portal, service catalogue, on-chain request submission ✅

Covers the full student side of the request lifecycle: catalogue, forms, commitment,
on-chain `SubmitRequest` through Adena, server-verified confirmation, public verifier,
dashboard with real stats, resubmission and cancellation. Details:
[PROMPT_06_COMPLETION.md](PROMPT_06_COMPLETION.md).

| Area | Delivered |
|---|---|
| Services | Seven services with per-service zod payload schemas and UI metadata. |
| Submission | `SubmitRequest(id, service, commitment)` via Adena `DoContract`. Opaque reference, server-generated salt, SHA-256 commitment. |
| Confirm | Server re-reads the realm with `VerifyRequestCommitment` before writing `chain_confirmed_at`. |
| Recovery | Private payload persists across failed signatures; retry re-sends the same transaction. |
| Student UI | Dashboard with real request stats, services catalogue, requests list, detail page, notifications, settings. |
| Public verifier | `/verify/[reference]` returns status, service, department, commitment match. No PII. |
| Tests | Request engine integration (11), catalogue zod (6), updated security suite. |

**Still open:**
- ~~the staff request operations~~ (Prompt 07);
- deployment to Onyx;
- the reviewer console UI.

## Delivered as Prompt 07: Staff operations, request processing, on-chain administrative actions ✅

Staff portal for processing requests with every decision recorded by the realm. Details:
[PROMPT_07_COMPLETION.md](PROMPT_07_COMPLETION.md).

| Area | Delivered |
|---|---|
| Access | Service officers and department admins (own departments); institution admins read-only oversight, because the realm doesn't make them handlers. Fresh realm role read on every staff API call. |
| Inbox | `/staff/requests`: reference search, service/status/department/assignment filters, date sort, pagination, overdue from published processing times. |
| Workspace | `/staff/requests/[id]`: submission, student profile, requirements, private documents (short-lived links) with reviews, messages, internal notes, timeline split on-chain/off-chain, assignment, audit verification. |
| Transactions | prepare → Adena → confirm from the realm's audit entry for `StartReview`, `RequestInformation`, `ApproveRequest`, `RejectRequest`, `MarkReadyForCollection`, `CompleteRequest`, `AssignRequest`, `UnassignRequest`. Idempotent prepare; abandon on decline; pending never shown as success. |
| Projection | `cf_staff_apply_chain` is the only writer of staff-driven status/assignee, from server realm reads. Students' pages project the same way. |
| Notifications | `notification_events` outbox fed by a trigger on confirmed activity (8 event kinds). Delivery is Prompt 08/09. |
| Tests | 17 staff scenarios (`staff.integration.test.ts`) on PGlite + the real migrations; test realm now enforces the realm's handler, assignee and transition rules. |

## Prompt 04: Realm deployment and frontend integration
- Deploy to `onyx-1` (follow docs/GNO_TESTING.md §5); second institution admin right after
- `src/lib/gno`: qeval/qrender read client with result parsing; `MsgCall` builders; simulation-based
  gas estimate; error-code mapping (docs/GNO_FUNCTION_REFERENCE.md §4)
- Role cache sync from `GetAccessState`/`GetAccount` (replaces ADR-011's interim registry); tx
  confirmation; audit-head change detection
- Gas UX: transaction explainer, fee shown by Adena, no hard-coded prices; faucet guidance
- Decide the session-key policy (docs/GNO_SECURITY_REVIEW.md §5)

## Prompt 05: Onboarding & verification
- ~~Student and staff verification forms~~ (built in Prompt 02); document upload, email evidence OTP
- Reviewer console (admin portal; department scope in the staff portal), request-info loop
- Approve → reviewer signs realm tx → confirm → role cache → access state updates
- Suspension/revocation tools; wallet-rotation flow

## Prompt 06: Service catalogue & request engine
- Departments and services admin (form schemas, required documents, SLA, anchoring policy)
- Request lifecycle state machine (server + realm), commitments, chain anchoring, reconciliation
- Private document storage with signed URLs, malware/MIME checks
- Student: browse, submit, track, cancel, resubmit

## Prompt 07: Service modules & staff operations (delivered above)
- ~~Staff workspace: queue of assigned work, assign, review, notes, outcome transactions~~
- Still open: issued-document upload (e.g. transcript PDF), verifiable enrolment letters,
  multi-department clearance

## Prompt 08: Digital queues & appointments
- Department queues, tickets, call-next counter UI, live position updates
- Appointment slots, booking, reminders, no-show handling

## Prompt 09: Notifications, analytics, SLA & audit explorer
- In-app notifications (+ optional email transport for notices only, never for auth)
- SLA monitoring and breach alerts; department workload and performance; institution analytics
- Audit explorer with on-chain/off-chain cross-verification; public "verify a document/commitment" page

## Prompt 10: Hardening, quality & release
- Nonce-based CSP, rate-limit review, dependency audit, security review against SECURITY_PRIVACY.md
- E2E tests (Playwright) with a test wallet, integration tests against local Supabase + gnodev
- Accessibility audit, performance budgets, observability (structured logs without PII), error reporting
- Deployment (Vercel or equivalent), environment promotion, runbooks, README finalisation
