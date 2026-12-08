# CampusFlow

> University services, without the queues.

CampusFlow is a wallet-first university service management dApp on **Gno.land**. Students, service
officers and administrators use a verified Gno wallet (Adena) as their identity. Requests,
decisions and role changes are anchored on-chain as privacy-preserving commitments, and personal
data stays in a private Supabase backend.

**Status: Prompt 01 (foundation).** The scaffold, the security core and the architecture docs are
in place. Wallet sign-in, the Gno realm and product features follow in Prompts 02–10 (see
[docs/BUILD_ROADMAP.md](docs/BUILD_ROADMAP.md)). Every portal currently redirects to `/connect`,
because no session can be created yet. This is intended.

## Requirements

- Node.js ≥ 22 (developed on 25.3), npm 11
- [Adena](https://adena.app/) browser extension, recent enough to support `SignArbitrary`
- Later prompts: Supabase project + CLI (Prompt 02), Gno toolchain (Prompt 04)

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

## Network

Gno.land Onyx testnet: chain ID `onyx-1`, RPC `https://rpc.onyx.testnets.gno.land:443`.

## Documentation

| Doc | Contents |
|---|---|
| [PRODUCT_BRIEF](docs/PRODUCT_BRIEF.md) | Vision, users, modules, non-negotiables |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | System design, chain/off-chain boundary, routes, source layout |
| [IDENTITY_MODEL](docs/IDENTITY_MODEL.md) | Wallet identity, access states, onboarding, admin bootstrap |
| [WALLET_AUTHENTICATION](docs/WALLET_AUTHENTICATION.md) | ADR-036 sign-in protocol, sessions, wallet changes |
| [DATA_MODEL](docs/DATA_MODEL.md) | Supabase schema, on-chain data, commitments |
| [SECURITY_PRIVACY](docs/SECURITY_PRIVACY.md) | Threat model and standing requirements |
| [ROLE_PERMISSIONS](docs/ROLE_PERMISSIONS.md) | Permission matrix, grant rules, transitions |
| [USER_FLOWS](docs/USER_FLOWS.md) | End-to-end flows with signature/transaction points |
| [BUILD_ROADMAP](docs/BUILD_ROADMAP.md) | The ten-prompt plan |
| [DECISIONS](docs/DECISIONS.md) | Architecture decision records |
