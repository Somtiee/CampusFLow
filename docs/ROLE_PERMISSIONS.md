# Roles & Permissions

Source of truth for the application matrix: `src/lib/auth/access.ts` ([built], tested). The realm
enforces an equivalent check on every privileged write (Prompt 04). The server DAL enforces the
matrix **plus scope** (own records, assigned records, own department).

## Enforcement layers

| Layer | Purpose | Trust |
|---|---|---|
| UI (`can()`) | Hide unavailable actions | None: cosmetic |
| Proxy | Fast redirect without cookie | None: optimistic |
| PortalGate | Page access per access state | Authoritative for pages |
| `requirePermission()` + scope checks in DAL | Every API/action call | Authoritative for off-chain data |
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
| requests:read:assigned, documents:review:assigned | | | | ✓ | ✓ (dept) | ✓ (inst) | |
| requests:claim, requests:transition | | | | ✓ | ✓ | ✓ | |
| queues:operate, appointments:manage:department | | | | ✓ | ✓ | ✓ | |
| requests:assign | | | | | ✓ (dept) | ✓ | |
| department:manage, department:officers:assign | | | | | ✓ (dept) | ✓ | |
| department:workload/performance:read | | | | | ✓ (dept) | ✓ | |
| verification:review | | | | | ✓ (dept) | ✓ | |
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
  on-chain, signed by an authorised admin.

## Request state transitions (who may move a request)

| From → To | Actor |
|---|---|
| DRAFT → SUBMITTED | student (owner) |
| SUBMITTED → CANCELLED | student (owner) |
| SUBMITTED → IN_REVIEW | officer (claim) or dept admin (assign) |
| IN_REVIEW → INFO_REQUESTED | assigned officer |
| INFO_REQUESTED → IN_REVIEW | student (resubmit) |
| IN_REVIEW → APPROVED / REJECTED | assigned officer (some services need dept admin approval, configurable per service) |
| APPROVED → READY_FOR_COLLECTION → COMPLETED | assigned officer |

Every transition writes an audit event. Transitions that change an outcome (APPROVED, REJECTED,
COMPLETED, CANCELLED) are anchored on-chain. Full lifecycle: Prompt 06.
