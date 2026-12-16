package campusflow

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Request registry tests 10-15 (Prompt 03, Part 9).

func TestT10_ValidRequestRegistration(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)

	req := mustRequest(reqA)
	uassert.Equal(t, alice, req.owner)
	uassert.Equal(t, svcTranscript, req.service)
	uassert.Equal(t, deptRegistry, req.department, "scope copied from the service")
	uassert.Equal(t, "SUBMITTED", req.status.String())
	uassert.Equal(t, 1, req.revision)
	uassert.Equal(t, seq, req.createdSeq)
	uassert.Equal(t, req.createdSeq, req.updatedSeq)
	uassert.Equal(t, 1, requestCount)
	uassert.Equal(t, `["`+reqA+`"]`, ListRequestsByOwner(alice, 0, 10))
	uassert.Equal(t, `["`+reqA+`"]`, ListRequestsByDepartment(deptRegistry, 0, 10))
	uassert.Equal(t, `[]`, ListRequestsByDepartment(deptFinance, 0, 10))
	uassert.Equal(t, `{"id":"CF-REQ-0001","owner":"`+alice.String()+`","service":"TRANSCRIPT_REQUEST","department":"REGISTRY","status":"SUBMITTED","terminal":false,"assignee":"","commitment":"`+commit("request:"+reqA)+`","revision":1,"createdSeq":`+itoa(int(req.createdSeq))+`,"updatedSeq":`+itoa(int(req.createdSeq))+`}`, GetRequest(reqA))
}

func TestT11_UnverifiedStudentCannotRegisterRequest(cur realm, t *testing.T) {
	setupInstitution(cur)
	// Pending student.
	testing.SetRealm(testing.NewUserRealm(pat))
	uassert.AbortsContains(t, cur, ErrNotVerifiedStudent, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("pat"))
	})
	// Unregistered wallet.
	testing.SetRealm(testing.NewUserRealm(admin2))
	uassert.AbortsContains(t, cur, ErrNotRegistered, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("admin2"))
	})
	// Staff, even with a role, are not students.
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrNotVerifiedStudent, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("carol"))
	})
	// A rejected student.
	testing.SetRealm(testing.NewUserRealm(admin))
	RejectRegistration(cross(cur), pat, commit("reject:pat"))
	testing.SetRealm(testing.NewUserRealm(pat))
	uassert.AbortsContains(t, cur, ErrNotVerifiedStudent, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("pat2"))
	})
	uassert.Equal(t, 0, requestCount)
	uassert.Equal(t, "null", GetRequest(reqA))
}

func TestT12_DuplicateRequestReferences(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	// Same ID, different commitment, same owner.
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrDuplicateRequest, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("other"))
	})
	// Same ID from another student cannot hijack the reference.
	testing.SetRealm(testing.NewUserRealm(bob))
	uassert.AbortsContains(t, cur, ErrDuplicateRequest, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("bob"))
	})
	// New ID but a replayed commitment.
	uassert.AbortsContains(t, cur, ErrDuplicateCommitment, func() {
		SubmitRequest(cross(cur), reqB, svcTranscript, commit("request:"+reqA))
	})
	uassert.Equal(t, alice, mustRequest(reqA).owner)
	uassert.Equal(t, 1, requestCount)
}

func TestT13_StudentCannotRegisterOnBehalfOfAnotherWallet(cur realm, t *testing.T) {
	setupInstitution(cur)
	// SubmitRequest has no owner parameter: the owner is always the caller.
	testing.SetRealm(testing.NewUserRealm(bob))
	SubmitRequest(cross(cur), reqA, svcTranscript, commit("bob-for-alice"))
	uassert.Equal(t, bob, mustRequest(reqA).owner)
	uassert.Equal(t, `[]`, ListRequestsByOwner(alice, 0, 10))
	uassert.Equal(t, `["`+reqA+`"]`, ListRequestsByOwner(bob, 0, 10))

	// A pending student cannot get a verified student's identity by having
	// the verified student's address as origin while a realm relays the call.
	testing.SetRealm(testing.NewUserRealm(alice)) // origin caller = alice
	testing.SetRealm(testing.NewCodeRealm(evilRealm))
	uassert.AbortsContains(t, cur, ErrUserOnly, func() {
		SubmitRequest(cross(cur), reqB, svcTranscript, commit("relay"))
	})
	uassert.Equal(t, "null", GetRequest(reqB))
}

func TestT14_ValidRequestCommitment(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	c := commit("request:" + reqA)
	uassert.True(t, VerifyRequestCommitment(reqA, c))
	uassert.False(t, VerifyRequestCommitment(reqA, commit("tampered")))
	uassert.False(t, VerifyRequestCommitment(reqB, c), "unknown request")
	uassert.False(t, VerifyRequestCommitment(reqA, "not-hex"))

	// Malformed commitments are refused at submission.
	testing.SetRealm(testing.NewUserRealm(alice))
	for _, bad := range []string{
		"",
		"abc",
		c[:63],
		c + "0",
		"ABCDEF" + c[6:], // upper-case hex
		"zz" + c[2:],
	} {
		uassert.AbortsContains(t, cur, "ERR_", func() {
			SubmitRequest(cross(cur), reqB, svcTranscript, bad)
		})
	}
	uassert.True(t, VerifyAccountCommitment(alice, commit("student:"+alice.String())))
	uassert.False(t, VerifyAccountCommitment(alice, c))
}

func TestT15_RequestOwnershipVerification(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	RequestInformation(cross(cur), reqA, commit("note"))

	// Only the owner can resubmit or cancel.
	for _, who := range []address{bob, mallory, carol, erin, admin} {
		testing.SetRealm(testing.NewUserRealm(who))
		uassert.AbortsContains(t, cur, ErrNotOwner, func() {
			ResubmitRequest(cross(cur), reqA, commit("hijack:"+who.String()))
		})
		uassert.AbortsContains(t, cur, ErrNotOwner, func() {
			CancelRequest(cross(cur), reqA, "")
		})
	}
	uassert.Equal(t, "NEEDS_INFORMATION", mustRequest(reqA).status.String())
	uassert.Equal(t, alice, mustRequest(reqA).owner)

	testing.SetRealm(testing.NewUserRealm(alice))
	ResubmitRequest(cross(cur), reqA, commit("alice-v2"))
	uassert.Equal(t, "UNDER_REVIEW", mustRequest(reqA).status.String())
}

func TestRequests_ServiceAndDepartmentState(cur realm, t *testing.T) {
	setupInstitution(cur)
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrUnknownService, func() {
		SubmitRequest(cross(cur), reqA, "NO_SUCH_SERVICE", commit("x"))
	})
	// A department admin manages services of its own department only.
	testing.SetRealm(testing.NewUserRealm(erin))
	SetServiceActive(cross(cur), svcTranscript, false)
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { SetServiceActive(cross(cur), svcFeesLetter, false) })
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrServiceInactive, func() {
		SubmitRequest(cross(cur), reqA, svcTranscript, commit("x"))
	})
	// An inactive department refuses requests even for an active service.
	testing.SetRealm(testing.NewUserRealm(admin))
	SetDepartmentActive(cross(cur), deptFinance, false)
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrDepartmentInactive, func() {
		SubmitRequest(cross(cur), reqA, svcFeesLetter, commit("x"))
	})
	uassert.Equal(t, `{"code":"FINANCE","active":false,"createdSeq":3,"updatedSeq":`+itoa(int(seq))+`}`, GetDepartment(deptFinance))
	uassert.Equal(t, `["FEES_LETTER","TRANSCRIPT_REQUEST"]`, ListServices(0, 10))
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}
