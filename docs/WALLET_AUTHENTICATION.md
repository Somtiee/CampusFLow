# Wallet Authentication

Status (Prompt 05): sign-in, sessions, rotation, wallet/chain binding, CSRF checks, rate limits and
auth audit events are **built and tested** (`src/lib/auth/security.integration.test.ts`, tests 1–10).
Roles now come from the realm ([AUTH_DATA_ARCHITECTURE.md](AUTH_DATA_ARCHITECTURE.md)).

Prompt 02 status: **built and tested** end to end against real Postgres (PGlite running the Supabase
migration) with real secp256k1 signatures: cryptographic core (`src/lib/security/*`), endpoints,
persistence, session lookup and the sign-in UI (`/login`). Not yet verified: a run against a live
Supabase project and a real Adena extension on onyx-1. See [WALLET_UX.md](WALLET_UX.md) for the UI states.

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
     │                                  INSERT session_records(HMAC(pepper,token),…)▶ │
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

## 5. Sessions [built: Prompt 02, hardened in Prompt 05]

- **Token.** A 32-byte random token in an HttpOnly, `SameSite=Lax`, `Path=/` cookie. In production
  it is also `Secure` and uses the `__Host-` prefix. The database (`session_records`) stores only
  `HMAC-SHA256(SESSION_TOKEN_PEPPER, token)`. Nothing is kept in `localStorage`.
- **Lifetime.** A 30-minute idle timeout (sliding, written at most once a minute) and an 8-hour
  absolute timeout. Both are configurable within bounds.
- **Renewal.** `POST /api/auth/session/refresh` rotates the token: the old value stops working at
  once, and the absolute expiry never moves (`cf_rotate_session`).
- **Binding.** A session is bound to its `address` and `chain_id`. If the session's chain is not
  the deployment's chain, it resolves to nothing. If the `X-CampusFlow-Wallet` header names
  another address, the session is revoked with `WALLET_CHANGED`.
- **Revocation.** Revocation takes effect on the next request; there is no principal cache across
  requests. Causes:
  - sign-out of one session;
  - sign-out everywhere (`?scope=all`);
  - wallet or network change;
  - disconnect;
  - a chain suspension, which turns the session SUSPENDED.
- **CSRF.**
  - An exact `Origin` is required.
  - `Sec-Fetch-Site` must be `same-origin` when it is present.
  - JSON endpoints require `Content-Type: application/json`.
- **Rate limits.**
  - Challenges: 10 per address and 30 per IP in 10 minutes.
  - Verifications: 30 per IP in 10 minutes.
  - Submissions: 10 per wallet per hour.
  - Uploads: 30 per wallet per hour.
- **Audit.** `authentication_events` is append-only. It records:
  - challenge issued;
  - sign-in succeeded or failed, with the reason;
  - rate limiting;
  - sign-out and sign-out everywhere;
  - rotation;
  - revocation;
  - wallet, network or disconnect events.

  IPs and user agents are stored only as keyed hashes.
- **Session fixation.** Every successful verify issues a fresh token.

## 6. Wallet changes and disconnects [built]

The client wallet provider (`src/components/wallet/wallet-provider.tsx`) ends the session and
shows why when Adena reports:
- **another account.** Logout reason `WALLET_CHANGED`: "You switched accounts in Adena".
- **a lost connection.** Logout reason `WALLET_DISCONNECTED`.

Every API call also carries `X-CampusFlow-Wallet`, so the server revokes the session even if the
client-side check is skipped.

On **another network** the session is kept. Three things keep this safe:
- `WalletGuard` warns and offers `switchNetwork` back to the deployment's chain;
- every transaction pins `networkInfo` to that chain;
- the server binds the session to its own chain ID, so a session for another chain resolves to
  nothing.

A client may still end the session explicitly with reason `NETWORK_CHANGED`. While Adena is **locked**, the session is kept but nothing can be
signed. Locking is routine (Adena auto-locks), and every on-chain action needs the wallet anyway.

## 7. Failure UX

| Condition | Behaviour |
|---|---|
| Adena not installed | Link to adena.app; no other sign-in option |
| Adena too old (no `SignArbitrary`) | "Please update Adena" |
| Wrong network | Show expected network and offer `switchNetwork({ chainId: "onyx-1" })` |
| User rejects signature | No session; retry button |
| Expired challenge | Request a new one automatically once, then ask the user |
