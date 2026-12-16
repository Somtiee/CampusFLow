# Gno realm security review

Scope: `chain/campusflow` (realm `gno.land/r/dev/campusflow`, interface `0.1.0`).
Reviewed against the Gno documentation shipped with the toolchain used for this work
(`gnolang/gno` branch `chain/mainnet` at `a3eb40f`): `docs/resources/gno-security-guide.md`
("Gno Security Guide for Realm Authors") and `docs/resources/gno-security.md` (threat-class
taxonomy). Those documents were read before the realm was written.

Status: self-review by the author plus automated tests and mutation checks. **No independent
audit has been done**; one is required before the realm holds real institutional data.

## 1. Assets and threats

| Asset | Threat | Main control |
|---|---|---|
| Roles (who may decide requests) | Self-grant, escalation through arguments, impersonation | §2 caller identity, §3 role checks |
| Request status | Unauthorised or out-of-order transitions; reopening completed records | Single transition table; handler scope; terminal states |
| Audit log | Rewriting or dropping history | Append-only writer, hash chain, per-subject history |
| Privacy | Personal data published on a public chain | Only codes, statuses, addresses and commitments are storable |
| Administration | Lock-out (no admins left); hostile first caller | Last-admin invariant; bootstrap admin from deployment config |

## 2. Caller identity (taxonomy class 2: designation forgery)

- Every mutation is a crossing function `F(cur realm, …)`; `callerOf(cur)` checks
  `cur.IsCurrent()` and takes `cur.Previous().Address()` (guide §5.6).
- No function takes the caller's identity as a parameter. Address parameters only name the target
  of an administrative action, and the caller's authority over that target is checked separately.
  A student cannot submit for someone else: `SubmitRequest` has no owner parameter (T13).
- `cur.Previous().IsUser()` is required, so a call relayed through any realm is refused
  (`ERR_USER_ONLY`). This blocks a hostile realm from acting as itself *and* from acting as the
  user who called it (T30, filetests z1 and z2).
- `chain/runtime/unsafe` is not imported; `unsafe.OriginCaller()` and `unsafe.PreviousRealm()`
  are not used (guide §5.8). OriginCaller is the signer even when an intermediate realm is the
  immediate caller; trusting it would let any realm the user interacts with act as the user here.
  With the IsUser rule the immediate caller and the signer are the same account in every accepted
  call, so the signer never needs to be read separately.
- No `realm` value is stored anywhere (guide §5.7).

**`IsUser()` vs `IsUserCall()`.** `IsUser()` accepts a direct `MsgCall` and the user's own
`MsgRun` script. The guide's §5.5 requires `IsUserCall()` only for payment-guarded entry points;
CampusFlow takes no payments (`send` is always empty), so `IsUser()` is sufficient. A `MsgRun`
is code the user signs; it cannot do anything the user could not do with individual calls.
Hardening option, if the product never needs scripted batches: switch to `IsUserCall()`
(available on this code line) so only plain `MsgCall` is accepted.

## 3. Authorization

- Roles are read from the **caller's stored account**, never from arguments (T07, T32).
- Every grant refuses `caller == target`; registration grants nothing (T05).
- Students can never hold staff roles (category check), so nobody can decide their own requests;
  handlers are also refused on requests they own (`ERR_SELF_ACTION`).
- Department scope is enforced for department admins and officers (`ERR_OUT_OF_SCOPE`), and
  assignment restricts officers further (`ERR_NOT_ASSIGNEE`) (T18).
- Suspension blocks every mutation by the suspended account, administrators included (T09, T31).
- The last active institution admin cannot be revoked or suspended (`ERR_LAST_ADMIN`).
- Administrators cannot act on their own account (verify, suspend, revoke, grant).
- Bootstrap: the only way an administrator appears from nothing is `init()`, using the
  deployment-profile constant; the profile is bound to a chain ID (docs/GNO_IDENTITY_REGISTRY.md
  §7). The first caller of any function gains nothing.

## 4. Guide §8 checklist

| Checklist item | Result | Evidence |
|---|---|---|
| Logic-data types declared in this realm; `/p/` types only in unexported vars | Pass | `account`, `request`, … in `types.gno`; `avl.Tree` vars unexported in `campusflow.gno`. |
| Exported functions are pure reads or authenticate via `cur.IsCurrent()` | Pass | 26 crossing functions all start with `callerOf(cur)`; 19 queries + `Render` are read-only. |
| No exported var or function returns a pointer to internal state | Pass | `grep -E 'func [A-Z].*\*'` on non-test files: no matches. Queries return freshly built strings. No exported vars (only constants). |
| Interface parameters from callers gated by canonical type | N/A | No exported function takes an interface or `any`. |
| No method invokes a caller-supplied callback | Pass | No function parameters anywhere in the exported API. avl iteration uses the realm's own closures. |
| No exported `/p/` pointer or embedded `/p/` type with callback methods | Pass | avl trees are unexported package vars. |
| No pointer treated as proof of authorization | Pass | Authorization is always by caller address lookup. |
| Payment entry points use `IsUserCall()` | N/A | No payments. |
| No stored `realm` values | Pass | Only addresses are stored. |
| Not importing `gno.land/r/tests/vm/test20` | Pass | grep: no matches. |

Also from the guide: cross-realm panics abort the whole transaction (§6.1), which the realm relies
on: every refusal is a panic, so a refused call writes nothing. T34 replays 104 refused calls
(4 callers × 26 functions) and shows the full state fingerprint is unchanged.

## 5. Session keys

The Onyx code line supports session keys (`/auth.m_create_session` in the Adena SDK;
`runtime.GetSessionInfo()` returns `isSession`, the session key address, expiry and the session's
`allowPaths`). A session key restricted to `vm/exec:<realm path>` could sign any CampusFlow
transaction for the account. The realm applies no session-specific policy yet. Before the app
creates sessions, decide whether administrative functions (grants, revocation, suspension) must
refuse `isSession == true`; that is a small change in `callerOf` for those functions plus tests.

## 6. Privacy

- Stored strings come only from validated alphabets: 64-hex commitments, upper-case codes,
  request IDs, bech32 addresses, fixed enum names. There is no free-text field, so names, numbers,
  emails or URLs cannot be stored even by mistake (T33 covers rejection of malformed input).
- Commitments are salted with 32 random bytes held off-chain, so guessable fields cannot be
  brute-forced from the hash. Each submission commitment is single-use realm-wide.
- **Everything in the realm is public.** Category, role, department, request status, and the link
  between a wallet and its requests are readable by anyone. The link between a wallet and a person
  exists only in the private database; protecting that database is what keeps users pseudonymous.
  Request IDs must be random so they reveal nothing.
- `Render` never echoes invalid input and wraps displayed values with `sanitize.InlineCode`.

## 7. Integrity of the audit log

- One writer (`appendAudit`), keys strictly increasing, refuses to overwrite.
- Hash chain over every field; `VerifyAuditChain` recomputes it; T34 shows tampering is detected.
- Per-subject history slices and the global log are written in the same transaction, and T34
  checks they agree.
- What the hash chain does not protect against: a new realm version deployed elsewhere. Clients
  must pin the package path and record `GetAuditHead()` to detect a different log.

## 8. Mutation testing

Each change below was applied to a copy of the realm and the test suite run; every one was caught
by at least one failing test, and the change was reverted:

1. Removing the `IsUser()` check in `callerOf`.
2. Removing the self-action check (`mustNotSelf`).
3. Removing the owner check from `CancelRequest`.
4. Adding an illegal edge to `allowedTransition`.
5. Removing the department-scope check from `mustRequestHandler`.
6. Removing the administrator check from `VerifyStudent`.
7. Breaking the audit hash-chain computation.

## 9. Known limitations and residual risks

| Item | Risk | Plan |
|---|---|---|
| Not deployed; no independent audit | Unknown issues | External review before real data. |
| Public reads | Wallet ↔ request activity visible | By design; keep the wallet ↔ person link private. |
| Session keys unrestricted | A leaked session key acts for the account within its allowPaths | §5 decision before enabling sessions. |
| No upgrade / migration | A fix means a new package path and a data migration | Design before production. |
| Bootstrap admin key | Its loss or theft is serious | Hardware/Adena key; grant a second admin right after deploy. |
| Storage growth | Each change costs ~3.6–10.7 KB of deposit | Measured; documented for the gas UX. |
| `MsgRun` accepted | Equivalent to user calls | Optional `IsUserCall()` hardening (§2). |
