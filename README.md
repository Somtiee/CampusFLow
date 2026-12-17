# CampusFlow

> University services, without the queues.

CampusFlow is a wallet-first university service management dApp on **Gno.land**. Students, service
officers and administrators use a verified Gno wallet (Adena) as their identity. Requests,
decisions and role changes are anchored on-chain as privacy-preserving commitments, and personal
data stays in a private Supabase backend.

**Status: private document management and local integration baseline (Prompt 06 follow-up).**

What works:
- **Sign-in.** ADR-036 challenge signing, verified on the server.
- **Sessions.** HTTP-only, rotating, and bound to one wallet and one chain.
- **Roles from the realm.** Roles are read from the CampusFlow realm (`vm/qeval`) and never stored
  as editable rows.
- **Applications.** Student and staff applications use a commitment-based, chain-confirmed
  approval workflow.
- **Documents.** Private uploads through the server (PDF/JPEG/PNG, magic-byte checked, size
  limited, SHA-256 hashed), service-specific document requirements driven by the admin-configured
  catalogue, protected viewer (short-lived signed URLs, preview + download + metadata + status),
  staff review statuses (accepted / needs replacement / rejected / missing evidence, private
  notes), and removal rules (drafts/amendment only). Documents sit in private buckets behind
  60-second signed URLs.
- **Permissions and tests.** One central permission layer, and integration/security test suites.
  Verified in this session: TypeScript `--noEmit` clean, ESLint clean, **328 tests in 34 files
  passing** (PGlite with every migration applied, real secp256k1 signatures, `FakeRealm` and an
  in-memory storage double). On Windows run tests from PowerShell: Git Bash can pass a lowercase
  drive letter (`d:/…`), which makes Vitest load its runner twice and fail with `Vitest failed to
  find the current suite`.

What is not done yet / not verified here:
- **No Onyx deployment.** The realm (`chain/campusflow`) passes its tests locally and on gnodev but
  is **not deployed to Onyx**. Until `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH` points at a running realm
  (Onyx, or a local `gnodev`), nobody holds a student or staff role.
- **Live runtime verification not completed in this session.** Tests use PGlite with the real SQL
  migrations, real secp256k1 signatures, a test-only realm double and an in-memory storage double.
  A live Supabase Storage stack, a live local `gnodev` node and the real Adena extension were not
  started here; see [docs/DOCUMENT_MANAGEMENT.md](docs/DOCUMENT_MANAGEMENT.md),
  [docs/SUPABASE_STORAGE_SETUP.md](docs/SUPABASE_STORAGE_SETUP.md),
  [docs/LOCAL_GNO_RUNTIME.md](docs/LOCAL_GNO_RUNTIME.md),
  [docs/REAL_ADENA_TESTING.md](docs/REAL_ADENA_TESTING.md) and
  [docs/LOCAL_END_TO_END_TEST.md](docs/LOCAL_END_TO_END_TEST.md) for the exact status and steps.
- **Portals still placeholders.** Queue, appointments and notifications remain simplified
  (see [docs/BUILD_ROADMAP.md](docs/BUILD_ROADMAP.md)).

To run the full flow you need a Supabase project with the migrations applied
([docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)) and the variables in `.env.example` set.
Without them, `/login` reports that the identity service isn't configured.
`/design` (development only) shows every component and wallet state with sample data.

## Requirements

- Node.js ≥ 22 (developed on 25.3), npm 11
- [Adena](https://adena.app/) browser extension, recent enough to support `SignArbitrary`
- Supabase project or local stack + CLI (docs/SUPABASE_SETUP.md); Gno toolchain for the realm (docs/GNO_TESTING.md)

## Getting started

```bash
cp .env.example .env.local   # fill in values as later prompts require them
npm install
npm run dev                  # http://localhost:3000
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Next.js dev server (Turbopack) |
| `npm run build` / `npm start` | Production build / serve |
| `npm run typecheck` | `next typegen` + `tsc --noEmit` |
| `npm run lint` | ESLint (Next core-web-vitals + TypeScript) |
| `npm test` / `npm run test:watch` | Vitest |
| `npm run check` | typecheck + lint + tests |
| `npm run check:bundle` | After `npm run build`: fail if any client bundle contains a server secret name or value |
| `npm run bootstrap:admin` | Retired: explains that the first admin is the realm's bootstrap admin (ADR-015/017) |

## Network

Gno.land Onyx testnet: chain ID `onyx-1`, RPC `https://rpc.onyx.testnets.gno.land:443`.

## Documentation

| Doc | Contents |
|---|---|
| [PRODUCT_BRIEF](docs/PRODUCT_BRIEF.md) | Vision, users, modules, non-negotiables |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | System design, chain/off-chain boundary, routes, source layout |
| [IDENTITY_MODEL](docs/IDENTITY_MODEL.md) | Wallet identity, access states, onboarding, admin bootstrap |
| [WALLET_AUTHENTICATION](docs/WALLET_AUTHENTICATION.md) | ADR-036 sign-in protocol, sessions, wallet changes |
| [AUTH_DATA_ARCHITECTURE](docs/AUTH_DATA_ARCHITECTURE.md) | Prompt 05 design: Supabase evaluation, realm-backed roles, review workflow, storage |
| [SUPABASE_SETUP](docs/SUPABASE_SETUP.md) | Local and hosted Supabase setup, migrations, buckets, what protects the data |
| [DOCUMENT_MANAGEMENT](docs/DOCUMENT_MANAGEMENT.md) | Private upload pipeline, service requirement rules, viewer, staff review, removal |
| [SUPABASE_STORAGE_SETUP](docs/SUPABASE_STORAGE_SETUP.md) | Private buckets, limits, MIME restrictions, signed URL expiry, validation status |
| [LOCAL_GNO_RUNTIME](docs/LOCAL_GNO_RUNTIME.md) | Local `gnodev` node, realm package, RPC config, gnokey transactions, current status |
| [REAL_ADENA_TESTING](docs/REAL_ADENA_TESTING.md) | Adena SDK adapter, the 8 checks, local-network limitation, manual checklist |
| [LOCAL_END_TO_END_TEST](docs/LOCAL_END_TO_END_TEST.md) | The 15-step local flow with completed/incomplete status |
| [PROMPT_05_COMPLETION](docs/PROMPT_05_COMPLETION.md) | What Prompt 05 built and tested, and student-portal integration instructions |
| [DATA_MODEL](docs/DATA_MODEL.md) | Supabase schema, on-chain data, commitments |
| [SECURITY_PRIVACY](docs/SECURITY_PRIVACY.md) | Threat model and standing requirements |
| [ROLE_PERMISSIONS](docs/ROLE_PERMISSIONS.md) | Permission matrix, grant rules, transitions |
| [USER_FLOWS](docs/USER_FLOWS.md) | End-to-end flows with signature/transaction points |
| [DESIGN_SYSTEM](docs/DESIGN_SYSTEM.md) | Tokens, typography, components, responsive rules |
| [WALLET_UX](docs/WALLET_UX.md) | Wallet and identity states A–O, onboarding steps, guards |
| [GNO_IDENTITY_REGISTRY](docs/GNO_IDENTITY_REGISTRY.md) | Realm accounts, roles, caller identity, bootstrap admin |
| [GNO_REQUEST_ENGINE](docs/GNO_REQUEST_ENGINE.md) | Realm requests, state machine, commitments, audit log |
| [GNO_FUNCTION_REFERENCE](docs/GNO_FUNCTION_REFERENCE.md) | Every realm function: role, args, errors, gas, frontend call |
| [GNO_SECURITY_REVIEW](docs/GNO_SECURITY_REVIEW.md) | Realm threat model and security-guide checklist |
| [GNO_TESTING](docs/GNO_TESTING.md) | Gno toolchain, test results, gnodev, Onyx preparation |
| [BUILD_ROADMAP](docs/BUILD_ROADMAP.md) | The ten-prompt plan |
| [DECISIONS](docs/DECISIONS.md) | Architecture decision records |
