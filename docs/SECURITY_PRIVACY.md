# Security & Privacy Requirements

Status markers: **[built]** in repo and tested, **[designed]** with the target prompt, **[req]** a
standing requirement for every prompt.

## 1. Threat model (summary)

| Threat | Mitigation |
|---|---|
| Browser claims someone else's address | ADR-036 signature verified server-side over a server-issued, single-use, expiring, domain- and chain-bound message [built] |
| Replay of a captured sign-in proof | Nonce consumed atomically; expiry; exact-message match [policy built; atomic consume Prompt 02] |
| Phishing site relays our challenge | Message names our domain/origin. The server only accepts challenges issued for its configured origin. Users are told to check the domain in the Adena prompt [built/designed] |
| Session theft | HttpOnly + Secure + `__Host-` cookie; HMAC-hashed at rest; idle and absolute expiry; revocation checked on every request [designed, Prompt 02] |
| CSRF | SameSite=Lax; Origin check on mutating route handlers; server-action origin check [designed] |
| Privilege self-escalation | Roles only via realm `GrantRole` signed by an authorised admin; realm rejects self-grant; no off-chain path to create roles [designed, Prompt 04] |
| IDOR (reading others' requests) | DAL scopes every query by principal and permission scope; IDs are UUIDs, never trusted alone [req] |
| Supabase key leakage | No browser client; service-role key server-only (`server-only` import guard); RLS deny-all for anon/authenticated [built/designed] |
| PII exposure on-chain | Only opaque refs, codes, addresses, commitments on-chain [req] |
| Commitment brute force | 32-byte random salt per record [built] |
| Clickjacking | `X-Frame-Options: DENY` [built] |
| Open redirect after sign-in | `safeNextPath` allows only relative protected paths [built] |
| Malicious uploads | MIME sniffing, size limits, private bucket, signed URLs ≤ 60 s, no inline rendering of HTML/SVG [designed, Prompt 06] |
| Abuse of auth endpoints | Rate limits per IP and address; challenge purge [designed, Prompt 02] |

## 2. Wallet & keys [req]

- CampusFlow never asks for, receives, stores or logs private keys, mnemonics or signing secrets.
- Sign-in uses `signArbitrary` (not a transaction). No transaction is ever broadcast on connect or sign-in.
- Every state-changing chain action is explicitly requested by the user, explained in the UI, and
  confirmed in Adena, which shows the fee.

## 3. Gas UX [req]

- Read-only chain queries (`qeval`, `qrender`, tx lookups) run server-side through RPC and never create transactions.
- Before a write, the UI shows: what will be recorded on-chain (in plain words), on which network
  (`onyx-1`), that a testnet GNOT fee applies, and that Adena will show the exact fee to confirm.
- No hard-coded gas prices. No CampusFlow application fees.
- Insufficient balance → link to the testnet faucet (`faucet.gno.land`), no retries that spend gas.

## 4. Privacy [req]

- Personal data (names, student numbers, emails, phones, profiles, documents, transcripts, notes,
  enquiry text) lives only in Supabase and private storage.
- Never on-chain: personal data, documents, document URLs, storage paths, salts, emails, or
  hashes of predictable personal data without a salt.
- On-chain identifiers are wallet addresses, opaque request refs, service and department codes, and commitments.
- Logs and analytics must not contain personal data or tokens. Addresses may appear in audit logs.
- Data minimisation: collect only what each service's `form_schema` needs.
- Retention and deletion: personal data can be erased off-chain. The on-chain commitment then
  becomes unverifiable but reveals nothing, which is the intended GDPR-compatible behaviour.

## 5. Secrets & configuration [built]

- `.env*` files are git-ignored. Only `.env.example` is committed.
- Server secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_TOKEN_PEPPER`. They are never `NEXT_PUBLIC_`.
- `getServerEnv()` validates config with Zod and fails closed when it is missing.
- Modules that touch secrets import `server-only`, which breaks the build if they are imported into client code.

## 6. HTTP hardening

- [built] `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, HSTS (production), `x-powered-by` removed.
- [designed, Prompt 10] Nonce-based Content-Security-Policy via proxy, with an allow-list for the
  Gno RPC and Supabase origins.

## 7. Audit

- Every request status change writes an off-chain `request_events` row (append-only). Outcome
  changes are also written on-chain.
- Every role grant or revocation, verification decision and suspension is audited, on-chain where it is privileged.
- The admin audit explorer (Prompt 09) cross-checks off-chain events against realm events and flags mismatches.

## 8. Testing requirements [req]

- The security core keeps real-key tests: a valid proof passes, and each attack class fails.
- Prompt 02 adds route-handler tests for the challenge/verify/logout flows, including replay races.
- Prompt 04 adds Gno tests for every realm authorisation path (self-grant, last-admin removal, non-admin writes).
