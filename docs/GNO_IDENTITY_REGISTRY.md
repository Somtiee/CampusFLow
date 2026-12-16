# Gno identity registry and role authorization

Realm: `chain/campusflow` (`identity.gno`, `authz.gno`, `types.gno`, `config.gno`).
Status: **built and tested locally (gno test, gnodev). Not deployed to Onyx.**

## 1. What the registry stores

One `account` per wallet address, keyed by the address in an unexported `avl.Tree`:

| Field | Values | Meaning |
|---|---|---|
| `addr` | bech32 `g1…` | The wallet. Always the transaction signer who registered; never a parameter. |
| `category` | `STUDENT`, `STAFF` | What the wallet registered as. Fixed per registration. |
| `verification` | `PENDING_VERIFICATION`, `VERIFIED`, `REJECTED`, `WITHDRAWN` | Review outcome. |
| `role` | `NONE`, `SERVICE_OFFICER`, `DEPARTMENT_ADMIN`, `INSTITUTION_ADMIN` | Staff role. Students never hold one. |
| `department` | department code or `""` | Scope of `SERVICE_OFFICER` and `DEPARTMENT_ADMIN`. |
| `standing` | `ACTIVE`, `SUSPENDED` | Active/suspended flag. Suspension is reversible. |
| `roleRevoked` | bool | Set when a role is revoked, cleared when one is granted. |
| `commitment` | 64 lowercase hex | Commitment to the private verification record (see §5). |
| `registeredSeq`, `updatedSeq` | uint64 | Registration sequence and last-change sequence (the global audit sequence). |
| `history` | `[]uint64` | Audit sequences that concern this account (§6). |

Nothing else is stored. There is no name, student number, email, phone number, passport number,
transcript, document or document URL, and no field that could carry free text: every stored
string is validated to a fixed alphabet (`validate.gno`).

## 2. Access states

The realm derives one access state per account (`account.accessState()`), in this order:

```
standing = SUSPENDED              → SUSPENDED
role = INSTITUTION_ADMIN          → INSTITUTION_ADMIN
role = DEPARTMENT_ADMIN           → DEPARTMENT_ADMIN
role = SERVICE_OFFICER            → SERVICE_OFFICER
verification = PENDING            → PENDING_VERIFICATION
verification = REJECTED           → VERIFICATION_REJECTED
verification = WITHDRAWN          → REGISTRATION_WITHDRAWN
verified STUDENT                  → VERIFIED_STUDENT
verified STAFF, role revoked      → ROLE_REVOKED
no account                        → UNREGISTERED
```

`GetAccessState(addr)` returns this string. The frontend's own access states
(`src/lib/auth/access.ts`) map onto it as follows; this mapping is what the next phase implements
in the server-side role cache:

| Realm | Frontend access state | Notes |
|---|---|---|
| `UNREGISTERED` | `CONNECTED` | Signed in off-chain, nothing on-chain yet. |
| `PENDING_VERIFICATION` | `PENDING_VERIFICATION` | |
| `VERIFICATION_REJECTED` | `CONNECTED` | Can register again with a new commitment. |
| `REGISTRATION_WITHDRAWN` | `CONNECTED` | Can register again. |
| `VERIFIED_STUDENT` | `VERIFIED_STUDENT` | The frontend's role `STUDENT`. |
| `SERVICE_OFFICER` | `SERVICE_OFFICER` | Department from `GetAccount().department`. |
| `DEPARTMENT_ADMIN` | `DEPARTMENT_ADMIN` | Department-scoped. |
| `INSTITUTION_ADMIN` | `INSTITUTION_ADMIN` | |
| `ROLE_REVOKED` | `CONNECTED` | Staff account kept, no role. |
| `SUSPENDED` | `SUSPENDED` | The frontend's permanent `REVOKED` account status has no realm equivalent; it stays an off-chain policy on top of a realm suspension. |

## 3. Who may change what

Every mutating function is a crossing function. The caller is derived inside the realm (§4); no
function accepts an address as the caller's identity. Address parameters only ever name the
**target** of an administrative action.

| Action | Caller must be | Target rules |
|---|---|---|
| `RegisterStudent`, `RegisterStaff` | the wallet itself (any user) | Creates or re-opens the caller's own account only. No role is granted. |
| `WithdrawRegistration` | the wallet itself | Pending only. |
| `VerifyStudent` | active `INSTITUTION_ADMIN` | Pending `STUDENT`, not self. |
| `RejectRegistration` | active `INSTITUTION_ADMIN` | Any pending registration, not self; reason commitment required. |
| `GrantServiceOfficer` | active `INSTITUTION_ADMIN`, or active `DEPARTMENT_ADMIN` of that department | Active `STAFF` account, pending or verified, holding no role, not self. |
| `GrantDepartmentAdmin` | active `INSTITUTION_ADMIN` | Active `STAFF`, role `NONE` or `SERVICE_OFFICER`, not self. |
| `GrantInstitutionAdmin` | active `INSTITUTION_ADMIN` | Active `STAFF`, not already an institution admin, not self. |
| `RevokeRole` | officer target: `INSTITUTION_ADMIN` or that department's `DEPARTMENT_ADMIN`; any other role: `INSTITUTION_ADMIN` | Not self. Cannot remove the last active institution admin. |
| `SuspendAccount` | active `INSTITUTION_ADMIN` | Any account but self; reason commitment required; last-admin rule applies. |
| `ReactivateAccount` | active `INSTITUTION_ADMIN` | A suspended account, not self. |

Consequences, each covered by a test (docs/GNO_TESTING.md):

- **No self-service escalation.** Registering never grants a role, and every grant refuses
  `caller == target` (`ERR_SELF_ACTION`). A staff applicant cannot make themselves an officer (T05).
- **No escalation through arguments.** Roles are checked against the *caller's* stored account.
  A department admin cannot grant `DEPARTMENT_ADMIN` or `INSTITUTION_ADMIN`, and cannot grant
  officers in another department (`ERR_OUT_OF_SCOPE`) (T07, T32).
- **Students can never hold staff roles.** Grants require category `STAFF` (`ERR_WRONG_CATEGORY`),
  so nobody can both submit and decide a request.
- **One role at a time.** A role must be revoked before a different one is granted, except the
  officer → department-admin promotion.
- **Suspension freezes everything.** A suspended account's every mutation fails with
  `ERR_SUSPENDED`, including administrators' (T09, T31). Role and history are kept.
- **Last-admin invariant.** `activeInstitutionAdmins` counts active institution admins. Revoking
  or suspending the last one fails with `ERR_LAST_ADMIN`, so the institution can never lock itself
  out (TestIdentity_LastAdminInvariant).
- **Revoked administrators lose their powers immediately** (T31). Their account and history stay.

## 4. Caller identity

`authz.gno` `callerOf(cur)`:

1. `cur.IsCurrent()` must hold (the guide's rule before reading identity from a realm value).
2. `cur.Previous().IsUser()` must hold: the immediate caller is an externally owned account,
   i.e. a direct `MsgCall` or the user's own `MsgRun`. Anything relayed through another realm
   fails with `ERR_USER_ONLY`.
3. The caller is `cur.Previous().Address()`.

`unsafe.OriginCaller()` is **not used**. It is the transaction signer even when an intermediate
realm made the call (Gno's `tx.origin`), so trusting it would let any realm a user interacts with
act on the user's behalf in CampusFlow. With rule 2, the immediate caller and the signer are the
same account for every call the realm accepts, so the original signer never needs to be consulted.

No `realm` value is stored in state: `cur` is used only within the call.

The rejection of realm intermediaries is tested in T30 and in the filetests
`z1_attacker_realm_filetest.gno` (an attacker realm calls `RegisterStudent` directly) and
`z2_attacker_relay_filetest.gno` (the administrator calls an innocent-looking realm, which then
calls `CreateDepartment`): both fail with `ERR_USER_ONLY`.

## 5. Commitments

A registration carries a commitment, not data:

```
commitment = SHA-256( "campusflow:commitment:v1:" || kind || "\n" || salt[32] || canonicalJson(record) )
```

This is the existing frontend helper `computeCommitment` (`src/lib/security/commitment.ts`),
already tested, with a 32-byte CSPRNG salt kept only in the private database. The realm accepts
exactly 64 lowercase hex characters and nothing else. A commitment can be used once across the
whole realm (`usedCommitments`), so one cannot be replayed for a second account or request.

`VerifyAccountCommitment(addr, c)` lets anyone holding the private record and salt check it
against the chain without revealing either.

## 6. Account history

Every identity change appends one audit entry (docs/GNO_REQUEST_ENGINE.md §6) and records its
sequence in `account.history`. `GetAccountHistory(addr, offset, limit)` returns those entries,
oldest first, with the acting wallet, the access state before and after, and any commitment.

## 7. Bootstrap administrator

The first institution administrator is a **deployment configuration constant**, not a caller and
not a parameter:

- `config.gno` defines `deploymentProfile`, `bootstrapAdmin` and `allowedChainID`.
- `init()` runs once, when the package is added. It calls `assertDeployable(runtime.ChainID(),
  bootstrapAdmin)`, then `bootstrap()`, which creates that one account as a verified, active
  `INSTITUTION_ADMIN` and writes audit entry 1 (`BOOTSTRAP_ADMIN`).
- No exported function can create an administrator from nothing: `GrantInstitutionAdmin` requires
  an existing active institution admin as caller. **The first caller of anything gets no role.**

### Local profile (committed)

`chain/campusflow/config.gno`:

```go
deploymentProfile = "local"
bootstrapAdmin    = address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
allowedChainID    = "dev"
```

That address is gnodev's built-in `test1` account, whose mnemonic is public in the Gno
repository. It is safe only because `init()` panics with `ERR_CONFIG` on any chain whose ID is not
`dev` (gnodev and `gno test` both use `dev`). The local profile therefore cannot initialise on
Onyx, and a deploy attempt of it would fail at `addpkg`. This guard was proven by building an Onyx
copy and running it under `gno test` (chain `dev`): init failed with
`ERR_CONFIG: profile onyx may only initialise on chain onyx-1, not dev`.

### Onyx profile (generated, never committed)

```sh
CAMPUSFLOW_ONYX_DEPLOYER=g1...         # the address that will sign addpkg
CAMPUSFLOW_ONYX_BOOTSTRAP_ADMIN=g1...  # the institution's first administrator
node chain/campusflow/deploy/prepare-onyx.mjs
```

The script:

- reads only these two public addresses from the environment, checks each bech32 checksum and
  refuses the public test key;
- writes `chain/build/onyx/campusflow/` (gitignored): the non-test sources, `config.gno` from
  `deploy/config.onyx.gno.tmpl` (profile `onyx`, chain `onyx-1`), and `gnomod.toml` with
  `module = "gno.land/r/<deployer>/campusflow"`, the deployer's own namespace;
- never reads, asks for or stores a mnemonic or private key, and never sends a transaction.

Use a dedicated, hardware- or Adena-held key for the Onyx bootstrap admin, separate from the
deployer key if possible. Once deployed, the bootstrap admin should grant a second institution
admin so that a lost key does not leave the realm with one administrator.

The realm path on Onyx follows from the deployer address, so `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH`
is set only after a real deployment.

## 8. Limits and open points

- **Reads are public.** Anyone can read every account's category, role, department and
  commitment. That is acceptable only because nothing in it is personal data; the
  address-to-person link stays in the private database.
- **No account deletion.** An account and its history are permanent; this is the audit design.
  Rejection and withdrawal allow a fresh registration on the same address.
- **No wallet rotation yet.** Moving a person to a new wallet is a new registration plus an
  administrator revoke/suspend of the old one; a linked rotation flow is future work.
- **Session keys.** Gno session keys (`/auth.m_create_session`, supported by the Adena SDK) let
  a delegated key sign for an account, limited by the session's `allowPaths`. The realm can
  detect them with `runtime.GetSessionInfo()` but does not apply any session-specific policy yet;
  see docs/GNO_SECURITY_REVIEW.md §5 before the app uses them.
