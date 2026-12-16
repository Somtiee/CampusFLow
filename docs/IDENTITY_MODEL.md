# Identity Model

## 1. Canonical identity

The **canonical account identifier is the Gno wallet address** (bech32, `g1…`, 20-byte payload,
lowercase). It is validated with `isGnoAddress` ([built] `src/lib/wallet/address.ts`) before any
use and stored only in canonical form.

The address is obtained from the wallet connection (`getAccount()`), and it is accepted by the
server only through a verified sign-in proof. Users never type it into a form as an identity claim.
Admins may paste an address when granting a role, but that is a *target*, not an identity claim,
and the grant is signed by the admin's own wallet.

Every account has:

| Attribute | Where | Notes |
|---|---|---|
| Wallet address (PK) | Supabase `wallet_accounts.address`; realm registry key | Unique identity key |
| Account creation date | `wallet_accounts.created_at`; realm `registered_at` height | First successful sign-in / first on-chain registration |
| Institutional affiliation status | Derived: `NONE` / `PENDING` / `AFFILIATED` / `REJECTED` | From verification requests + on-chain role |
| Assigned role | Realm role registry (source of truth); mirrored in `institutional_memberships` (≤ 60 s, re-read for sensitive operations; ADR-017) | `STUDENT`, `SERVICE_OFFICER`, `DEPARTMENT_ADMIN`, `INSTITUTION_ADMIN` |
| Verification state | Realm (verified flag) + Supabase `verification_requests` | Personal evidence stays off-chain |
| Suspension / revocation state | Supabase `wallet_accounts.status` (`ACTIVE`/`SUSPENDED`/`REVOKED`); realm role revocation for privileged roles | Suspension blocks the app; revocation also removes the on-chain role |

One wallet = one account. A person who changes wallets goes through a **wallet rotation** flow:
they sign with both wallets, an admin approves, and the realm moves the role (Prompt 05). They do
not get a second account.

## 2. Role registry vs. access state

These are intentionally separate:

- **Role registry (on-chain):** institutional facts. "g1abc is a SERVICE_OFFICER in department
  REG, granted by g1xyz at height N." Public, tamper-evident and unaware of sessions.
- **Access state (application, derived per request):** what a session may do right now. It combines
  the on-chain role with off-chain status.

```
deriveAccessState(onChainRole, accountStatus, onboardingStatus):
  accountStatus ≠ ACTIVE           → SUSPENDED
  onChainRole = INSTITUTION_ADMIN  → INSTITUTION_ADMIN
  onChainRole = DEPARTMENT_ADMIN   → DEPARTMENT_ADMIN
  onChainRole = SERVICE_OFFICER    → SERVICE_OFFICER
  onChainRole = STUDENT            → VERIFIED_STUDENT
  onboardingStatus = PENDING       → PENDING_VERIFICATION
  otherwise                        → CONNECTED
```

[built] `src/lib/auth/access.ts`, tested. **A wallet with no role never gets more than
`CONNECTED`.**

| Access state | Meaning | Home portal |
|---|---|---|
| `CONNECTED` | Authenticated wallet, no affiliation yet | `/onboarding` |
| `PENDING_VERIFICATION` | Verification or staff-access request awaiting review | `/onboarding` |
| `VERIFIED_STUDENT` | Holds on-chain STUDENT role | `/student` |
| `SERVICE_OFFICER` | Holds on-chain officer role (department-scoped) | `/staff` |
| `DEPARTMENT_ADMIN` | Holds department admin role | `/staff` (department-scoped tools; ADR-012) |
| `INSTITUTION_ADMIN` | Holds institution admin role | `/admin` |
| `SUSPENDED` | Blocked by the institution | `/suspended` |

Role-cache freshness: the DAL reads the realm's role for the address at sign-in, then refreshes
from the cache with a short TTL (≤ 60 s). After a role change written by CampusFlow, it invalidates
immediately (Prompt 04/05).

## 3. Onboarding

### Student
1. Connects Adena (no transaction).
2. Signs in: an ADR-036 signature creates `wallet_accounts` on first sign-in. State: `CONNECTED`.
3. Submits verification info (legal name, student number, institutional email, programme,
   optional document) to the private store. A salted commitment of the request is computed. State:
   `PENDING_VERIFICATION`.
4. An authorised reviewer (`verification:review`: department or institution admin) checks it
   against institutional records. The reviewer may ask for more information.
5. On approval, the **reviewer's wallet** calls the realm, for example
   `VerifyStudent(address, requestCommitment)` (paying gas). The realm checks the caller's role.
6. The server confirms the transaction, the role cache updates, and the state becomes `VERIFIED_STUDENT`.

The institutional email may be confirmed with a one-time code as **evidence** for the reviewer. It
is never a login method.

### Staff
1–2. As above.
3. Requests staff access: department, position, staff ID, institutional email.
4. An institution admin (any staff role) or a department admin (SERVICE_OFFICER in their own
   department only) approves. Their wallet signs the realm grant (`GrantServiceOfficer`,
   `GrantDepartmentAdmin` or `GrantInstitutionAdmin`; see docs/GNO_FUNCTION_REFERENCE.md). The
   staff wallet must first have registered itself on-chain with `RegisterStaff`.
5. The realm rejects self-grants and grants outside the granter's reach (`canGrantRole` mirrors this off-chain).

### Administrator bootstrap
- The realm's `init()` sets the **initial institution admin** to an address fixed in the realm
  source at deploy time (reviewed in code, visible on-chain), not to "whoever calls first".
  Built in Prompt 03 as a chain-bound deployment profile: docs/GNO_IDENTITY_REGISTRY.md §7.
- After that, admins are created only by existing admins through `GrantInstitutionAdmin`. The realm prevents
  removing the last institution admin.
- There is no off-chain way to create an admin. The Supabase role cache only mirrors the realm.
- Recovery when the bootstrap key is lost requires a realm upgrade or governance path, which is
  documented in Prompt 04. Production deployments should hand the role to a multisig (Adena supports multisig accounts).
