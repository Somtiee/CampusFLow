# Build Roadmap: Ten Prompts

Each prompt ends with: passing `npm run check` + `npm run build`, updated docs, and an explicit
list of what is built vs. still designed. No prompt claims a feature works without a test or a
recorded manual verification.

## Prompt 01: Architecture, wallet-first identity & foundation ✅ (this prompt)
- Next.js 16 scaffold (strict TS, Tailwind v4, Framer Motion, Lucide, Vitest)
- Research: Adena SDK typings/source → `signArbitrary` (ADR-036) chosen for sign-in
- Built + tested: auth message, wallet-proof verification (real keys), session token hashing,
  salted commitments, address validation, access-state derivation, permission matrix, grant rules,
  redirect safety, proxy, PortalGate (verified against prod server), Adena detection UI
- Docs: product, architecture, identity, wallet auth, data model, security, roles, flows, roadmap, decisions

## Prompt 02: Wallet sign-in & sessions (end to end)
- Supabase project + CLI, migrations for `wallet_accounts`, `auth_challenges`, `sessions`; RLS deny-all; generated types
- `POST /api/auth/challenge`, `POST /api/auth/verify` (atomic nonce consume), `GET /api/auth/session`, `POST /api/auth/logout`
- `getPrincipal()` real lookup: HMAC token, idle/absolute expiry, revocation, sliding refresh
- Client `WalletProvider` (AdenaSDK): connect, account/network listeners, mismatch logout, switch-network prompt
- `/connect` sign-in flow with all failure states; rate limiting; Origin checks
- Tests: route handlers incl. replay race, expired, wrong domain; component tests; manual Adena run on onyx-1

## Prompt 03: Design system, marketing site & portal shells
- Tokens, typography, components (buttons, inputs, tables, dialogs, toasts, status badges, empty states), dark mode, a11y
- Role-aware navigation, account menu (address, network, sign out), responsive portal layouts
- Transaction-explainer and gas-confirmation components (UI only)

## Prompt 04: Gno realm: registry, roles, audit
- Install gno toolchain; `chain/campusflow` realm: register, role registry (`GrantRole`/`RevokeRole`,
  no self-grant, last-admin invariant), student verification flag, request registry, status
  transitions, append-only audit, render pages
- Admin bootstrap via address constant in `init()`; Gno tests for every authorisation path
- Deploy to `onyx-1`; `lib/gno` read client (qeval/qrender) and `MsgCall` builders; tx confirmation + role-cache sync
- Gas UX: fee shown by Adena, no hard-coded prices; faucet guidance

## Prompt 05: Onboarding & verification
- Student and staff verification forms (private), document upload, email evidence OTP
- Reviewer queues (`/admin/verifications`, department scope), request-info loop
- Approve → reviewer signs realm tx → confirm → role cache → access state updates
- Suspension/revocation tools; wallet-rotation flow

## Prompt 06: Service catalogue & request engine
- Departments and services admin (form schemas, required documents, SLA, anchoring policy)
- Request lifecycle state machine (server + realm), commitments, chain anchoring, reconciliation
- Private document storage with signed URLs, malware/MIME checks
- Student: browse, submit, track, cancel, resubmit

## Prompt 07: Service modules & staff operations
- Transcript requests, enrollment verification (verifiable letter + on-chain check page),
  student clearance (multi-department), general enquiries, document collection
- Staff workspace: queue of assigned work, claim/assign, review, notes, outcome transactions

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
