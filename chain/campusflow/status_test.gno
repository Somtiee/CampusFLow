package campusflow

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Status engine tests 16-24 (Prompt 03, Part 9).

func statusOf(id string) string { return mustRequest(id).status.String() }

func TestT16_ValidSubmissionTransition(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	uassert.Equal(t, "SUBMITTED", statusOf(reqA))
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	uassert.Equal(t, "UNDER_REVIEW", statusOf(reqA))
	e := lastAudit()
	uassert.Equal(t, actionStartReview, e.action)
	uassert.Equal(t, "SUBMITTED", e.from)
	uassert.Equal(t, "UNDER_REVIEW", e.to)
	uassert.Equal(t, carol, e.actor)
	// A department admin of the department may also handle requests.
	submitAs(cur, bob, reqB)
	testing.SetRealm(testing.NewUserRealm(erin))
	StartReview(cross(cur), reqB)
	uassert.Equal(t, "UNDER_REVIEW", statusOf(reqB))
}

func TestT17_InvalidTransition(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	// SUBMITTED cannot jump to APPROVED, REJECTED, NEEDS_INFORMATION,
	// READY_FOR_COLLECTION or COMPLETED.
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { ApproveRequest(cross(cur), reqA, "") })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { RejectRequest(cross(cur), reqA, commit("j")) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { RequestInformation(cross(cur), reqA, commit("n")) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { MarkReadyForCollection(cross(cur), reqA) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { CompleteRequest(cross(cur), reqA, "") })
	StartReview(cross(cur), reqA)
	// UNDER_REVIEW cannot skip to collection, and cannot be started twice.
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { MarkReadyForCollection(cross(cur), reqA) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { StartReview(cross(cur), reqA) })
	ApproveRequest(cross(cur), reqA, "")
	// APPROVED cannot go back to review or be rejected after the fact.
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { RejectRequest(cross(cur), reqA, commit("late")) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { RequestInformation(cross(cur), reqA, commit("late")) })
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { CompleteRequest(cross(cur), reqA, "") })
	uassert.Equal(t, "APPROVED", statusOf(reqA))

	// The transition table itself: every edge outside the spec is refused.
	all := []status{statusSubmitted, statusUnderReview, statusNeedsInformation, statusApproved,
		statusReadyForCollection, statusCompleted, statusRejected, statusCancelled}
	allowed := map[string]bool{
		"SUBMITTED>UNDER_REVIEW": true, "SUBMITTED>CANCELLED": true,
		"UNDER_REVIEW>NEEDS_INFORMATION": true, "UNDER_REVIEW>APPROVED": true,
		"UNDER_REVIEW>REJECTED": true, "UNDER_REVIEW>CANCELLED": true,
		"NEEDS_INFORMATION>UNDER_REVIEW": true, "NEEDS_INFORMATION>CANCELLED": true,
		"APPROVED>READY_FOR_COLLECTION": true, "READY_FOR_COLLECTION>COMPLETED": true,
	}
	count := 0
	for _, from := range all {
		for _, to := range all {
			key := from.String() + ">" + to.String()
			uassert.Equal(t, allowed[key], allowedTransition(from, to), key)
			if allowedTransition(from, to) {
				count++
			}
		}
	}
	uassert.Equal(t, 10, count)
}

func TestT18_UnauthorizedStaffTransition(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	// An officer of another department.
	testing.SetRealm(testing.NewUserRealm(dave))
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { StartReview(cross(cur), reqA) })
	// A staff applicant without a role, a student and an institution admin.
	for _, who := range []address{frank, bob, admin} {
		testing.SetRealm(testing.NewUserRealm(who))
		uassert.AbortsContains(t, cur, ErrUnauthorized, func() { StartReview(cross(cur), reqA) })
	}
	// The owner cannot review their own request.
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { StartReview(cross(cur), reqA) })

	// Assignment: once assigned to carol, another REGISTRY officer cannot act.
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantServiceOfficer(cross(cur), frank, deptRegistry)
	testing.SetRealm(testing.NewUserRealm(erin))
	AssignRequest(cross(cur), reqA, carol)
	testing.SetRealm(testing.NewUserRealm(frank))
	uassert.AbortsContains(t, cur, ErrNotAssignee, func() { StartReview(cross(cur), reqA) })
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	// Only the department admin assigns; assignees must be in the department.
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { AssignRequest(cross(cur), reqA, frank) })
	testing.SetRealm(testing.NewUserRealm(erin))
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { AssignRequest(cross(cur), reqA, dave) })
	uassert.Equal(t, "UNDER_REVIEW", statusOf(reqA))
}

func TestT19_ValidRequestForMoreInformation(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	// A note commitment is required.
	uassert.AbortsContains(t, cur, ErrCommitmentRequired, func() { RequestInformation(cross(cur), reqA, "") })
	RequestInformation(cross(cur), reqA, commit("missing-photo"))
	uassert.Equal(t, "NEEDS_INFORMATION", statusOf(reqA))
	e := lastAudit()
	uassert.Equal(t, actionRequestInfo, e.action)
	uassert.Equal(t, commit("missing-photo"), e.commitment)
	// While waiting for the student, staff cannot decide.
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { ApproveRequest(cross(cur), reqA, "") })
}

func TestT20_StudentResubmission(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	// Resubmitting before information is requested is refused.
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrInvalidTransition, func() { ResubmitRequest(cross(cur), reqA, commit("early")) })
	testing.SetRealm(testing.NewUserRealm(carol))
	RequestInformation(cross(cur), reqA, commit("note"))
	testing.SetRealm(testing.NewUserRealm(alice))
	// Reusing the original commitment is refused: the payload must change.
	uassert.AbortsContains(t, cur, ErrDuplicateCommitment, func() {
		ResubmitRequest(cross(cur), reqA, commit("request:"+reqA))
	})
	ResubmitRequest(cross(cur), reqA, commit("v2"))
	req := mustRequest(reqA)
	uassert.Equal(t, "UNDER_REVIEW", req.status.String())
	uassert.Equal(t, 2, req.revision)
	uassert.Equal(t, commit("v2"), req.commitment)
	uassert.True(t, VerifyRequestCommitment(reqA, commit("v2")))
	uassert.False(t, VerifyRequestCommitment(reqA, commit("request:"+reqA)), "old commitment superseded")
	// The original commitment is still in the history.
	h := GetRequestHistory(reqA, 0, 50)
	uassert.True(t, contains(h, commit("request:"+reqA)))
	uassert.True(t, contains(h, `"action":"RESUBMIT"`))
}

func TestT21_UnauthorizedCompletion(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	ApproveRequest(cross(cur), reqA, "")
	MarkReadyForCollection(cross(cur), reqA)
	// Neither the owner, another student, an out-of-scope officer nor an
	// institution admin can complete it.
	for _, who := range []address{alice, bob, admin} {
		testing.SetRealm(testing.NewUserRealm(who))
		uassert.AbortsContains(t, cur, ErrUnauthorized, func() { CompleteRequest(cross(cur), reqA, "") })
	}
	testing.SetRealm(testing.NewUserRealm(dave))
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { CompleteRequest(cross(cur), reqA, "") })
	uassert.Equal(t, "READY_FOR_COLLECTION", statusOf(reqA))
}

func TestT22_ValidCollectionCompletion(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	ApproveRequest(cross(cur), reqA, commit("decision"))
	MarkReadyForCollection(cross(cur), reqA)
	uassert.Equal(t, "READY_FOR_COLLECTION", statusOf(reqA))
	CompleteRequest(cross(cur), reqA, commit("collected"))
	uassert.Equal(t, "COMPLETED", statusOf(reqA))
	uassert.True(t, mustRequest(reqA).status.terminal())
	h := GetRequestHistory(reqA, 0, 50)
	for _, a := range []string{"SUBMIT", "START_REVIEW", "APPROVE", "MARK_READY_FOR_COLLECTION", "COMPLETE"} {
		uassert.True(t, contains(h, `"action":"`+a+`"`), a)
	}
}

func TestT23_CompletedRecordsCannotBeReopened(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	ApproveRequest(cross(cur), reqA, "")
	MarkReadyForCollection(cross(cur), reqA)
	CompleteRequest(cross(cur), reqA, "")
	before := seq

	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { StartReview(cross(cur), reqA) })
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { RequestInformation(cross(cur), reqA, commit("n")) })
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { ApproveRequest(cross(cur), reqA, "") })
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { RejectRequest(cross(cur), reqA, commit("j")) })
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { CompleteRequest(cross(cur), reqA, "") })
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { ResubmitRequest(cross(cur), reqA, commit("again")) })
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { CancelRequest(cross(cur), reqA, "") })
	// Same for the other terminal states.
	submitAs(cur, alice, reqB)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqB)
	RejectRequest(cross(cur), reqB, commit("justification"))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { StartReview(cross(cur), reqB) })
	testing.SetRealm(testing.NewUserRealm(erin))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { AssignRequest(cross(cur), reqB, carol) })

	uassert.Equal(t, "COMPLETED", statusOf(reqA))
	uassert.Equal(t, "REJECTED", statusOf(reqB))
	uassert.Equal(t, before+3, seq, "only the reqB submit/review/reject were recorded")
}

func TestT24_CancellationRestrictions(cur realm, t *testing.T) {
	setupInstitution(cur)
	// Allowed from SUBMITTED.
	submitAs(cur, alice, "CF-CANCEL-1")
	testing.SetRealm(testing.NewUserRealm(alice))
	CancelRequest(cross(cur), "CF-CANCEL-1", "")
	uassert.Equal(t, "CANCELLED", statusOf("CF-CANCEL-1"))
	// Allowed from UNDER_REVIEW and NEEDS_INFORMATION.
	submitAs(cur, alice, "CF-CANCEL-2")
	submitAs(cur, alice, "CF-CANCEL-3")
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), "CF-CANCEL-2")
	StartReview(cross(cur), "CF-CANCEL-3")
	RequestInformation(cross(cur), "CF-CANCEL-3", commit("n3"))
	testing.SetRealm(testing.NewUserRealm(alice))
	CancelRequest(cross(cur), "CF-CANCEL-2", commit("changed-mind"))
	CancelRequest(cross(cur), "CF-CANCEL-3", "")
	uassert.Equal(t, "CANCELLED", statusOf("CF-CANCEL-2"))
	uassert.Equal(t, "CANCELLED", statusOf("CF-CANCEL-3"))
	// Refused after a decision.
	submitAs(cur, alice, "CF-CANCEL-4")
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), "CF-CANCEL-4")
	ApproveRequest(cross(cur), "CF-CANCEL-4", "")
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrCancellationRefused, func() { CancelRequest(cross(cur), "CF-CANCEL-4", "") })
	testing.SetRealm(testing.NewUserRealm(carol))
	MarkReadyForCollection(cross(cur), "CF-CANCEL-4")
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrCancellationRefused, func() { CancelRequest(cross(cur), "CF-CANCEL-4", "") })
	// Staff cannot cancel on a student's behalf.
	submitAs(cur, alice, "CF-CANCEL-5")
	for _, who := range []address{carol, erin, admin} {
		testing.SetRealm(testing.NewUserRealm(who))
		uassert.AbortsContains(t, cur, ErrNotOwner, func() { CancelRequest(cross(cur), "CF-CANCEL-5", "") })
	}
	// Cancelled is terminal.
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { CancelRequest(cross(cur), "CF-CANCEL-1", "") })
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { StartReview(cross(cur), "CF-CANCEL-1") })
}
