# Architecture Decision Records

## ADR-001: Wallet-first identity; no conventional auth
**Decision:** The Gno wallet address is the only account identifier. No email/password,
username/password, magic links or demo login. Email may be collected only as verification
evidence, never as a credential.
**Consequence:** Adena is a hard requirement for portal users. Account recovery means wallet
rotation approved by an admin (Prompt 05).

## ADR-002: Sign-in via Adena `signArbitrary` (ADR-036)
**Context:** We need proof of key control without broadcasting a transaction. The installed
`@adena-wallet/sdk@0.1.3` exposes `signArbitrary({ signer, data })` and a server-side
`verifyArbitrarySignature`. The signed document uses message type `sign/MsgSignData`, which tm2
cannot decode as a transaction, so it can never be broadcast.
**Decision:** Use it with a server-issued, domain- and chain-bound, single-use, expiring message.
Verify on the server with the SDK verifier plus our policy checks.
**Rejected:** `Sign`/`SignTx` over a dummy `MsgCall`. It signs a real, broadcastable transaction,
which confuses users and risks misuse. An invented `signMessage` was also rejected.
**Consequence:** Adena versions without `SignArbitrary` are told to update.

## ADR-003: Opaque server sessions, not JWTs
**Decision:** A random token in an HttpOnly `__Host-` cookie, stored as an HMAC-SHA256 hash, with
idle and absolute expiry. Every request looks up the session.
**Why:** Immediate revocation on suspension or role change, no client-readable claims, and no key-rotation complexity.
**Cost:** One DB lookup per authenticated request. It is acceptable and cacheable within a single request.

## ADR-004: Transaction-based login as documented fallback only
If a required wallet lacked a sign-only primitive, the fallback would be a realm `Login(nonce)`
call. The server would verify the tx on chain (signer, nonce, freshness) before issuing a session.
**Not implemented**, because ADR-002 is supported.

## ADR-005: Realm is the source of truth for roles; app derives access state
**Decision:** Institutional roles and the verified-student flag live in the realm. Supabase keeps a
cache. Access state (`deriveAccessState`) combines on-chain role with off-chain suspension and
onboarding status.
**Why:** Privileged roles must be tamper-evident and impossible to self-assign. Suspension must be
instant and free.

## ADR-006: Service-role-only Supabase access, RLS deny-all
**Decision:** No browser Supabase client. Server DAL uses the service-role key after authorising
the principal. RLS is enabled with no anon/authenticated policies.
**Deferred:** Minting Supabase JWTs per wallet session so that RLS row policies can serve as defence
in depth. Revisit in Prompt 10.

## ADR-007: Opaque on-chain request references
**Decision:** On-chain request keys are random opaque refs, and personal data is committed with a
salted hash. The requester's address is currently stored with each on-chain request so students can
prove history. Revisit whether to commit the address instead, for unlinkability (Prompt 06).

## ADR-008: Who pays gas
**Decision:** The actor whose decision is recorded signs and pays: reviewers for verifications,
admins for role grants, officers for outcomes, and students for request submission if that service
anchors at submission. Prompt 06 may move student-side anchoring to the outcome only, to reduce student friction.
**No relayer or hot wallet** in v1. A server key acting for users would weaken accountability.

## ADR-009: Next.js 16 conventions
`proxy.ts` (formerly middleware) only does optimistic redirects. Authorisation happens in the DAL.
Cache Components are on, so session-reading UI sits behind `<Suspense>`. `use cache: private` is
**not** used for the principal, so revocation stays immediate.

## ADR-010: Dependency pins
- `@gnolang/gno-js-client@3.1.0` and `@gnolang/tm2-js-client@3.3.0` are pinned to the versions
  `@adena-wallet/sdk@0.1.3` depends on, to keep a single copy of the `Tx` types. Newer majors exist
  (4.x). Prompt 04 re-evaluates them against onyx-1.
- Vitest 4.1 instead of 5.x, because npm 11.4's resolver crashes (`edgesOut` bug) on vitest 5's optional peer set.
- `@cosmjs/encoding@0.39`'s `fromBech32` needs an explicit length limit (90). Its default throws.
