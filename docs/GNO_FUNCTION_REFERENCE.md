# Gno realm function reference

Realm `chain/campusflow`, interface version `0.1.0`. Package path: `gno.land/r/dev/campusflow`
on local gnodev; `gno.land/r/<deployer-address>/campusflow` on Onyx once deployed (**not
deployed yet**: `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH` stays empty until then).

There are two kinds of exported function:

| Kind | Signature | How it is called | Gas / fee |
|---|---|---|---|
| **Transaction** (26) | `func F(cur realm, …)`, crossing | signed `MsgCall` (`/vm.m_call`) through Adena | Yes: gas fee plus a storage deposit for new bytes. No CampusFlow platform fee; `send` is always empty. |
| **Query** (19 + `Render`) | plain `func F(…)` | `vm/qeval` / `vm/qrender` RPC query, no wallet | No transaction, no signature, no fee. |

## 1. Calling conventions

### Transactions

```ts
// Next phase: src/lib/gno/tx.ts. The wallet signs; the server never does.
await adena.DoContract({
  messages: [{
    type: "/vm.m_call",
    value: {
      caller: connectedAddress,          // must be the account Adena will sign with
      send: "",                          // CampusFlow never takes funds
      max_deposit: "",                   // "" = chain default cap; or a cap from simulation
      pkg_path: process.env.NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH,
      func: "SubmitRequest",
      args: [requestId, serviceCode, commitment], // every argument is a string
    },
  }],
  gasWanted,                             // per function, from src/lib/wallet/fee.ts
  gasFee,                                // gas limit × the network's gas price
});
```

- **Arguments are strings.** `address` arguments are the bech32 string; `bool` arguments are
  `"true"` / `"false"`; an optional commitment is passed as `""`.
- **`caller` is not trusted by the realm.** The chain checks the signature against `caller`; the
  realm then derives the caller itself (`cur.Previous().Address()`). Passing another wallet's
  address only produces an invalid signature.
- **Gas.** Never hardcode `gasWanted` or `gasFee`. `src/lib/wallet/fee.ts` sets a per-function
  limit from the measurements in §5 plus a 30% margin (or an explicitly configured limit after
  simulation), and takes the fee from the network's current gas price. Adena shows the user the
  fee before signing. A simulation also returns the realm's error, so most refusals can be shown
  before the user is asked to sign.
- **Storage deposit.** New bytes lock a refundable deposit at the chain's storage price
  (100 ugnot/byte on the toolchain we measured; read the live chain params on Onyx). An empty
  `max_deposit` lets the chain charge up to its `default_deposit` cap (source:
  `gno.land/pkg/sdk/vm/keeper.go`). The table in §5 lists measured storage per call.
- **Errors.** A refused call panics; the transaction fails and **nothing** is written. The
  error text contains `campusflow: <CODE>: <detail>`, e.g.
  `campusflow: ERR_UNAUTHORIZED: institution administrator role required`. Map on `<CODE>` only
  (§4); never show raw chain errors to users.
- **Every transaction** also fails with `ERR_USER_ONLY` if it reaches the realm through another
  realm rather than directly from the user's wallet. Out-of-gas and insufficient-deposit are chain
  errors, not realm errors.

### Queries

```
vm/qeval   data = "<pkg_path>.GetRequest(\"CF-7K2M-9QXA\")"
vm/qrender data = "<pkg_path>:request/CF-7K2M-9QXA"
```

`qeval` returns the Gno value with its type, e.g. `("INSTITUTION_ADMIN" string)` or
`(true bool)`. JSON queries return a Go-quoted JSON string:
`("{\"seq\":1,\"hash\":\"c525…\"}" string)`. The read client must strip the wrapper, unquote and
then `JSON.parse`. All stored values are ASCII from fixed alphabets. Query arguments are Gno
literals: strings and addresses in double quotes, integers bare.

## 2. Transactions

Notation: **Role** is the caller's required access state. **Writes** lists state changes; every
successful call also takes the next sequence number, appends one audit entry and emits one
`CampusFlowAudit` event. **Errors** omits `ERR_USER_ONLY`, which applies to all.

### Identity

#### `RegisterStudent(commitment)`
- **Purpose:** the caller registers their own wallet as a student applicant.
- **Role:** any wallet that is unregistered, or whose earlier registration was rejected or withdrawn.
- **Args:** `commitment`: 64 lowercase hex, kind `verification_request`, unused.
- **Writes:** account (category STUDENT, PENDING_VERIFICATION, role NONE, commitment); marks the commitment used.
- **Errors:** `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, `ERR_DUPLICATE_COMMITMENT`, `ERR_SUSPENDED`, `ERR_ALREADY_REGISTERED`.
- **Gas:** yes. Measured 9,644,224 gas, 8,691 bytes (new account).
- **Frontend:** onboarding step after the private verification record is saved; `args: [commitment]`.

#### `RegisterStaff(commitment)`
- **Purpose:** the caller registers their own wallet as a staff applicant. Grants no role.
- **Role / Args / Errors:** as `RegisterStudent`.
- **Writes:** account (category STAFF, PENDING_VERIFICATION, role NONE).
- **Gas:** yes. Measured 10,308,993 gas, 9,722 bytes.
- **Frontend:** staff-access onboarding; `args: [commitment]`.

#### `WithdrawRegistration()`
- **Purpose:** the caller withdraws their own pending registration.
- **Role:** `PENDING_VERIFICATION`, active.
- **Args:** none.
- **Writes:** verification → WITHDRAWN.
- **Errors:** `ERR_NOT_REGISTERED`, `ERR_SUSPENDED`, `ERR_INVALID_STATE`.
- **Gas:** yes (not measured individually).
- **Frontend:** "Withdraw application" in onboarding; `args: []`.

#### `VerifyStudent(student)`
- **Purpose:** approve a pending student.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `student`: address of a pending STUDENT account, not the caller.
- **Writes:** target verification → VERIFIED (access state VERIFIED_STUDENT).
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_NOT_REGISTERED`, `ERR_WRONG_CATEGORY`, `ERR_INVALID_STATE`.
- **Gas:** yes. Measured 10,154,843 gas, 3,696 bytes.
- **Frontend:** admin reviewer console, after the off-chain review; `args: [studentAddress]`.

#### `RejectRegistration(applicant, reasonCommitment)`
- **Purpose:** reject a pending student or staff registration.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `applicant` (pending account, not caller); `reasonCommitment` (required, commitment to the private reason).
- **Writes:** target verification → REJECTED.
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, `ERR_NOT_REGISTERED`, `ERR_INVALID_STATE`.
- **Gas:** yes (not measured individually).
- **Frontend:** reviewer console; `args: [applicant, reasonCommitment]`.

#### `GrantServiceOfficer(staff, dept)`
- **Purpose:** make a staff account a service officer of one department.
- **Role:** `INSTITUTION_ADMIN`, or `DEPARTMENT_ADMIN` of `dept`; active.
- **Args:** `staff` (active STAFF account, pending or verified, role NONE, not caller); `dept` (active department code).
- **Writes:** target role → SERVICE_OFFICER, department → dept, verification → VERIFIED, roleRevoked → false.
- **Errors:** `ERR_INVALID_CODE`, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_UNKNOWN_DEPARTMENT`, `ERR_DEPARTMENT_INACTIVE`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_NOT_REGISTERED`, `ERR_WRONG_CATEGORY`, `ERR_INVALID_STATE`, `ERR_INVALID_ROLE_CHANGE`.
- **Gas:** yes. Measured 11,077,111 gas, 3,750 bytes.
- **Frontend:** admin console and department-admin tools in the staff portal; `args: [staff, dept]`.

#### `GrantDepartmentAdmin(staff, dept)`
- **Purpose:** make a staff account (role NONE or SERVICE_OFFICER) a department administrator.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `staff`, `dept` as above.
- **Writes:** target role → DEPARTMENT_ADMIN, department → dept, verification → VERIFIED.
- **Errors:** as `GrantServiceOfficer` except `ERR_OUT_OF_SCOPE`.
- **Gas:** yes (not measured individually; same shape as `GrantServiceOfficer`).
- **Frontend:** admin console; `args: [staff, dept]`.

#### `GrantInstitutionAdmin(staff)`
- **Purpose:** add an institution administrator.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `staff` (active STAFF account, not already an institution admin, not caller).
- **Writes:** target role → INSTITUTION_ADMIN, department → ""; active-admin count +1.
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_NOT_REGISTERED`, `ERR_WRONG_CATEGORY`, `ERR_INVALID_STATE`, `ERR_INVALID_ROLE_CHANGE`.
- **Gas:** yes (not measured individually).
- **Frontend:** admin console, with a strong confirmation step; `args: [staff]`.

#### `RevokeRole(staff, reasonCommitment)`
- **Purpose:** remove a staff role. The account and its history remain.
- **Role:** for a SERVICE_OFFICER target: `INSTITUTION_ADMIN` or that department's `DEPARTMENT_ADMIN`. For any other role: `INSTITUTION_ADMIN`. Active.
- **Args:** `staff` (holds a role, not caller); `reasonCommitment` (optional, `""` allowed).
- **Writes:** target role → NONE, department → "", roleRevoked → true; active-admin count −1 if the target was an active institution admin.
- **Errors:** `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_INVALID_COMMITMENT`, `ERR_NOT_REGISTERED`, `ERR_INVALID_ROLE_CHANGE`, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_LAST_ADMIN`.
- **Gas:** yes (not measured individually).
- **Frontend:** admin console / department-admin tools; `args: [staff, reasonCommitment or ""]`.

#### `SuspendAccount(target, reasonCommitment)`
- **Purpose:** freeze an account. It keeps its role and history but cannot act.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `target` (registered, not suspended, not caller); `reasonCommitment` (required).
- **Writes:** target standing → SUSPENDED; active-admin count −1 if the target is an institution admin.
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, `ERR_NOT_REGISTERED`, `ERR_UNCHANGED`, `ERR_LAST_ADMIN`.
- **Gas:** yes (not measured individually).
- **Frontend:** admin console; `args: [target, reasonCommitment]`.

#### `ReactivateAccount(target)`
- **Purpose:** lift a suspension.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `target` (suspended, not caller).
- **Writes:** target standing → ACTIVE; active-admin count +1 if the target is an institution admin.
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_ADDRESS`, `ERR_SELF_ACTION`, `ERR_NOT_REGISTERED`, `ERR_UNCHANGED`.
- **Gas:** yes (not measured individually).
- **Frontend:** admin console; `args: [target]`.

### Institution configuration

#### `CreateDepartment(code)`
- **Purpose:** add an active department.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `code`: 2–32 of `A–Z 0–9 _`, starting with a letter; unique.
- **Writes:** new department (active).
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_CODE`, `ERR_DUPLICATE_DEPARTMENT`.
- **Gas:** yes. Measured 7,791,892 gas, 5,909 bytes.
- **Frontend:** admin "Departments" page; `args: [code]`. The display name stays in the database.

#### `SetDepartmentActive(code, active)`
- **Purpose:** open or close a department to new requests and new role grants.
- **Role:** `INSTITUTION_ADMIN`, active.
- **Args:** `code`; `active`: `"true"` / `"false"`.
- **Writes:** department active flag.
- **Errors:** `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_INVALID_CODE`, `ERR_UNKNOWN_DEPARTMENT`, `ERR_UNCHANGED`.
- **Gas:** yes (not measured individually).
- **Frontend:** admin "Departments" page; `args: [code, "false"]`.

#### `CreateService(code, dept)`
- **Purpose:** add an active service to a department.
- **Role:** `INSTITUTION_ADMIN`, or `DEPARTMENT_ADMIN` of `dept`; active.
- **Args:** `code` (unique service code); `dept` (active department).
- **Writes:** new service (active).
- **Errors:** `ERR_INVALID_CODE`, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_UNKNOWN_DEPARTMENT`, `ERR_DEPARTMENT_INACTIVE`, `ERR_DUPLICATE_SERVICE`.
- **Gas:** yes. Measured 8,950,932 gas, 6,000 bytes.
- **Frontend:** service catalogue admin; `args: [code, dept]`.

#### `SetServiceActive(code, active)`
- **Purpose:** open or close a service to new requests.
- **Role:** `INSTITUTION_ADMIN`, or `DEPARTMENT_ADMIN` of the service's department; active.
- **Args:** `code`; `active`: `"true"` / `"false"`.
- **Writes:** service active flag.
- **Errors:** `ERR_INVALID_CODE`, `ERR_UNKNOWN_SERVICE`, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_UNCHANGED`.
- **Gas:** yes (not measured individually).
- **Frontend:** service catalogue admin; `args: [code, "true"]`.

### Requests

"Handler" = active SERVICE_OFFICER or DEPARTMENT_ADMIN of the request's department, the assignee
if an officer and the request is assigned, and never the owner. Handler errors are
`ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_NOT_ASSIGNEE`, `ERR_SELF_ACTION`.
Request lookup errors are `ERR_INVALID_REQUEST_ID`, `ERR_UNKNOWN_REQUEST`. Wrong-state errors are
`ERR_TERMINAL_STATE`, `ERR_INVALID_TRANSITION`.

#### `SubmitRequest(id, serviceCode, commitment)`
- **Purpose:** file a new request owned by the caller.
- **Role:** `VERIFIED_STUDENT`, active.
- **Args:** `id` (new request ID, 8–64 of `A–Z 0–9 -`, single hyphens, no trailing hyphen); `serviceCode` (active service in an active department); `commitment` (required, unused; kind `service_request`).
- **Writes:** new request (SUBMITTED, revision 1), owner and department index entries, commitment marked used, request count +1.
- **Errors:** `ERR_NOT_REGISTERED`, `ERR_SUSPENDED`, `ERR_NOT_VERIFIED_STUDENT`, `ERR_INVALID_REQUEST_ID`, `ERR_INVALID_CODE`, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, `ERR_DUPLICATE_REQUEST`, `ERR_DUPLICATE_COMMITMENT`, `ERR_UNKNOWN_SERVICE`, `ERR_SERVICE_INACTIVE`, `ERR_DEPARTMENT_INACTIVE`.
- **Gas:** yes. Measured 13,195,434 gas, 10,726 bytes: the most expensive call.
- **Frontend:** student "New request" after the private payload is stored; `args: [id, serviceCode, commitment]`. On `ERR_DUPLICATE_REQUEST`, generate a new ID and retry.

#### `StartReview(id)`
- **Purpose:** SUBMITTED → UNDER_REVIEW. **Role:** handler. **Args:** `id`.
- **Writes:** status.
- **Errors:** lookup, handler, wrong-state.
- **Gas:** yes. Measured 10,514,627 gas, 3,666 bytes.
- **Frontend:** staff workspace "Start review"; `args: [id]`.

#### `RequestInformation(id, noteCommitment)`
- **Purpose:** UNDER_REVIEW → NEEDS_INFORMATION. **Role:** handler.
- **Args:** `id`; `noteCommitment` (required; commitment to the private note to the student).
- **Writes:** status.
- **Errors:** lookup, handler, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, wrong-state.
- **Gas:** yes (not measured individually; same shape as `ApproveRequest`).
- **Frontend:** staff "Ask for more information"; `args: [id, noteCommitment]`.

#### `ResubmitRequest(id, newCommitment)`
- **Purpose:** NEEDS_INFORMATION → UNDER_REVIEW with an updated payload.
- **Role:** the request's owner, active.
- **Args:** `id`; `newCommitment` (required, unused).
- **Writes:** commitment replaced, revision +1, status; new commitment marked used.
- **Errors:** `ERR_NOT_REGISTERED`, `ERR_SUSPENDED`, lookup, `ERR_NOT_OWNER`, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, `ERR_DUPLICATE_COMMITMENT`, wrong-state.
- **Gas:** yes (not measured individually; adds one commitment key).
- **Frontend:** student request page "Send update"; `args: [id, newCommitment]`.

#### `ApproveRequest(id, decisionCommitment)`
- **Purpose:** UNDER_REVIEW → APPROVED. **Role:** handler.
- **Args:** `id`; `decisionCommitment` (optional, `""`).
- **Writes:** status.
- **Errors:** lookup, handler, `ERR_INVALID_COMMITMENT`, wrong-state.
- **Gas:** yes. Measured 11,747,690 gas, 3,698 bytes.
- **Frontend:** staff "Approve"; `args: [id, decisionCommitment or ""]`.

#### `RejectRequest(id, justificationCommitment)`
- **Purpose:** UNDER_REVIEW → REJECTED (terminal). **Role:** handler.
- **Args:** `id`; `justificationCommitment` (required).
- **Writes:** status.
- **Errors:** lookup, handler, `ERR_COMMITMENT_REQUIRED`, `ERR_INVALID_COMMITMENT`, wrong-state.
- **Gas:** yes (not measured individually; same shape as `ApproveRequest`).
- **Frontend:** staff "Reject" (justification text is required in the form); `args: [id, justificationCommitment]`.

#### `MarkReadyForCollection(id)`
- **Purpose:** APPROVED → READY_FOR_COLLECTION. **Role:** handler. **Args:** `id`.
- **Writes:** status.
- **Errors:** lookup, handler, wrong-state.
- **Gas:** yes. Measured 11,099,201 gas, 3,662 bytes.
- **Frontend:** staff "Ready for collection"; `args: [id]`.

#### `CompleteRequest(id, completionCommitment)`
- **Purpose:** READY_FOR_COLLECTION → COMPLETED (terminal). **Role:** handler.
- **Args:** `id`; `completionCommitment` (optional, e.g. the collection record).
- **Writes:** status.
- **Errors:** lookup, handler, `ERR_INVALID_COMMITMENT`, wrong-state.
- **Gas:** yes. Measured 11,171,628 gas, 3,646 bytes.
- **Frontend:** staff "Mark collected"; `args: [id, completionCommitment or ""]`.

#### `CancelRequest(id, reasonCommitment)`
- **Purpose:** SUBMITTED / UNDER_REVIEW / NEEDS_INFORMATION → CANCELLED (terminal).
- **Role:** the request's owner, active.
- **Args:** `id`; `reasonCommitment` (optional).
- **Writes:** status.
- **Errors:** `ERR_NOT_REGISTERED`, `ERR_SUSPENDED`, lookup, `ERR_NOT_OWNER`, `ERR_INVALID_COMMITMENT`, `ERR_TERMINAL_STATE`, `ERR_CANCELLATION_REFUSED`.
- **Gas:** yes (not measured individually).
- **Frontend:** student request page "Cancel request", hidden once APPROVED; `args: [id, ""]`.

#### `AssignRequest(id, officer)`
- **Purpose:** assign a non-terminal request to one officer of its department.
- **Role:** `DEPARTMENT_ADMIN` of the request's department, active.
- **Args:** `id`; `officer` (active SERVICE_OFFICER of the same department).
- **Writes:** assignee (status unchanged; audited as ASSIGN).
- **Errors:** lookup, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_INVALID_ADDRESS`, `ERR_TERMINAL_STATE`, `ERR_UNCHANGED`.
- **Gas:** yes (not measured individually).
- **Frontend:** department queue "Assign"; `args: [id, officer]`.

#### `UnassignRequest(id)`
- **Purpose:** clear the assignee. **Role:** `DEPARTMENT_ADMIN` of the request's department.
- **Args:** `id`.
- **Writes:** assignee → none (audited as UNASSIGN).
- **Errors:** lookup, `ERR_UNAUTHORIZED`, `ERR_SUSPENDED`, `ERR_OUT_OF_SCOPE`, `ERR_UNCHANGED`.
- **Gas:** yes (not measured individually).
- **Frontend:** department queue "Unassign"; `args: [id]`.

## 3. Queries

None of these writes state, needs a wallet or costs a fee. Anyone can call them; the data is
public by nature and non-sensitive by design. Paged queries take `offset ≥ 0` and `limit 1–50`
and panic with `ERR_INVALID_PAGINATION` otherwise. Invalid IDs, codes or unknown subjects return
`"null"`, `"[]"` or `false` rather than an error.

| Function | Returns | Frontend use |
|---|---|---|
| `GetAccessState(addr)` | `"UNREGISTERED"`, `"VERIFIED_STUDENT"`, … (docs/GNO_IDENTITY_REGISTRY.md §2) | Server role cache at sign-in and refresh. |
| `GetAccount(addr)` | `{"address","category","verification","role","department","standing","roleRevoked","accessState","commitment","registeredSeq","updatedSeq"}` or `null` | Role cache (department scope), admin console. |
| `VerifyAccountCommitment(addr, c)` | bool | Reconciliation: DB record ↔ chain. |
| `GetAccountHistory(addr, offset, limit)` | array of audit entries (below) | Account timeline. |
| `GetRequest(id)` | `{"id","owner","service","department","status","terminal","assignee","commitment","revision","createdSeq","updatedSeq"}` or `null` | Request page, public verification. |
| `VerifyRequestCommitment(id, c)` | bool | Reconciliation; `/verify` page. |
| `GetRequestHistory(id, offset, limit)` | array of audit entries | Request timeline. |
| `ListRequestsByOwner(owner, offset, limit)` | array of IDs, sorted | Student dashboard (reconciled with the DB). |
| `ListRequestsByDepartment(dept, offset, limit)` | array of IDs, sorted | Department queue. |
| `GetDepartment(code)` | `{"code","active","createdSeq","updatedSeq"}` or `null` | |
| `ListDepartments(offset, limit)` | array of codes | |
| `GetService(code)` | `{"code","department","active","createdSeq","updatedSeq"}` or `null` | |
| `ListServices(offset, limit)` | array of codes | |
| `GetAuditEntry(seq)` | audit entry or `null` | |
| `ListAudit(offset, limit)` | array of audit entries in sequence order | Admin audit view; indexer catch-up. |
| `GetAuditHead()` | `{"seq","hash"}` | Change detection (CHAIN_SYNC). |
| `VerifyAuditChain(fromSeq, count)` | bool (count 1–50) | Periodic integrity check. |
| `GetStats()` | `{"accounts","requests","departments","services","activeInstitutionAdmins","seq"}` | Admin overview. |
| `GetConfig()` | `{"version","profile","chainId","bootstrapAdmin"}` | Startup check: the app must refuse a realm whose `profile`/`chainId` do not match `NEXT_PUBLIC_GNO_CHAIN_ID`. |
| `Render(path)` | Markdown (`""`, `audit`, `request/<ID>`, `account/<addr>`) | gnoweb / public verification links. |

Audit entry: `{"seq","height","kind","subject","action","from","to","actor","commitment","prevHash","hash"}`.

## 4. Error codes

| Code | Meaning | Suggested user message |
|---|---|---|
| `ERR_USER_ONLY` | Called through another realm, not from a wallet. | "This action must be signed directly from your wallet." |
| `ERR_UNAUTHORIZED` | Caller lacks the required role. | "Your account doesn't have permission for this." |
| `ERR_SELF_ACTION` | Acting on one's own account or own request. | "You can't do this for your own account or request." |
| `ERR_SUSPENDED` | Caller (or target) is suspended. | "This account is suspended." |
| `ERR_NOT_REGISTERED` | No account for that address. | "That wallet isn't registered." |
| `ERR_ALREADY_REGISTERED` | Caller already has an active registration. | "This wallet is already registered." |
| `ERR_INVALID_STATE` | Registration is not in the needed state. | "This registration can't be changed now." |
| `ERR_WRONG_CATEGORY` | Student vs staff mismatch. | |
| `ERR_INVALID_ROLE_CHANGE` | Role change not allowed from the current role. | |
| `ERR_LAST_ADMIN` | Would remove the last active institution admin. | "Add another administrator first." |
| `ERR_INVALID_ADDRESS` | Not a valid address. | |
| `ERR_INVALID_COMMITMENT` / `ERR_COMMITMENT_REQUIRED` / `ERR_DUPLICATE_COMMITMENT` | Commitment malformed, missing or reused. | Frontend bug or replay; log it, retry with a fresh salt. |
| `ERR_INVALID_CODE` | Department/service code malformed. | |
| `ERR_UNKNOWN_DEPARTMENT` / `ERR_DEPARTMENT_INACTIVE` / `ERR_DUPLICATE_DEPARTMENT` | | |
| `ERR_UNKNOWN_SERVICE` / `ERR_SERVICE_INACTIVE` / `ERR_DUPLICATE_SERVICE` | | "This service isn't accepting requests." |
| `ERR_NOT_VERIFIED_STUDENT` | Only verified students can submit. | "Your student status must be verified first." |
| `ERR_INVALID_REQUEST_ID` / `ERR_DUPLICATE_REQUEST` / `ERR_UNKNOWN_REQUEST` | | Duplicate: regenerate the ID and retry. |
| `ERR_NOT_OWNER` | Not the request's owner. | |
| `ERR_OUT_OF_SCOPE` | Other department. | "This belongs to another department." |
| `ERR_NOT_ASSIGNEE` | Assigned to another officer. | "This request is assigned to someone else." |
| `ERR_INVALID_TRANSITION` / `ERR_TERMINAL_STATE` | Wrong status for this action. | Refresh the request; it changed. |
| `ERR_CANCELLATION_REFUSED` | Cancel after a decision. | "Approved requests can't be cancelled." |
| `ERR_INVALID_PAGINATION` | Query paging out of range. | |
| `ERR_UNCHANGED` | Already in the requested state. | Treat as success after a refresh. |

## 5. Measured gas and storage

Measured during Prompt 03 development with signed transactions on a local gnodev node built from the Onyx code
line (`chain/mainnet` at `a3eb40f`), `gnokey maketx call … -broadcast`. These are **local
measurements, not Onyx prices**: before any Onyx transaction, re-measure there with
`-simulate only` and read the live gas price and storage price.

| Function | Gas used | Storage added | Deposit locked (at 100 ugnot/byte) |
|---|---:|---:|---:|
| `CreateDepartment` | 7,791,892 | 5,909 B | 590,900 ugnot |
| `CreateService` | 8,950,932 | 6,000 B | 600,000 ugnot |
| `RegisterStudent` | 9,644,224 | 8,691 B | 869,100 ugnot |
| `RegisterStaff` | 10,308,993 | 9,722 B | 972,200 ugnot |
| `VerifyStudent` | 10,154,843 | 3,696 B | 369,600 ugnot |
| `GrantServiceOfficer` | 11,077,111 | 3,750 B | 375,000 ugnot |
| `SubmitRequest` | 13,195,434 | 10,726 B | 1,072,600 ugnot |
| `StartReview` | 10,514,627 | 3,666 B | 366,600 ugnot |
| `ApproveRequest` | 11,747,690 | 3,698 B | 369,800 ugnot |
| `MarkReadyForCollection` | 11,099,201 | 3,662 B | 366,200 ugnot |
| `CompleteRequest` | 11,171,628 | 3,646 B | 364,600 ugnot |

Most of each update's storage is the new audit entry plus the rewritten subject object; there is
one avl insert per change. Functions without a figure were exercised by tests but not measured
as signed transactions.

### Frontend gas limits (`src/lib/wallet/fee.ts`)

The wallet never sends a constant gas limit. Each function gets its own limit:

| Basis | Limit |
|---|---|
| Measured above | `ceil(gas used × 1.30)` — the measured value plus the documented safety margin |
| Not measured | No default. The operation cannot be signed until a limit is configured through `NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS` (a JSON object, value = LIMIT) after simulating it |

A limit configured below the measured usage is ignored. The gas **price** comes only from the
chain (`auth/gasprice`); when it cannot be read, no transaction is built — there is no
1 ugnot fallback. The refundable **storage deposit** is a separate charge and is never added
to the gas fee (`storageDepositFor` is a distinct helper).

Current state: `RequestInformation`, `RejectRequest`, `ResubmitRequest`, `CancelRequest`,
`AssignRequest` and `UnassignRequest` have no documented measurement, so they report
"gas limit unavailable" until simulated and configured. This is deliberate: a guessed limit
is how the earlier 1,000,000-gas defect happened.
