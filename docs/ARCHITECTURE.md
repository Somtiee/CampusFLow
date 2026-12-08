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
                │ service-role key (server only)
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
| `/` | Public | [built] marketing landing |
| `/connect` | Public | [built] wallet detection; sign-in in Prompt 02 |
| `/suspended` | Public | [built] |
| `/onboarding/**` | `CONNECTED`, `PENDING_VERIFICATION` | [built] gated shell; flows Prompt 05 |
| `/student/**` | `VERIFIED_STUDENT` | [built] gated shell; features Prompts 06–09 |
| `/staff/**` | `SERVICE_OFFICER`, `DEPARTMENT_ADMIN` | [built] gated shell |
| `/department/**` | `DEPARTMENT_ADMIN` | [built] gated shell |
| `/admin/**` | `INSTITUTION_ADMIN` | [built] gated shell |
| `POST /api/auth/challenge` | Public, rate-limited | [designed, Prompt 02] |
| `POST /api/auth/verify` | Public, rate-limited | [designed, Prompt 02] |
| `GET /api/auth/session` | Session | [designed, Prompt 02] |
| `POST /api/auth/logout` | Session | [designed, Prompt 02] |

Planned sub-routes:

```
/student            dashboard
/student/services   catalogue          /student/services/[serviceId]/request
/student/requests   list               /student/requests/[requestId]
/student/queue      tickets            /student/appointments
/student/notifications                 /student/profile
/staff              work queue         /staff/requests/[requestId]
/staff/queues       counter operation  /staff/appointments
/department         workload           /department/officers   /department/performance
/admin              operations         /admin/staff   /admin/departments   /admin/services
/admin/verifications                   /admin/analytics   /admin/audit   /admin/settings
/onboarding         status             /onboarding/student   /onboarding/staff
```

### Three layers of route protection

1. **`src/proxy.ts`** [built]: a request to a portal without a session cookie gets a 307 to
   `/connect?next=…` before rendering. This check is optimistic: a cookie's presence proves nothing.
2. **`PortalGate`** [built]: a server component inside each portal layout. It resolves the
   session through the DAL, then redirects unauthenticated users to `/connect` and wrong-portal
   users to their home portal. Children render only after this check. Verified against the
   production server: a forged cookie gets a 307 and no protected markup.
3. **`requirePermission()`** [built]: route handlers and server actions call it on every
   request. A page gate never stands in for an API check.

With Cache Components enabled, session reads happen inside `<Suspense>` (framework requirement). The
portal frame is prerendered; the gated content is request-time.

## 6. Source layout

```
src/
  app/                 routes (App Router)
  components/          shared UI (auth/, brand/, layout/, motion/)
  features/<domain>/   feature modules: components, server actions, queries per domain
    identity/ student/ staff/ admin/ services/ requests/ queue/
    appointments/ notifications/ analytics/
  hooks/               client hooks
  lib/
    auth/              access model, session DAL, constants
    config/            public network config, validated server env
    security/          auth message, wallet-proof verification, session tokens, commitments
    supabase/          server-only client
    wallet/            address validation, Adena detection
    gno/               RPC query client, tx builders (Prompt 04)
  types/               cross-cutting types
  test/                test helpers (real secp256k1 test signer)
  proxy.ts
chain/campusflow/      Gno realm (Prompt 04)
docs/                  this documentation
```

Module rules:
- `lib/**` has no React. `features/**` may import `lib/**`, never another feature's internals.
- Anything importing secrets or the service-role client starts with `import "server-only"`.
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
