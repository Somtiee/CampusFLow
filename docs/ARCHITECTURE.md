# Architecture

Status legend: **[built]** exists in the repo and is tested. **[designed]** is specified here and
implemented in the prompt noted.

## 1. System overview

```
┌──────────────────────────── Browser ────────────────────────────┐
│ Next.js client components                                        │
│   • Adena extension (window.adena / @adena-wallet/sdk)           │
│       connect · getAccount · getNetwork · onChangeAccount/Network │
│       signArbitrary (sign-in)  · DoContract/sign+broadcast (txs)  │
│   • Never talks to Supabase. Never holds secrets.                 │
└───────────────┬───────────────────────────────┬──────────────────┘
                │ HTTPS (HttpOnly session cookie)│ wallet-signed txs
                ▼                               ▼
┌──────────── Next.js server (App Router) ────────┐   ┌──── Gno.land (onyx-1) ────┐
│ proxy.ts        optimistic cookie check          │   │ r/<ns>/campusflow realm    │
│ PortalGate      authoritative page gate          │   │  • identity & role registry│
│ Route handlers  /api/auth/*, /api/** (DAL)       │──▶│  • verification flags      │
│ Server actions  re-authorise every call          │   │  • request commitments     │
│ Data Access Layer (lib/auth, lib/supabase)       │   │  • status transitions      │
│ Read-only Gno queries (vm/qeval via RPC)         │   │  • append-only audit log   │
└───────────────┬─────────────────────────────────┘   └────────────────────────────┘
                │ secret key (server only)      
                ▼
┌──────────── Supabase ───────────────────────────┐
│ Postgres (RLS on, deny-all for anon/auth roles) │
│ Private storage bucket (signed URLs, short TTL) │
└─────────────────────────────────────────────────┘
```

## 2. Responsibilities

| Concern | Where | Why |
|---|---|---|
| Wallet connection, account/network events | Browser (Adena) | Only the wallet holds keys |
| Sign-in proof | Browser signs (ADR-036), server verifies | Server must not trust a browser-supplied address |
| Sessions | Server (opaque cookie + DB row) | Instant revocation, no client-readable claims |
| Authorisation | Server DAL **and** realm, independently | UI checks are cosmetic |
| Institutional facts (roles, verified-student flag) | Gno realm | Public, tamper-evident, non-self-assignable |
| Personal data, documents, notes | Supabase (private) | Never public |
| Integrity of private records | Salted commitment on-chain | Prove a record existed unaltered without revealing it |
| Notifications, queues, appointments | Supabase | High-frequency, private, no on-chain value |

See [IDENTITY_MODEL.md](IDENTITY_MODEL.md), [WALLET_AUTHENTICATION.md](WALLET_AUTHENTICATION.md),
[DATA_MODEL.md](DATA_MODEL.md) and [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).

## 3. Blockchain / off-chain boundary

**On-chain (realm), public by nature:**
- Wallet registration (address → registered-at block height)
- Role assignments (address → role, department scope, granted-by, granted-at)
- Student verification status (address → verified/revoked, by whom, when). No personal attributes.
- Request registration: opaque request ID, service type code, department code, commitment hash, current status
- Status transitions with actor address and timestamp
- Append-only audit events
- Verification of integrity: anyone holding the record and salt can recompute the commitment

**Off-chain (Supabase), private:**
- Names, student numbers, institutional emails, phone numbers, profile data
- Supporting documents and transcript files (private bucket)
- Administrative notes, enquiry text, notifications
- Commitment salts (never leave the server)
- Sessions, sign-in challenges, queue tickets, appointments

**Rule:** if a value would let a stranger learn something about a person (beyond "wallet X holds
role Y at institution Z", which is inherent to on-chain RBAC), it does not go on-chain.

## 4. Chain interaction patterns [designed, Prompt 04]

- **Reads:** server-side `vm/qeval` / `vm/qrender` RPC queries through `@gnolang/gno-js-client`
  (`GnoJSONRPCProvider`). No wallet, no gas, no transaction. Results cached briefly in the DAL.
- **Writes:** built as `MsgCall` messages, shown to the user with an explanation of why a
  transaction is needed, then signed and broadcast by Adena, which displays the actual network fee.
  CampusFlow never hard-codes gas prices; `gasWanted`/`gasFee` come from simulation or wallet
  estimation (Prompt 04 picks the mechanism after testing on onyx-1).
- **Reconciliation:** after broadcast, the server confirms the transaction via RPC (tx hash → result
  and events) before updating off-chain state. Unconfirmed writes stay `PENDING_CHAIN`.
- **Who signs privileged writes:** the acting admin or officer, from their own wallet. The realm
  checks the caller's role. There is no CampusFlow "hot wallet" that can act on anyone's behalf.

## 5. Application route architecture

| Route | Access | Status |
|---|---|---|
| `/` | Public | [built] landing page |
| `/login` | Public | [built] onboarding steps 1–3: detect, connect, sign (states A–L) |
| `/verify`, `/verify/[reference]` | Public | [built] lookup form; result says plainly that the realm isn't deployed, so nothing is checked yet |
| `/suspended` | Public | [built] static explanation |
| `/onboarding` | `CONNECTED`, `PENDING_VERIFICATION` | [built] steps 4–6: pathway, verification form, pending/granted |
| `/student/**` | `VERIFIED_STUDENT` | [built] dashboard + settings with real data; services, requests, queue, appointments, notifications are honest "coming soon" pages |
| `/staff/**` | `SERVICE_OFFICER`, `DEPARTMENT_ADMIN` | [built] dashboard (department admins also see pending student verifications) + settings; work pages "coming soon" |
| `/admin/**` | `INSTITUTION_ADMIN` | [built] overview, departments, staff & roles, settings with real data; services and analytics "coming soon" |
| `/design`, `/design/portal/*` | Development only (404 in production) | [built] component and state gallery with labelled sample data, no session |
| `POST /api/auth/challenge` | Public, rate-limited | [built] |
| `POST /api/auth/verify` | Public | [built] |
| `GET /api/auth/session` | Public (reports own session only) | [built] |
| `POST /api/auth/logout` | Session (`?scope=all` revokes every session) | [built] |
| `POST`/`DELETE /api/onboarding/verification` | Session, `onboarding:submit` | [built] |

Department administrators use the staff portal; there is no separate `/department` portal (ADR-012).

### Three layers of route protection

1. **`src/proxy.ts`** [built]: a request to a portal without a session cookie gets a 307 to
   `/login?next=…` before rendering. This check is optimistic: a cookie's presence proves nothing.
2. **`PortalGate`** [built]: a server component inside each portal layout. It resolves the
   session through the DAL (`getPortalAccess`): no session → `/login?next=/<portal>`; suspended →
   `/suspended`; wrong role → **Access denied** (state O) with a link to the right portal. Children
   render only after this check. Verified against the production server: a forged cookie gets a
   redirect and no protected markup.
3. **`requirePermission()` / `portalPrincipal()`** [built]: route handlers, server actions and
   every data-loading page re-check on each request. Layouts and pages render in parallel, so a page
   never relies on its layout's gate. Dashboard loaders check their permission again.

With Cache Components enabled, session reads happen inside `<Suspense>` (framework requirement). The
portal frame (navigation only) is prerendered; the gated content is request-time.

On the client, `WalletGuard` keeps a rendered page consistent with the wallet (session ended,
account switched, locked, wrong network). It is UX only and grants nothing.

## 6. Source layout

```
src/
  app/                 routes (App Router)
  components/          shared UI: ui/ forms/ tables/ feedback/ brand/ wallet/ onboarding/
                       navigation/ layout/ dashboard/ settings/ auth/ design/ (dev gallery)
  features/<domain>/   feature modules: components, server actions, queries per domain
    identity/ student/ staff/ admin/ services/ requests/ queue/
    appointments/ notifications/ analytics/
  lib/
    auth/              access model, session DAL, constants
    config/            public network config, validated server env
    security/          auth message, wallet-proof verification, session tokens, commitments
    supabase/          server-only client
    wallet/            address validation, Adena detection + adapter, wallet state machine, login views
    identity/          identity store (typed Supabase RPC calls), server binding
    onboarding/        verification form schemas (shared client/server)
    dashboard/         server-only dashboard loaders
    gno/               RPC query client, tx builders (Prompt 04)
  types/               cross-cutting types
  test/                test helpers (real secp256k1 test signer)
  proxy.ts
chain/campusflow/      Gno realm (built in Prompt 03, not deployed; see chain/campusflow/README.md)
docs/                  this documentation
```

Module rules:
- `lib/**` has no React. `features/**` may import `lib/**`, never another feature's internals.
- Anything importing secrets or the secret-key Supabase client starts with `import "server-only"`.
- Prompt 05: roles are read from the realm through `src/lib/gno/realm-reader.ts` (`vm/qeval`).
  Every API decision goes through `authorize()` (`src/lib/auth/authorize.ts`). See
  [AUTH_DATA_ARCHITECTURE.md](AUTH_DATA_ARCHITECTURE.md).
- Client components never import from `lib/supabase` or `lib/config/server-env`.

## 7. Technology

| Layer | Choice | Version |
|---|---|---|
| Framework | Next.js App Router, React Compiler, Cache Components, Turbopack | 16.5.1 / React 19.3 |
| Language | TypeScript, `strict` | 5.9 |
| Styling | Tailwind CSS v4 (CSS-first tokens), Framer Motion, Lucide | 4.3 / 15 / 1.89 |
| Wallet | `@adena-wallet/sdk` | 0.1.3 |
| Gno clients | `@gnolang/gno-js-client`, `@gnolang/tm2-js-client` (pinned to the SDK's versions) | 3.1.0 / 3.3.0 |
| Data | Supabase Postgres + Storage via `@supabase/supabase-js` (server only) | 2.120 |
| Validation | Zod | 4.6 |
| Tests | Vitest, Testing Library, jsdom | 4.1 |
