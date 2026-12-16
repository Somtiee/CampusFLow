# Prompt 02 Completion Report

Product design, responsive UI/UX and the Adena wallet experience. Date: 2026-12-08.

## Verification summary

| Check | Result |
|---|---|
| `tsc --noEmit` (after `next typegen`) | pass |
| `eslint src` | pass, 0 warnings |
| `vitest run` | **141 tests in 16 files, all pass** |
| `next build` | pass; 38 routes (static, partial prerender and dynamic as expected) |
| Production server probes (`next start`) | `/design*` → 404; portal without cookie → 307 `/login?next=…`; forged cookie → redirect, no protected markup; `/api/auth/challenge` without config → 503 `NOT_CONFIGURED` |
| Responsive sweep (in-app browser) | `scrollWidth <= clientWidth` at 360, 390, 430, 768, 1024, 1366, 1440 on `/`, `/login`, `/verify/*`, `/design`, and the three portal previews: no overflow |
| Visual checks | Screenshots reviewed: landing (390, 1440), login state A live without Adena (430), student portal + bottom nav (390), admin overview (768, 1024 with sidebar), staff portal with collapsed sidebar (1440), staff drawer (390), wallet-state gallery |
| Interaction checks | Sidebar collapse persists across pages and keeps accessible names; drawer moves focus to Close, Escape closes it; console clean after fixing a params-outside-Suspense warning |

## Not verified (needs things this environment doesn't have)

- **A real Adena extension on onyx-1.** The in-app browser has no extension, so states B–M were
  verified with a scripted adapter in tests and the gallery, not with Adena itself. Next step:
  run `/login` in a browser with Adena on onyx-1 and walk states B–M.
- **A live Supabase project.** The SQL runs against real Postgres (PGlite) in tests; no hosted
  project is configured (`.env.local` absent), so the portals with real data were not opened in a browser.
- Colour contrast in a browser audit (axe in jsdom can't compute it).

## Routes

Public: `/`, `/login`, `/verify`, `/verify/[reference]`, `/suspended`.
Onboarding: `/onboarding`.
Student: `/student`, `/student/{services,requests,queue,appointments,notifications,settings}`.
Staff: `/staff`, `/staff/{requests,queue,appointments,notifications,settings}`.
Admin: `/admin`, `/admin/{departments,services,staff,analytics,settings}`.
API: `/api/auth/{challenge,verify,session,logout}`, `/api/onboarding/verification`.
Dev only: `/design`, `/design/portal/{student,staff,admin}`.
Removed: `/connect` (now `/login`), `/department` (merged into `/staff`, ADR-012).

Real data today: identity, sessions, roles, departments, staff list, pending verifications,
institution counts. Services, requests, queues, appointments, notifications, analytics and audit
are clearly marked "Coming soon" / "Not live yet".

## Components

See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) for the catalogue (ui, forms, tables, feedback, brand,
wallet, onboarding, navigation, layout, dashboard, settings) and [WALLET_UX.md](WALLET_UX.md) for
states A–O.

## Dependencies added

Runtime: `clsx` 2.1.1, `tailwind-merge` 3.7.3.
Dev: `@electric-sql/pglite` 0.6.2 (real Postgres for SQL tests), `axe-core` 4.14.1.

## Tests added this prompt

- `handlers.integration.test.ts`: sign-in, replay, concurrent race, forged signer, expiry, origin,
  chain, rate limit, logout, onboarding submit/duplicate/withdraw, email domain, admin bootstrap,
  self-grant constraint, suspension, RLS lockdown (PGlite + real signatures)
- `wallet-state`, `login-view`: state machine and view derivation
- `wallet-flow-panel`: every state renders a titled, axe-clean panel with a way forward
- `wallet-provider`: not installed, wrong chain until switch, account change and disconnect end
  the server session, connected ≠ signed in
- `wallet-guard`: session ended, account switch hides content, wrong network and locked banners
- `portal-gate`, `portal`: redirect, suspension, Access denied, allowed; 14-case access matrix
- `verification-forms`: validation, focus, server field errors, no role fields, axe
- `reference`, `proxy` (updated for `/login`)

## Fixed during testing

- Connection-pending state had no escape: added **Cancel**.
- React-hooks lint: provider effects, sidebar preference (now `useSyncExternalStore`), identicon
  purity, refs read during render in forms.
- Test setup: Testing Library cleanup, and Node's built-in `localStorage` shadowing jsdom's.
- `/design/portal/[kind]` read params outside Suspense → replaced with static routes.

## Remaining work

- Manual run with Adena on onyx-1 and a hosted Supabase project (see above).
- Verification review console (approve/reject/request info), then role grants through the realm
  (Prompts 04–05).
- Dark mode; transaction-explainer and gas components.
- Browser contrast audit and Playwright E2E (Prompt 10).
- `.claude/launch.json` was added for the dev-server preview; keep or ignore it as you prefer.

Nothing has been committed.
