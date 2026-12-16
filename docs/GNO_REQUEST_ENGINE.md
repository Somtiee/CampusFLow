# Gno request registry, status engine and audit log

Realm: `chain/campusflow` (`requests.gno`, `institution.gno`, `audit.gno`, `queries.gno`,
`render.gno`). Status: **built and tested locally (gno test, gnodev). Not deployed to Onyx.**

## 1. Departments and services

Requests are filed against a **service**, and each service belongs to one **department**. Both
are short public codes (`REGISTRY`, `TRANSCRIPT_REQUEST`): 2–32 characters of `A–Z`, `0–9` and
`_`, starting with a letter. Display names, descriptions, form schemas and required documents stay
off-chain.

| Function | Caller |
|---|---|
| `CreateDepartment(code)` | institution admin |
| `SetDepartmentActive(code, active)` | institution admin |
| `CreateService(code, dept)` | institution admin, or the department admin of `dept` |
| `SetServiceActive(code, active)` | institution admin, or the department admin of the service's department |

An inactive department or service accepts no new requests (and an inactive department no new
role grants). Requests already in progress continue.

## 2. Request record

| Field | Meaning |
|---|---|
| `id` | Opaque public reference, created by the frontend (§4). Unique. |
| `owner` | The student wallet that submitted it: always the caller, never a parameter. |
| `service`, `department` | Codes; the department is copied from the service at submission. |
| `commitment` | Commitment to the current private payload (form answers, document hashes). |
| `status` | §3. |
| `assignee` | Optional service officer (§5). |
| `revision` | 1 at submission, +1 on each resubmission. |
| `createdSeq`, `updatedSeq` | Global sequence numbers. |
| `history` | Audit sequences for this request. |

No payload, document, document URL, note or justification text is stored: only commitments to
them.

`SubmitRequest(id, serviceCode, commitment)` requires an active `VERIFIED_STUDENT` caller, a
valid unused ID, a valid commitment never used before anywhere in the realm, and an active service
in an active department. It also indexes the request by owner and by department for the list
queries.

## 3. State machine

```
SUBMITTED ──handler──▶ UNDER_REVIEW ──handler──▶ APPROVED ──handler──▶ READY_FOR_COLLECTION ──handler──▶ COMPLETED
                           │   ▲
                   handler │   │ owner resubmits (new commitment)
                           ▼   │
                     NEEDS_INFORMATION

UNDER_REVIEW ──handler──▶ REJECTED                  (justification commitment required)
SUBMITTED | UNDER_REVIEW | NEEDS_INFORMATION ──owner──▶ CANCELLED
```

`COMPLETED`, `REJECTED` and `CANCELLED` are terminal: no edge leaves them, so a completed record
cannot be reopened (T23). `allowedTransition()` is the single definition of the 10 edges, and
`transition()` is the only code that writes `status`. T17 also asserts that exactly those 10 of the 64 (from, to) pairs are allowed.

| Function | Edge | Caller | Commitment |
|---|---|---|---|
| `StartReview` | SUBMITTED → UNDER_REVIEW | handler | — |
| `RequestInformation` | UNDER_REVIEW → NEEDS_INFORMATION | handler | note, required |
| `ResubmitRequest` | NEEDS_INFORMATION → UNDER_REVIEW | owner | new payload, required, unused |
| `ApproveRequest` | UNDER_REVIEW → APPROVED | handler | decision, optional |
| `RejectRequest` | UNDER_REVIEW → REJECTED | handler | justification, required |
| `MarkReadyForCollection` | APPROVED → READY_FOR_COLLECTION | handler | — |
| `CompleteRequest` | READY_FOR_COLLECTION → COMPLETED | handler | completion record, optional |
| `CancelRequest` | SUBMITTED / UNDER_REVIEW / NEEDS_INFORMATION → CANCELLED | owner | reason, optional |

**Handler** = an active `SERVICE_OFFICER` or `DEPARTMENT_ADMIN` whose department is the request's
department. If the request is assigned, an officer must be the assignee (`ERR_NOT_ASSIGNEE`); a
department admin can always act. The request's owner can never handle it (`ERR_SELF_ACTION`).
Institution admins are deliberately **not** handlers: decisions belong to the department that owns
the service. An institution admin who needs a request moved appoints a department admin or an
officer for that department; they cannot act on the request themselves.

**Cancellation policy.** Only the owning student may cancel, and only before a decision
(SUBMITTED, UNDER_REVIEW, NEEDS_INFORMATION). From APPROVED or READY_FOR_COLLECTION the request
can only move forward (`ERR_CANCELLATION_REFUSED`); from a terminal state the error is
`ERR_TERMINAL_STATE`. Staff end a request by rejecting it (T24).

Errors on a wrong edge: `ERR_TERMINAL_STATE` if the request is already terminal, otherwise
`ERR_INVALID_TRANSITION`.

## 4. Request IDs and commitments (frontend responsibilities)

**Request ID.** 8–64 characters of `A–Z`, `0–9` and `-`, starting with a letter or digit, no
`--`, no trailing `-`. This is a strict subset of what the frontend's `normaliseReference()`
accepts today (`/^[A-Za-z0-9][A-Za-z0-9-]{4,63}$/` after upper-casing), so the frontend must
**generate** IDs that pass the realm's rule, e.g. `CF-` + 4 + `-` + 4 random Crockford base-32
characters (`CF-7K2M-9QXA`). The ID must be random, not derived from the student or a counter
that reveals volume. The ID is public; it is what appears on a printed document for verification.

**Commitment.** `computeCommitment(kind, record, salt)` from `src/lib/security/commitment.ts`:
SHA-256 over a domain tag, the kind, a 32-byte random salt and the canonical JSON record, hex
encoded (64 lowercase characters, which is exactly what the realm accepts). Suggested kinds:
`service_request` (submit/resubmit), `request_note`, `request_decision`,
`request_justification`, `request_completion`, `request_cancellation`. The salt and record live in
the private database only.

Every submission and resubmission commitment must be **unused** across the realm
(`ERR_DUPLICATE_COMMITMENT`); with a fresh random salt this always holds. Decision, note and
reason commitments are not checked for reuse; they are evidence, not identifiers.

**Verification.** `VerifyRequestCommitment(id, c)` returns true only if `c` is the request's
current commitment. A third party given the record and salt can recompute `c` and check it, without
either ever being sent to the chain (T14).

## 5. Assignment

`AssignRequest(id, officer)` and `UnassignRequest(id)` are reserved for the department admin of
the request's department. The assignee must be an active `SERVICE_OFFICER` of that department, and
the request must not be terminal. Assignment changes no status but is audited (`ASSIGN`,
`UNASSIGN`). Unassigned requests can be handled by any officer of the department.

## 6. Append-only audit log

Every state change, of any kind, takes the next value of one global sequence and appends exactly
one entry:

| Field | Meaning |
|---|---|
| `seq` | 1, 2, 3, … with no gaps; entry 1 is `BOOTSTRAP_ADMIN`. |
| `height` | Block height of the transaction. |
| `kind` | `IDENTITY`, `CONFIG` or `REQUEST`. |
| `subject` | Address, department or service code, or request ID. |
| `action` | e.g. `VERIFY_STUDENT`, `APPROVE`, `ASSIGN` (`types.gno` lists all 27). |
| `from`, `to` | Access state or status before and after. |
| `actor` | Wallet that made the change (empty for the bootstrap entry). |
| `commitment` | Commitment attached to the action, or empty. |
| `prevHash`, `hash` | Hash chain (below). |

`hash = SHA-256("campusflow-audit-v1\n" + seq + "\n" + height + "\n" + kind + "\n" + subject + "\n"
+ action + "\n" + from + "\n" + to + "\n" + actor + "\n" + commitment + "\n" + prevHash)`, hex.
Every field is validated to an alphabet without `\n`, so the encoding is unambiguous.

- `appendAudit()` is the only writer of the log, and it refuses to write a key that exists. No code
  path updates or removes an entry (T25, T26).
- Changing or dropping any past entry breaks every later hash. `VerifyAuditChain(from, count)`
  recomputes up to 50 entries per call; T34 tampers with an entry in-test and shows the check fails.
- `GetAuditHead()` returns `{"seq","hash"}`. A client that stores a head can later prove that the
  log it reads extends what it saw.
- Each subject keeps the list of its own sequences (`history`), so per-request and per-account
  history needs no second index. Replacing a separate history tree with these slices cut
  transition storage by about 35% and gas by about 15% in local measurements.
- Each entry is also emitted as a `CampusFlowAudit` event (`seq`, `kind`, `subject`, `action`,
  `from`, `to`, `actor`, `commitment`, `hash`), so an indexer can follow the log without polling.

Refused calls write nothing: a panic reverts the whole transaction, sequence and log included
(T34 replays 104 refused calls and compares a full state fingerprint).

## 7. Public pages

`Render(path)` (read with `vm/qrender`, or on gnoweb):

| Path | Shows |
|---|---|
| `""` | Overview: version, profile, counts, audit head, latest 10 audit entries. |
| `audit` | Latest 20 audit entries. |
| `request/<ID>` | Status, service, department, revision and history of one request. |
| `account/<address>` | Access state of one account (history via `GetAccountHistory`). |

Invalid input is never echoed back ("That is not a valid request reference."). Values that are
shown come from validated state and are wrapped with `sanitize.InlineCode`.

## 8. Not done in this realm

- No document storage or URLs, by design.
- No service-level timers (SLA), queues or appointments: later prompts.
- No pagination cursor beyond offset/limit (limit 1–50).
- No realm upgrade or data migration path yet: a new version is a new package path. Plan this
  before the first institution relies on Onyx data.
