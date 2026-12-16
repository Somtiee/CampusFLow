package campusflow

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Security tests 30-34 (Prompt 03, Part 9). A real attacker realm is also
// exercised by the filetests in filetests/.

// everyMutation calls every exported crossing function once. Used to prove a
// rule holds for the whole state-changing surface, not a sample of it.
func everyMutation(cur realm) []func() {
	return []func(){
		func() { RegisterStudent(cross(cur), commit("m1")) },
		func() { RegisterStaff(cross(cur), commit("m2")) },
		func() { WithdrawRegistration(cross(cur)) },
		func() { VerifyStudent(cross(cur), pat) },
		func() { RejectRegistration(cross(cur), pat, commit("m3")) },
		func() { GrantServiceOfficer(cross(cur), frank, deptRegistry) },
		func() { GrantDepartmentAdmin(cross(cur), frank, deptRegistry) },
		func() { GrantInstitutionAdmin(cross(cur), frank) },
		func() { RevokeRole(cross(cur), carol, "") },
		func() { SuspendAccount(cross(cur), bob, commit("m4")) },
		func() { ReactivateAccount(cross(cur), bob) },
		func() { CreateDepartment(cross(cur), "LIBRARY") },
		func() { SetDepartmentActive(cross(cur), deptFinance, false) },
		func() { CreateService(cross(cur), "LIBRARY_CARD", deptRegistry) },
		func() { SetServiceActive(cross(cur), svcTranscript, false) },
		func() { SubmitRequest(cross(cur), "CF-EVIL-0001", svcTranscript, commit("m5")) },
		func() { StartReview(cross(cur), reqA) },
		func() { RequestInformation(cross(cur), reqA, commit("m6")) },
		func() { ResubmitRequest(cross(cur), reqA, commit("m7")) },
		func() { ApproveRequest(cross(cur), reqA, "") },
		func() { RejectRequest(cross(cur), reqA, commit("m8")) },
		func() { MarkReadyForCollection(cross(cur), reqA) },
		func() { CompleteRequest(cross(cur), reqA, "") },
		func() { CancelRequest(cross(cur), reqA, "") },
		func() { AssignRequest(cross(cur), reqA, carol) },
		func() { UnassignRequest(cross(cur), reqA) },
	}
}

// fingerprint summarises all mutable state, to prove refused calls change nothing.
func fingerprint() string {
	return GetStats() + GetAuditHead() + GetAccount(alice) + GetAccount(carol) +
		GetAccount(frank) + GetAccount(pat) + GetRequest(reqA) + GetDepartment(deptFinance) +
		GetService(svcTranscript)
}

func TestT30_CrossRealmCallerManipulation(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	before := fingerprint()

	// A deployed realm as immediate caller is refused by every mutating
	// function, whichever user signed the transaction (the origin). Here the
	// origin is the institution admin, the most privileged account.
	for _, origin := range []address{admin, alice, carol, erin} {
		for i, call := range everyMutation(cur) {
			testing.SetRealm(testing.NewUserRealm(origin))
			testing.SetRealm(testing.NewCodeRealm(evilRealm))
			uassert.AbortsContains(t, cur, ErrUserOnly, call, "call "+itoa(i)+" via realm, origin "+origin.String())
		}
	}
	// Even a realm whose path looks like ours, or the realm's own address.
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/dev/campusflow_admin"))
	uassert.AbortsContains(t, cur, ErrUserOnly, func() { CreateDepartment(cross(cur), "LIBRARY") })
	uassert.Equal(t, before, fingerprint())
}

func TestT31_RevokedAdministratorActions(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(admin2))
	RegisterStaff(cross(cur), commit("admin2"))
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantInstitutionAdmin(cross(cur), admin2)
	RevokeRole(cross(cur), admin2, commit("left-post"))
	RevokeRole(cross(cur), erin, "")
	before := fingerprint()

	for _, revoked := range []address{admin2, erin} {
		for i, call := range everyMutation(cur) {
			testing.SetRealm(testing.NewUserRealm(revoked))
			r := revive(call)
			if r == nil {
				// Only self-service registration paths may succeed for a
				// revoked account, and both are already-registered here.
				t.Fatalf("call %d by revoked %s succeeded", i, revoked.String())
			}
		}
	}
	uassert.Equal(t, before, fingerprint())
	uassert.Equal(t, accessRoleRevoked, GetAccessState(admin2))
	uassert.Equal(t, 1, activeInstitutionAdmins)
}

func TestT32_UnauthorizedRoleChanges(cur realm, t *testing.T) {
	setupInstitution(cur)
	testing.SetRealm(testing.NewUserRealm(admin2))
	RegisterStaff(cross(cur), commit("admin2"))
	before := fingerprint()

	type attempt struct {
		who  address
		code string
		call func()
	}
	attempts := []attempt{
		// Students.
		{alice, ErrUnauthorized, func() { GrantServiceOfficer(cross(cur), frank, deptRegistry) }},
		{alice, ErrUnauthorized, func() { RevokeRole(cross(cur), carol, "") }},
		{alice, ErrUnauthorized, func() { SuspendAccount(cross(cur), carol, commit("x")) }},
		// Service officers.
		{carol, ErrUnauthorized, func() { GrantServiceOfficer(cross(cur), frank, deptRegistry) }},
		{carol, ErrUnauthorized, func() { RevokeRole(cross(cur), dave, "") }},
		{carol, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), admin2) }},
		{carol, ErrUnauthorized, func() { ReactivateAccount(cross(cur), bob) }},
		// Department admins: outside their department, or above their level.
		{erin, ErrOutOfScope, func() { GrantServiceOfficer(cross(cur), frank, deptFinance) }},
		{erin, ErrOutOfScope, func() { RevokeRole(cross(cur), dave, "") }},
		{erin, ErrUnauthorized, func() { GrantDepartmentAdmin(cross(cur), frank, deptRegistry) }},
		{erin, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), admin2) }},
		{erin, ErrUnauthorized, func() { SuspendAccount(cross(cur), carol, commit("x")) }},
		{erin, ErrUnauthorized, func() { VerifyStudent(cross(cur), pat) }},
		// Unregistered and pending staff.
		{admin2, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), frank) }},
		{frank, ErrUnauthorized, func() { RevokeRole(cross(cur), erin, "") }},
		// An administrator cannot remove its own authority, or the last admin's.
		{admin, ErrSelfAction, func() { SuspendAccount(cross(cur), admin, commit("x")) }},
		{admin, ErrSelfAction, func() { RevokeRole(cross(cur), admin, "") }},
	}
	for i, a := range attempts {
		testing.SetRealm(testing.NewUserRealm(a.who))
		uassert.AbortsContains(t, cur, a.code, a.call, "attempt "+itoa(i))
	}
	uassert.Equal(t, before, fingerprint())
	uassert.Equal(t, accessServiceOfficer, GetAccessState(carol))
	uassert.Equal(t, accessPending, GetAccessState(frank))
	uassert.Equal(t, accessPending, GetAccessState(admin2))
}

func TestT33_InvalidFunctionParameters(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	before := fingerprint()
	good := commit("ok")

	type attempt struct {
		who  address
		code string
		call func()
	}
	attempts := []attempt{
		{admin, ErrInvalidAddress, func() { VerifyStudent(cross(cur), address("g1notanaddress")) }},
		{admin, ErrInvalidAddress, func() { GrantInstitutionAdmin(cross(cur), address("")) }},
		{admin, ErrInvalidAddress, func() { SuspendAccount(cross(cur), address("cosmos1abc"), good) }},
		{admin, ErrNotRegistered, func() { VerifyStudent(cross(cur), admin2) }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "") }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "registry") }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "1REGISTRY") }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "REG ISTRY") }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "REG|ISTRY") }},
		{admin, ErrInvalidCode, func() { CreateDepartment(cross(cur), "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456") }},
		{admin, ErrDuplicateDepartment, func() { CreateDepartment(cross(cur), deptRegistry) }},
		{admin, ErrUnknownDepartment, func() { CreateService(cross(cur), "NEW_SVC", "NOWHERE") }},
		{admin, ErrDuplicateService, func() { CreateService(cross(cur), svcTranscript, deptRegistry) }},
		{admin, ErrUnchanged, func() { SetServiceActive(cross(cur), svcTranscript, true) }},
		{admin, ErrUnknownDepartment, func() { GrantServiceOfficer(cross(cur), frank, "NOWHERE") }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "short", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "cf-lower-case", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "-CF-LEADING", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "CF-TRAILING-", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "CF--DOUBLE", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "CF-REQ-0003\n", svcTranscript, good) }},
		{alice, ErrInvalidRequestID, func() { SubmitRequest(cross(cur), "JANE-DOE@UNI.EDU", svcTranscript, good) }},
		{alice, ErrInvalidCommitment, func() { SubmitRequest(cross(cur), "CF-REQ-0003", svcTranscript, "student number 123") }},
		{alice, ErrUnknownRequest, func() { CancelRequest(cross(cur), "CF-NOPE-0001", "") }},
		{alice, ErrInvalidCommitment, func() { CancelRequest(cross(cur), reqA, "short") }},
		{carol, ErrInvalidCommitment, func() { RejectRequest(cross(cur), reqA, "Rejected because...") }},
	}
	for i, a := range attempts {
		testing.SetRealm(testing.NewUserRealm(a.who))
		uassert.AbortsContains(t, cur, a.code, a.call, "attempt "+itoa(i))
	}
	// Queries reject bad pagination and return empty results for bad keys.
	uassert.PanicsContains(t, cur, ErrInvalidPagination, func() { ListAudit(0, 0) })
	uassert.PanicsContains(t, cur, ErrInvalidPagination, func() { ListAudit(-1, 10) })
	uassert.PanicsContains(t, cur, ErrInvalidPagination, func() { ListAudit(0, 51) })
	uassert.Equal(t, "null", GetRequest("bad id"))
	uassert.Equal(t, "null", GetDepartment("bad"))
	uassert.Equal(t, "[]", ListRequestsByDepartment("bad dept", 0, 10))
	uassert.Equal(t, accessUnregistered, GetAccessState(address("g1notanaddress")))
	// Render never echoes raw input.
	out := Render("request/<script>alert(1)</script>")
	uassert.False(t, contains(out, "<script>"), "path is sanitized")
	out = Render("account/[x](javascript:alert(1))")
	uassert.False(t, contains(out, "[x](javascript"), "path is sanitized")

	uassert.Equal(t, before, fingerprint())
}

func TestT34_PersistentStateIntegrity(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	submitAs(cur, bob, reqB)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	ApproveRequest(cross(cur), reqA, "")
	testing.SetRealm(testing.NewUserRealm(bob))
	CancelRequest(cross(cur), reqB, "")
	testing.SetRealm(testing.NewUserRealm(admin2))
	RegisterStaff(cross(cur), commit("admin2"))
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantInstitutionAdmin(cross(cur), admin2)
	SuspendAccount(cross(cur), dave, commit("s"))

	// A burst of calls that must all be refused (relayed through a realm, or
	// from a suspended account) changes nothing, even when a refusal happens
	// after some checks have passed.
	before := fingerprint()
	refused := 0
	for _, origin := range []address{mallory, pat, frank} {
		for _, call := range everyMutation(cur) {
			testing.SetRealm(testing.NewUserRealm(origin))
			testing.SetRealm(testing.NewCodeRealm(evilRealm))
			if revive(call) != nil {
				refused++
			}
		}
	}
	for _, call := range everyMutation(cur) {
		testing.SetRealm(testing.NewUserRealm(dave)) // suspended
		if revive(call) != nil {
			refused++
		}
	}
	uassert.Equal(t, 4*len(everyMutation(cur)), refused, "every call refused")
	uassert.Equal(t, before, fingerprint(), "refused calls are fully rolled back")

	// Invariants that must hold after any history.
	admins := 0
	accounts.Iterate("", "", func(_ string, v any) bool {
		a := v.(*account)
		if a.role == roleInstitutionAdmin && a.standing == standingActive {
			admins++
		}
		if a.role == roleServiceOfficer || a.role == roleDepartmentAdmin {
			uassert.True(t, departments.Has(a.department), "scoped roles name a real department")
		}
		if a.role != roleNone {
			uassert.Equal(t, "STAFF", a.category.String(), "only staff hold roles")
		}
		uassert.True(t, usedCommitments.Has(a.commitment) || a.addr == bootstrapAdmin, "commitment recorded")
		return false
	})
	uassert.Equal(t, admins, activeInstitutionAdmins)
	uassert.Equal(t, accounts.Size(), accountCount)
	uassert.Equal(t, requests.Size(), requestCount)
	histories := 0
	requests.Iterate("", "", func(id string, v any) bool {
		r := v.(*request)
		uassert.True(t, requestsByOwner.Has(r.owner.String()+"/"+id), "owner index")
		uassert.True(t, requestsByDepartment.Has(r.department+"/"+id), "department index")
		uassert.True(t, usedCommitments.Has(r.commitment), "commitment recorded")
		uassert.True(t, r.updatedSeq >= r.createdSeq && r.updatedSeq <= seq)
		uassert.Equal(t, r.createdSeq, r.history[0], "creation audited first")
		uassert.Equal(t, r.updatedSeq, r.history[len(r.history)-1], "last change audited last")
		for _, s := range r.history {
			uassert.Equal(t, id, getAuditEntry(s).subject, "history points at this request")
		}
		histories += len(r.history)
		return false
	})
	uassert.Equal(t, requestsByOwner.Size(), requestCount)
	uassert.Equal(t, requestsByDepartment.Size(), requestCount)
	uassert.Equal(t, int(seq), auditLog.Size())
	accounts.Iterate("", "", func(_ string, v any) bool {
		histories += len(v.(*account).history)
		return false
	})
	departments.Iterate("", "", func(_ string, v any) bool {
		histories += len(v.(*department).history)
		return false
	})
	services.Iterate("", "", func(_ string, v any) bool {
		histories += len(v.(*service).history)
		return false
	})
	uassert.Equal(t, int(seq), histories, "every entry is in exactly one subject history")
	uassert.True(t, VerifyAuditChain(1, int(seq)))

	// Tampering with any stored entry is detected by the chain check.
	e := getAuditEntry(5)
	saved := e.to
	e.to = "TAMPERED"
	uassert.False(t, VerifyAuditChain(1, int(seq)))
	e.to = saved
	uassert.True(t, VerifyAuditChain(1, int(seq)))
}
