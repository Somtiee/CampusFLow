# Wallet Authentication

Status: the cryptographic core is **built and tested** (`src/lib/security/*`). Endpoints,
persistence, session lookup and the sign-in UI ship in **Prompt 02**. Until then no session can be
valid, and every portal redirects to `/connect`.

## 1. Connection is not authentication

| | Connection | Authentication |
|---|---|---|
| What happens | Adena approves the site (`AddEstablish` / `connectWallet`) and shares the address | The wallet signs a server-issued challenge |
| What the server learns | A string the browser claims is an address | Cryptographic proof that the key holder approved *this* challenge |
| Grants access? | **Never** | Yes: a session bound to that address and chain |

A browser can claim any address it likes, so the server never issues a session on an address alone.

## 2. Mechanism: Adena `signArbitrary` (ADR-036)

### Research findings (from the installed `@adena-wallet/sdk@0.1.3` typings and source, plus docs.adena.app)

- The SDK exposes `signArbitrary({ signer, data })` (provider method; extension method
  `window.adena.SignArbitrary`). The wallet shows `data` (UTF-8 text) to the user and signs it.
- The signed object is the **ADR-036 document**: a single message of type `sign/MsgSignData` with
  `{ signer, data: base64(utf8(data)) }`, `chain_id` = the wallet's current network,
  `account_number = "0"`, `sequence = "0"`, an empty fee, `gas = "0"` and an empty memo
  (`makeArbitrarySignDoc`).
- **It cannot be broadcast.** The SDK documents that tm2 registers nothing under the `sign` prefix,
  so a node cannot decode a transaction carrying this message. Signing costs no gas and moves no funds.
- The SDK ships a **server-usable verifier**, `verifyArbitrarySignature(proof, { signer, chainId, data })`.
  Per its source, it:
  - requires the canonical ADR-036 document (any extra field, fee, sequence or message fails);
  - derives the bech32 address from the secp256k1 public key and requires it to equal `signer`;
  - requires a 64-byte low-S signature, verified over SHA-256 of the canonical sorted-JSON sign bytes;
  - pins `signer`, `chainId` and the exact `data` when given;
  - never throws (malformed input → `false`).
- `SignArbitrary` is **optional** on the extension type: older Adena versions don't have it.
  CampusFlow detects this and asks the user to update Adena. It does not fall back to anything weaker.
- `data` is capped at 4096 UTF-8 bytes (`MAX_ARBITRARY_MESSAGE_BYTES`).
- We did **not** use `Sign`/`SignTx`, which sign real transactions (`/vm.m_call` …), and we did
  not invent a `signMessage` API.

Fallback: a transaction-based proof (a 1-ugnot self-send or a realm `Login(nonce)` call, verified on
chain) is documented in [DECISIONS.md](DECISIONS.md) ADR-004 but **not implemented**, because a
supported sign-only mechanism exists. We would only build it if a target wallet lacks `SignArbitrary`.

## 3. Protocol

```
Browser (Adena)                         CampusFlow server                         Supabase
     │ 1. connectWallet(), getAccount(), getNetwork()                                │
     │    (network must be onyx-1; else prompt switchNetwork)                        │
     │ 2. POST /api/auth/challenge {address}                                         │
     │ ───────────────────────────────▶ validate bech32 g1 address                  │
     │                                  rate-limit per IP + address                  │
     │                                  nonce = 32 random bytes (base64url)          │
     │                                  message = buildAuthMessage(domain, origin,   │
     │                                     address, chainId, nonce, iat, exp)        │
     │                                  INSERT auth_challenges ───────────────────▶ │
     │ ◀─────────────────────────────── {message, nonce}                            │
     │ 3. adena.signArbitrary({signer: address, data: message})                      │
     │    user reads & approves; no tx, no fee                                       │
     │ 4. POST /api/auth/verify {nonce, proof}                                       │
     │ ───────────────────────────────▶ load challenge by nonce ◀─────────────────── │
     │                                  verifyWalletProof(): unused, unexpired,      │
     │                                    domain == ours, chain == onyx-1,           │
     │                                    ADR-036 sig valid over EXACT stored msg    │
     │                                    by the challenge's address                 │
     │                                  UPDATE … SET consumed_at=now()               │
     │                                    WHERE nonce=? AND consumed_at IS NULL      │
     │                                    (0 rows ⇒ replay ⇒ reject) ─────────────▶ │
     │                                  upsert wallet_accounts(address)              │
     │                                  token = 32 random bytes                      │
     │                                  INSERT sessions(HMAC(pepper, token), …) ───▶ │
     │ ◀─────────────────────────────── Set-Cookie: __Host-campusflow_session=token │
     │                                  {accessState, homePortal}                    │
```

### The sign-in message ([built] `buildAuthMessage`)

```
campusflow.example wants you to sign in to CampusFlow with your Gno account:
g1…

Sign in to CampusFlow. This proves you control this wallet. It is not a transaction: it costs no fees and moves no funds.

URI: https://campusflow.example
Version: 1
Chain ID: onyx-1
Nonce: 3q2-7wEAAAA…   (256-bit, base64url)
Issued At: 2026-12-08T12:00:00.000Z
Expiration Time: 2026-12-08T12:05:00.000Z
```

## 4. Security properties

| Requirement | How it is met | Where |
|---|---|---|
| Unique, unpredictable nonce | 32 bytes from `crypto.getRandomValues`, base64url | `generateNonce` [built] |
| Domain binding | Message names domain + origin; stored challenge's domain must equal the server's configured origin; the signature covers the exact text | `buildAuthMessage`, `verifyWalletProof` [built] |
| Chain ID binding | Twice: in the message text, and in the ADR-036 `chain_id` that Adena sets from its active network; verified against `onyx-1` | [built] |
| Expiration | `Expiration Time` in message; server rejects at or after `expiresAt` (default TTL 300 s, max 900 s) | [built] |
| Replay protection | Single-use nonce consumed by a conditional UPDATE; a consumed challenge is rejected | policy [built], atomic update Prompt 02 |
| Server-side signature verification | Official `verifyArbitrarySignature` (secp256k1, low-S, canonical doc) | [built], tested with real keys |
| Address verification | Public key must derive the signer address; signer must equal the challenge's address | [built] |
| No private keys in CampusFlow | Keys never leave Adena; server sees only the public key and signature | by design |

Test coverage (`src/lib/security/wallet-proof.test.ts`, real secp256k1 keys): a valid proof
passes; a different nonce, chain, wallet, a forged signer field, a tampered signature, expiry,
replay, domain or chain mismatch, and malformed proofs all fail.

## 5. Sessions [designed, Prompt 02]

- **Token:** 32 random bytes in an HttpOnly, `Secure`, `SameSite=Lax`, `Path=/` cookie, with the
  `__Host-` prefix in production. The DB stores `HMAC-SHA256(SESSION_TOKEN_PEPPER, token)` only
  (`hashSessionToken` [built]).
- **Lifetime:** idle timeout 30 min (sliding), absolute timeout 8 h. Both are configurable within bounds.
- **Binding:** session row stores `address`, `chain_id`, `created_at`, `last_seen_at`,
  `expires_at`, `absolute_expires_at`, `revoked_at`, `user_agent_hash`.
- **Revocation:** logout, suspension, role change and admin action set `revoked_at`. The DAL checks
  every request, so revocation is immediate. We do not use `use cache: private` for the principal,
  because it would let a revoked session keep stale UI for up to the cache lifetime.
- **CSRF:** `SameSite=Lax` plus an `Origin` header check on every state-changing route handler.
  Server actions get Next's built-in origin check.
- **Session fixation:** a fresh token is issued on every successful verify, and any existing cookie is replaced.

## 6. Wallet changes and disconnects [designed, Prompt 02]

The client wallet provider subscribes to:
- `onChangeAccount`: if the new address differs from the session's address, call
  `POST /api/auth/logout` immediately, clear client state and route to `/connect`, where the user signs in as the new account.
- `onChangeNetwork`: if the chain is not `onyx-1`, block wallet actions and prompt `switchNetwork`.
  The session is kept, but no transaction can be prepared. On a later account check, a session
  whose chain differs from the configured chain is revoked.
- `onConnectionChange('disconnect')` / site disconnect: log out.
- On every app load and tab focus: compare `getAccount().address` with `GET /api/auth/session`.
  On mismatch, log out.

The server cannot observe the extension, so these client signals are a usability layer. The
security layer is that every on-chain write is signed by the wallet itself, and the realm checks
the signer. A stale session can't make the realm act as a different wallet.

## 7. Failure UX

| Condition | Behaviour |
|---|---|
| Adena not installed | Link to adena.app; no other sign-in option |
| Adena too old (no `SignArbitrary`) | "Please update Adena" |
| Wrong network | Show expected network and offer `switchNetwork({ chainId: "onyx-1" })` |
| User rejects signature | No session; retry button |
| Expired challenge | Request a new one automatically once, then ask the user |
