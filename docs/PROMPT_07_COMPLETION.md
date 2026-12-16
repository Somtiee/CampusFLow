# Prompt 07 — Staff operations, request processing, on-chain administrative actions

Completion record for Prompt 07: what shipped, how a staff decision becomes a realm
transaction, what was tested and how, and what is still open. **No Onyx transaction has been
sent.** Every "transaction" in the tests below is a call into the TEST-ONLY `FakeRealm`, which
now applies `requests.gno`'s rules; nothing here claims a live chain result.

## 1. What the realm allows (the source of truth)

No realm function was added or changed. The staff portal uses exactly these, from
`chain/campusflow/requests.gno` and `authz.gno`:

| Staff action | Realm function | Status | Who (realm) |
|---|---|---|---|
| Start review | `StartReview(id)` | SUBMITTED → UNDER_REVIEW | handler |
| Request information | `RequestInformation(id, noteCommitment)` (required) | UNDER_REVIEW → NEEDS_INFORMATION | handler |
| Approve | `ApproveRequest(id, decisionCommitment)` (optional) | UNDER_REVIEW → APPROVED | handler |
| Reject | `RejectRequest(id, justificationCommitment)` (required) | UNDER_REVIEW → REJECTED | handler |
| Ready for collection | `MarkReadyForCollection(id)` | APPROVED → READY_FOR_COLLECTION | handler |
| Complete | `CompleteRequest(id, completionCommitment)` (optional) | READY_FOR_COLLECTION → COMPLETED | handler |
| Assign / unassign | `AssignRequest(id, officer)` / `UnassignRequest(id)` | unchanged | department admin of the request's department |

*Handler* = active service officer or department admin of the request's department; an assigned
request can only be handled by its assignee (officers) or a department admin; nobody handles
their own request. Terminal states never reopen.

Two consequences the spec anticipated ("the realm's actual policy takes precedence"):

- **Institution admins cannot decide or assign requests on the realm.** CampusFlow therefore gives
  them read-only, institution-wide oversight in the staff portal (linked as *Operations* from
  `/admin`) and withholds every action control; the server refuses them with `FORBIDDEN` too.
- **There is no "claim" function and no priority field.** Officers act on unassigned requests
  directly (the realm allows it); assignment is a department-admin action. The inbox sorts by
  submission date and says that priority isn't supported.

## 2. A staff decision, end to end

1. **Scope check (server).** `POST /api/staff/requests/[id]/actions {step:"prepare"}` re-reads the
   staff member's role from the realm (`authenticate(..., {fresh:true})`; an unreadable realm
   returns `CHAIN_UNAVAILABLE`, never a role), then `authorize(request:act)` mirrors
   `mustRequestHandler` / `mustDepartmentAdminOf`.
2. **Verify the realm's current state.** `syncRequestFromChain` reads `GetRequest` +
   `GetRequestHistory` and projects anything new; the action is refused with
   `INVALID_TRANSITION` / `TERMINAL_STATE` unless the realm's status is the function's `from`.
   For assignment, the officer's realm account must be an active `SERVICE_OFFICER` of the same
   department.
3. **Prepare.** Explanations are required for rejection and information requests. The student
   message and any internal note are stored privately in `request_staff_actions` (state
   `PREPARED`) with a salted SHA-256 commitment (`computeCommitment("request_<action>", record,
   salt)`). Only that hash goes in the call. A second prepare of the same action returns the same
   row and call (`reused: true`), so a retry can't produce a second, different transaction.
4. **Network and fee.** The workspace shows the realm function, arguments, chain id, the fee
   offered (chain minimum gas price × 1,000,000 gas, or "estimated by Adena" when the price can't
   be read) and "CampusFlow fee: None". Adena shows the final fee.
5. **Adena.** `DoContract`. Declined / insufficient balance / wrong network → the prepared action
   is abandoned and the UI says nothing was recorded. A broadcast error is kept as *pending*.
6. **Confirm.** `{step:"confirm"}` re-reads the realm. `cf_staff_apply_chain` walks the new audit
   entries; an entry by this actor, for this action, with this commitment confirms the prepared
   row. Only then are the status/assignee projected, the student message released
   (`request_messages`), the private note stored, assignments recorded and notification events
   written. If the realm hasn't changed: `CHAIN_STATE_MISMATCH` (the UI retries, labelled
   *pending*). If the realm moved differently: the row is `SUPERSEDED` → `ACTION_SUPERSEDED`.
7. **Audit record.** The confirm response carries the realm audit entry; the timeline shows
   on-chain entries with sequence, block height, actor and tx reference, and off-chain entries
   (notes, document reviews) labelled *Off-chain*. *Verify against the realm* runs
   `VerifyAuditChain(seq, 1)` for each entry and `VerifyRequestCommitment` for the submission.

The browser-reported tx hash is stored as a reference only. A request can't change status in
CampusFlow without a realm read that shows the change.

## 3. Files

| Area | Files |
|---|---|
| Database | `supabase/migrations/20261213000100_staff_operations.sql`: `request_staff_actions`, `request_messages`, `request_document_reviews`, `notification_events`, chain columns on `request_activity`; `cf_staff_*` functions (inbox, overview, workspace, prepare/abandon/get action, apply chain, notes, document review, officers, notifications); `cf_get_own_request` now returns messages and never notes or reviews. RLS on, service-role only. |
| Server | `src/lib/auth/staff.ts` (handlers, `ACTION_SPEC`, `availableActions`, `loadStaffWorkspace`, audit verification), `src/lib/auth/request-sync.ts`, `authorize.ts` (`request:act`, `request:work`), `api-errors.ts`, `access.ts` (institution admin → staff portal), `requests.ts` (student reads project the realm). |
| API | `src/app/api/staff/requests/route.ts`, `[id]/route.ts`, `[id]/actions`, `[id]/notes`, `[id]/audit`, `[id]/documents/[documentId]/review`. |
| Realm reader | `verifyAuditChain(fromSeq, count)`; history pages capped at 50 (realm `mustPage`). |
| UI | `src/app/staff/page.tsx` (live dashboard), `staff/requests` (inbox), `staff/requests/[id]` (workspace), `staff/assignments`, `staff/notifications`; `src/components/staff/*` (transaction hook + status, action panel, assignment panel, notes, documents, audit verifier); `src/components/requests/resubmit-panel.tsx` (student answer to an information request); `src/lib/wallet/fee.ts`; `src/lib/services/staff-actions.ts`. |
| Tests | `src/lib/auth/staff.integration.test.ts`; `src/test/fake-realm.ts` (realm rules, hash-linked audit, `verifyAuditChain`, `tamperAudit`); harness loads the service→department map. |

`/staff/queue` and `/staff/appointments` remain placeholders for Prompt 08.

## 4. Demonstration flow (local)

With the realm configured (`NEXT_PUBLIC_GNO_*`, Prompt 04) and Supabase migrated:

1. Student submits a transcript request (Prompt 06 flow) and confirms the `SubmitRequest`.
2. Registry department admin opens `/staff/requests`, opens the reference, assigns it to an
   officer (Adena: `AssignRequest`).
3. The officer sees it under *Assigned to me*, starts review (`StartReview`), opens the attached
   letter (short-lived link), marks it *Needs replacement*, adds an internal note.
4. *Request information* with an explanation (`RequestInformation`). The student's request page
   shows the message and a response form; the student resubmits (`ResubmitRequest`).
5. The officer approves (`ApproveRequest`), marks ready for collection with pickup details, and
   completes. *Verify against the realm* shows every entry verified.

This flow is exercised end to end against the test realm by the suite below. It has **not** been
run against Onyx.

## 5. Test report (actual runs, 2026-12-13, Windows 11)

| Check | Command | Result |
|---|---|---|
| Types | `next typegen && tsc --noEmit` | exit 0 |
| Lint | `eslint` | exit 0, no findings |
| Unit + integration | `vitest run --no-file-parallelism` | **24 files, 206 tests passed, 0 failed** |
| Production build | `next build` | exit 0, 46 pages; all `/staff/*` and `/api/staff/*` routes built |
| Client bundle | `node scripts/check-client-bundle.mjs` | 84 client files, no server secret names or values |
| Realm | `gno test -v ./...` (Onyx-line toolchain, `chain/`) | **43 passed, 0 failed** (realm code unchanged in this prompt) |

The 17 required scenarios, all in `src/lib/auth/staff.integration.test.ts` (PGlite with the real
migrations, real secp256k1 wallet signatures, TEST-ONLY `FakeRealm` enforcing the realm's rules):

| # | Scenario | Test |
|---|---|---|
| 1 | Student accessing staff routes | `1. students and other non-staff…` (student and role-less wallet: 403 on list, read, prepare, note) |
| 2 | Unauthorized wallet processing | `2. unauthorized wallets…` (institution admin reads, can't decide/assign/note; realm agrees) |
| 3 | Officer outside the department | `3. department scope` (404 read/prepare, empty inbox; realm `ERR_OUT_OF_SCOPE`) |
| 4 | Valid assignment | `4–5 … records a valid assignment` (call, audit entry, `request_assignments`, notification, assignee binding) |
| 5 | Invalid assignment | `4–5 … refuses invalid assignments` (officer self-assign, other dept, student, admin, bad address, unassign when none) |
| 6 | Valid transition | `6–7` (prepare doesn't change status; confirm after realm does; full lifecycle to COMPLETED) |
| 7 | Invalid transition | `6–7` (APPROVE/COMPLETE from SUBMITTED; nothing reopens a terminal request) |
| 8 | Duplicate transaction attempts | `8–11 … duplicate prepare` (same action id and call; realm refuses re-broadcast; one activity row) |
| 9 | Rejected wallet transaction | `8–11 … rejects the transaction in Adena` (early confirm = pending, abandon, superseded, others can't abandon) |
| 10 | Failed blockchain transaction | `8–11 … never reports success` (realm `ERR_NOT_ASSIGNEE` → mismatch; realm offline → `CHAIN_UNAVAILABLE`, then recovers) |
| 11 | Successful confirmed transaction | `8–11 … confirms a successful transaction` (audit entry, tx reference, student view syncs) |
| 12 | Private document access | `12–13 … short-lived links` (TTL ≤ configured, other dept 403, reviews staff-only) |
| 13 | Internal notes privacy | `12–13 … internal notes` (visible to department staff; absent from the student's API response) |
| 14 | Rejection workflow | `14–15 … requires an explanation` (explanation enforced, only commitment on chain, commitment reproducible from record + salt, message released only after confirmation) |
| 15 | Request-for-information workflow | `14–15 … asks for information` (message + notification, staff blocked meanwhile, student resubmits, back to review) |
| 16 | Historical audit verification | `16` (every entry verified; tampered entry detected) |
| 17 | Revoked staff access | `17` (revocation on realm → 403 everywhere including confirm; realm refuses the old call) |

Plus `operational overview and inbox` (counts per scope, filters, sort, pagination, injection-shaped
query refused). `requests.integration.test.ts` was updated so the "reviewer" in the resubmit test
is a Registry officer: the test realm now refuses institution admins as handlers, as the real one does.

## 6. Outstanding issues

- **Not run against Onyx.** No staff transaction has been broadcast to `onyx-1`; the realm is
  still undeployed (Prompt 04). The Adena signing path in the UI is untested against a real wallet.
- **The browser flow was not exercised in a browser** this round (sign-in needs Adena); pages
  were verified by build, typecheck and the handler tests only.
- **Notifications are an outbox only.** `notification_events` is written and listed; delivery
  (email/push), read state and the student notification centre are Prompt 08/09.
- **Issued documents** (uploading the produced transcript/letter) and multi-department clearance
  are not built.
- **Institution admins' matrix permissions** (`requests:transition`, `requests:assign`) are wider
  than the realm allows; the code enforces the realm's narrower rule. The matrix should be
  narrowed in a later clean-up.
- **No realm timestamps.** The realm records block heights, not times; the UI shows heights for
  on-chain entries and CampusFlow's recorded time separately.
- **Overdue** is calendar days from submission against `service_catalogue.processing_days`; no
  business-day calendar.
- **Test environment:** the local C: drive was full during this work; tests and builds were run
  with `TEMP`/`TMP` pointed at `D:\cf-tmp`, files run serially to fit memory.
