package campusflow

// Request registry (Part 3) and status engine (Part 4).
//
//   SUBMITTED ──officer──▶ UNDER_REVIEW ──officer──▶ APPROVED ──officer──▶ READY_FOR_COLLECTION ──officer──▶ COMPLETED
//                              │   ▲
//                       officer│   │owner resubmits
//                              ▼   │
//                        NEEDS_INFORMATION
//   UNDER_REVIEW ──officer──▶ REJECTED (justification commitment required)
//   SUBMITTED, UNDER_REVIEW, NEEDS_INFORMATION ──owner──▶ CANCELLED
//
// COMPLETED, REJECTED and CANCELLED are terminal. "officer" means an active
// SERVICE_OFFICER or DEPARTMENT_ADMIN of the request's department (and, for
// an officer, the assignee if the request is assigned).
//
// Cancellation policy: only the owning student may cancel, and only before a
// decision (SUBMITTED, UNDER_REVIEW or NEEDS_INFORMATION). Once APPROVED the
// request can only move forward; staff end a request by rejecting it.

// SubmitRequest records a new request owned by the caller, who must be an
// active VERIFIED_STUDENT. id is the opaque reference and commitment the
// SHA-256 commitment to the private payload, both created by the frontend.
func SubmitRequest(cur realm, id, serviceCode, commitment string) {
	caller := callerOf(cur)
	acc := mustActiveAccount(caller)
	if acc.accessState() != accessVerifiedStudent {
		fail(ErrNotVerifiedStudent, "only verified students can submit requests")
	}
	mustRequestID(id)
	mustCode(serviceCode)
	mustCommitment(commitment)
	if requests.Has(id) {
		fail(ErrDuplicateRequest, "a request with this ID already exists")
	}
	mustUnusedCommitment(commitment)
	v := services.Get(serviceCode)
	if v == nil {
		fail(ErrUnknownService, "service does not exist")
	}
	svc := v.(*service)
	if !svc.active {
		fail(ErrServiceInactive, "service is not accepting requests")
	}
	mustActiveDepartment(svc.department)

	s := nextSeq()
	req := &request{
		id:         id,
		owner:      caller,
		service:    serviceCode,
		department: svc.department,
		commitment: commitment,
		status:     statusSubmitted,
		revision:   1,
		createdSeq: s,
		updatedSeq: s,
	}
	requests.Set(id, req)
	requestsByOwner.Set(caller.String()+"/"+id, true)
	requestsByDepartment.Set(svc.department+"/"+id, true)
	usedCommitments.Set(commitment, id)
	requestCount++
	appendAudit(&req.history, s, kindRequest, id, actionSubmit, "", req.status.String(), caller, commitment)
}

// StartReview: SUBMITTED -> UNDER_REVIEW.
func StartReview(cur realm, id string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	transition(req, statusSubmitted, statusUnderReview, actionStartReview, caller, "")
}

// RequestInformation: UNDER_REVIEW -> NEEDS_INFORMATION. noteCommitment
// commits to the private note telling the student what is missing.
func RequestInformation(cur realm, id, noteCommitment string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	mustCommitment(noteCommitment)
	transition(req, statusUnderReview, statusNeedsInformation, actionRequestInfo, caller, noteCommitment)
}

// ResubmitRequest: NEEDS_INFORMATION -> UNDER_REVIEW, by the owning student,
// with a commitment to the updated private payload.
func ResubmitRequest(cur realm, id, newCommitment string) {
	caller := callerOf(cur)
	mustActiveAccount(caller)
	req := mustRequest(id)
	if req.owner != caller {
		fail(ErrNotOwner, "only the student who submitted the request can resubmit it")
	}
	mustCommitment(newCommitment)
	mustUnusedCommitment(newCommitment)
	mustFrom(req, statusNeedsInformation)
	usedCommitments.Set(newCommitment, id)
	req.commitment = newCommitment
	req.revision++
	transition(req, statusNeedsInformation, statusUnderReview, actionResubmit, caller, newCommitment)
}

// ApproveRequest: UNDER_REVIEW -> APPROVED. decisionCommitment is optional.
func ApproveRequest(cur realm, id, decisionCommitment string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	mustOptionalCommitment(decisionCommitment)
	transition(req, statusUnderReview, statusApproved, actionApprove, caller, decisionCommitment)
}

// RejectRequest: UNDER_REVIEW -> REJECTED. justificationCommitment is
// required: it commits to the private written justification.
func RejectRequest(cur realm, id, justificationCommitment string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	mustCommitment(justificationCommitment)
	transition(req, statusUnderReview, statusRejected, actionReject, caller, justificationCommitment)
}

// MarkReadyForCollection: APPROVED -> READY_FOR_COLLECTION.
func MarkReadyForCollection(cur realm, id string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	transition(req, statusApproved, statusReadyForCollection, actionMarkReady, caller, "")
}

// CompleteRequest: READY_FOR_COLLECTION -> COMPLETED. completionCommitment is
// optional (e.g. a commitment to the collection record).
func CompleteRequest(cur realm, id, completionCommitment string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustRequestHandler(caller, req)
	mustOptionalCommitment(completionCommitment)
	transition(req, statusReadyForCollection, statusCompleted, actionComplete, caller, completionCommitment)
}

// CancelRequest: SUBMITTED, UNDER_REVIEW or NEEDS_INFORMATION -> CANCELLED,
// by the owning student only. reasonCommitment is optional.
func CancelRequest(cur realm, id, reasonCommitment string) {
	caller := callerOf(cur)
	mustActiveAccount(caller)
	req := mustRequest(id)
	if req.owner != caller {
		fail(ErrNotOwner, "only the student who submitted the request can cancel it")
	}
	mustOptionalCommitment(reasonCommitment)
	if req.status.terminal() {
		fail(ErrTerminalState, "request is already "+req.status.String())
	}
	if req.status != statusSubmitted && req.status != statusUnderReview && req.status != statusNeedsInformation {
		fail(ErrCancellationRefused, "a request cannot be cancelled once it is "+req.status.String())
	}
	transition(req, req.status, statusCancelled, actionCancel, caller, reasonCommitment)
}

// AssignRequest assigns a non-terminal request to a service officer of its
// department, after which only that officer (or a department administrator)
// can move it. Department administrators of the request's department only.
func AssignRequest(cur realm, id string, officer address) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustDepartmentAdminOf(caller, req.department)
	mustAddress(officer)
	if req.status.terminal() {
		fail(ErrTerminalState, "request is already "+req.status.String())
	}
	acc := getAccount(officer)
	if acc == nil || acc.role != roleServiceOfficer || acc.department != req.department {
		fail(ErrOutOfScope, "assignee must be a service officer of the request's department")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "assignee is suspended")
	}
	if req.assignee == officer {
		fail(ErrUnchanged, "request is already assigned to this officer")
	}
	s := nextSeq()
	req.assignee = officer
	req.updatedSeq = s
	appendAuditTarget(&req.history, s, kindRequest, id, actionAssign, req.status.String(), req.status.String(), caller, "", officer)
}

// UnassignRequest clears a request's assignee. Department administrators of
// the request's department only.
func UnassignRequest(cur realm, id string) {
	caller := callerOf(cur)
	req := mustRequest(id)
	mustDepartmentAdminOf(caller, req.department)
	if req.assignee == "" {
		fail(ErrUnchanged, "request is not assigned")
	}
	s := nextSeq()
	previous := req.assignee
	req.assignee = address("")
	req.updatedSeq = s
	appendAuditTarget(&req.history, s, kindRequest, id, actionUnassign, req.status.String(), req.status.String(), caller, "", previous)
}

func mustDepartmentAdminOf(addr address, dept string) {
	acc := getAccount(addr)
	if acc == nil || acc.role != roleDepartmentAdmin {
		fail(ErrUnauthorized, "department administrator role required")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "account is suspended")
	}
	if acc.department != dept {
		fail(ErrOutOfScope, "request belongs to another department")
	}
}

func mustRequest(id string) *request {
	mustRequestID(id)
	v := requests.Get(id)
	if v == nil {
		fail(ErrUnknownRequest, "request does not exist")
	}
	return v.(*request)
}

func mustFrom(req *request, from status) {
	if req.status == from {
		return
	}
	if req.status.terminal() {
		fail(ErrTerminalState, "request is already "+req.status.String())
	}
	fail(ErrInvalidTransition, "request is "+req.status.String()+", expected "+from.String())
}

// allowedTransition is the single source of truth for the state graph.
func allowedTransition(from, to status) bool {
	switch from {
	case statusSubmitted:
		return to == statusUnderReview || to == statusCancelled
	case statusUnderReview:
		return to == statusNeedsInformation || to == statusApproved ||
			to == statusRejected || to == statusCancelled
	case statusNeedsInformation:
		return to == statusUnderReview || to == statusCancelled
	case statusApproved:
		return to == statusReadyForCollection
	case statusReadyForCollection:
		return to == statusCompleted
	}
	return false // terminal states have no outgoing edges
}

// transition is the only writer of request.status.
func transition(req *request, from, to status, action string, actor address, commitment string) {
	mustFrom(req, from)
	if !allowedTransition(from, to) {
		fail(ErrInvalidTransition, from.String()+" cannot move to "+to.String())
	}
	s := nextSeq()
	req.status = to
	req.updatedSeq = s
	appendAudit(&req.history, s, kindRequest, req.id, action, from.String(), to.String(), actor, commitment)
}
