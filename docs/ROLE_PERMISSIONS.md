# Roles & Permissions

Source of truth for the application matrix: `src/lib/auth/access.ts` ([built], tested). Since
Prompt 05 the principal's role is read from the realm (`GetAccount`), never from the database or
the request (ADR-017). Scope rules live in `src/lib/auth/authorize.ts` and mirror the realm's
`authz.gno`. The realm
enforces an equivalent check on every privileged write (Prompt 04). The server DAL enforces the
matrix **plus scope** (own records, assigned records, own department).

## Enforcement layers

| Layer | Purpose | Trust |
|---|---|---|
| UI (`can()`) | Hide unavailable actions | None: cosmetic |
| Proxy | Fast redirect without cookie | None: optimistic |
| PortalGate | Page access per access state | Authoritative for pages |
| `authorize(principal, action)` (`src/lib/auth/authorize.ts`) | Every API/action call: role matrix **plus** ownership, department and institution scope; denials audited | Authoritative for off-chain data |
| Actor-scoped SQL (`cf_actor_can_read_request`, `cf_register_document`) | Re-checks ownership and department inside the database | Defence in depth |
| Realm | Every on-chain write checks the caller's role | Authoritative for on-chain state |

## Matrix

✓ = granted. Scope: **own** = principal's own records; **assigned** = requests assigned to the
officer; **dept** = the actor's departments; **inst** = institution-wide.

| Permission | CONNECTED | PENDING | STUDENT | OFFICER | DEPT ADMIN | INST ADMIN | SUSPENDED |
|---|---|---|---|---|---|---|---|
| onboarding:submit | ✓ | | | | | | |
| onboarding:read:own | ✓ | ✓ | | | | | |
| profile:read/update:own | | | ✓ | ✓ (read) | ✓ (read) | ✓ (read) | |
| services:browse | | | ✓ | ✓ | ✓ | ✓ | |
| requests:create | | | ✓ | | | | |
| requests:read/cancel/resubmit:own | | | ✓ | | | | |
| queue:ticket:own, appointments:manage:own | | | ✓ | | | | |
| notifications:read:own | | | ✓ | ✓ | ✓ | ✓ | |
| requests:read:assigned | | | | ✓ | ✓ | ✓ (inst, read-only oversight) | |
| documents:review:assigned | | | | ✓ | ✓ (dept) | | |
| requests:transition, queues:operate, appointments:manage:department | | | | ✓ | ✓ | | |
| requests:assign | | | | | ✓ (dept) | | |
| department:manage, department:officers:assign | | | | | ✓ (dept) | ✓ | |
| department:workload/performance:read | | | | | ✓ (dept) | ✓ | |
| verification:review | | | | | ✓ (staff apps, own dept) | ✓ | |
| institution:configure, services:configure, departments:manage | | | | | | ✓ | |
| staff:grant, staff:revoke, accounts:suspend | | | | | | ✓ | |
| institution:operations:read, analytics:read:institution, audit:read | | | | | | ✓ | |

## Granting rules (`canGrantRole`)

- No one grants a role to themselves.
- INSTITUTION_ADMIN → SERVICE_OFFICER, DEPARTMENT_ADMIN, INSTITUTION_ADMIN.
- DEPARTMENT_ADMIN → SERVICE_OFFICER, in their own department only (scope enforced in DAL/realm).
- STUDENT is never "granted". It results from an approved verification (`verification:review`).
- The last INSTITUTION_ADMIN cannot be revoked (realm invariant).
- Suspension (`accounts:suspend`) is off-chain and immediate. Revocation of a privileged role is
  on-chain, signed by an authorised admin. The realm (Prompt 03) also has an on-chain
  `SuspendAccount`; the off-chain suspension stays immediate for sessions, and the on-chain one
  stops the wallet from signing realm actions. Realm grant rules match the list above
  ([GNO_IDENTITY_REGISTRY](GNO_IDENTITY_REGISTRY.md) §3), with the realm functions
  `GrantServiceOfficer`, `GrantDepartmentAdmin`, `GrantInstitutionAdmin` and `RevokeRole`.

## Request state transitions (who may move a request)

Aligned with the realm in Prompt 07: this table is `requests.gno` + `authz.gno` as built, and
the server's `request:act` rule (`src/lib/auth/authorize.ts`) mirrors it so staff are refused
before they sign. The realm re-checks everything when the transaction lands.

| Realm function | From → To | Actor (on chain) |
|---|---|---|
| `SubmitRequest` | — → SUBMITTED | verified student (owner) |
| `CancelRequest` | SUBMITTED / UNDER_REVIEW / NEEDS_INFORMATION → CANCELLED | owner |
| `StartReview` | SUBMITTED → UNDER_REVIEW | handler |
| `RequestInformation` (commitment required) | UNDER_REVIEW → NEEDS_INFORMATION | handler |
| `ResubmitRequest` (new commitment) | NEEDS_INFORMATION → UNDER_REVIEW | owner |
| `ApproveRequest` (commitment optional) | UNDER_REVIEW → APPROVED | handler |
| `RejectRequest` (commitment required) | UNDER_REVIEW → REJECTED | handler |
| `MarkReadyForCollection` | APPROVED → READY_FOR_COLLECTION | handler |
| `CompleteRequest` (commitment optional) | READY_FOR_COLLECTION → COMPLETED | handler |
| `AssignRequest(id, officer)` / `UnassignRequest(id)` | status unchanged | department admin of the request's department |

**Handler** = an active SERVICE_OFFICER or DEPARTMENT_ADMIN of the request's department; once a
request is assigned, a service officer must be the assignee (`ERR_NOT_ASSIGNEE`); department
admins may still act. Nobody handles their own request (`ERR_SELF_ACTION`). COMPLETED, REJECTED
and CANCELLED are terminal (`ERR_TERMINAL_STATE`). The assignee must be an active service officer
of the same department; service officers cannot assign, including to themselves.

**Institution admins** read every request for oversight but are not request handlers or
assigners on the realm, so the permission matrix withholds `requests:transition`,
`requests:assign` and the other department request-processing permissions from them. CampusFlow
follows the realm: they get read-only, institution-wide oversight in the staff portal
(`/staff`, linked as "Operations" from `/admin`) and every action control is withheld from them.
The student-verification review queue on the staff dashboard is shown to institution admins only
(`VerifyStudent` is `mustInstitutionAdmin`); department admins review staff applications for
their own department (`GrantServiceOfficer`, `RejectRegistration` for unregistered applicants).

Every on-chain transition is in the realm's hash-linked audit log. Internal notes and document
reviews are private, off-chain records and are labelled as such everywhere they appear.
