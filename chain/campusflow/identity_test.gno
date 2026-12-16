package campusflow

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Identity tests 1-9 (Prompt 03, Part 9).

func TestT01_ValidPendingStudentRegistration(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	RegisterStudent(cross(cur), commit("alice"))

	acc := getAccount(alice)
	uassert.True(t, acc != nil, "account created")
	uassert.Equal(t, "STUDENT", acc.category.String())
	uassert.Equal(t, accessPending, GetAccessState(alice))
	uassert.Equal(t, "NONE", acc.role.String())
	uassert.Equal(t, commit("alice"), acc.commitment)
	uassert.Equal(t, uint64(2), acc.registeredSeq, "seq 1 is the bootstrap admin")
	uassert.Equal(t, 2, accountCount)
	// Only non-sensitive fields are exposed.
	uassert.Equal(t, `{"address":"`+alice.String()+`","category":"STUDENT","verification":"PENDING_VERIFICATION","role":"NONE","department":"","standing":"ACTIVE","roleRevoked":false,"accessState":"PENDING_VERIFICATION","commitment":"`+commit("alice")+`","registeredSeq":2,"updatedSeq":2}`, GetAccount(alice))
}

func TestT02_DuplicateWalletRegistration(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	RegisterStudent(cross(cur), commit("alice-1"))
	uassert.AbortsContains(t, cur, ErrAlreadyRegistered, func() {
		RegisterStudent(cross(cur), commit("alice-2"))
	})
	uassert.AbortsContains(t, cur, ErrAlreadyRegistered, func() {
		RegisterStaff(cross(cur), commit("alice-3"))
	})
	// The same commitment cannot be reused by another wallet either.
	testing.SetRealm(testing.NewUserRealm(bob))
	uassert.AbortsContains(t, cur, ErrDuplicateCommitment, func() {
		RegisterStudent(cross(cur), commit("alice-1"))
	})
	// The bootstrap admin is already registered.
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrAlreadyRegistered, func() {
		RegisterStudent(cross(cur), commit("admin"))
	})
	uassert.Equal(t, 2, accountCount)
}

func TestT03_StudentVerificationByAuthorizedAdmin(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	RegisterStudent(cross(cur), commit("alice"))
	testing.SetRealm(testing.NewUserRealm(admin))
	VerifyStudent(cross(cur), alice)
	uassert.Equal(t, accessVerifiedStudent, GetAccessState(alice))

	e := lastAudit()
	uassert.Equal(t, actionVerifyStudent, e.action)
	uassert.Equal(t, accessPending, e.from)
	uassert.Equal(t, accessVerifiedStudent, e.to)
	uassert.Equal(t, admin, e.actor)

	// Verifying twice is refused.
	uassert.AbortsContains(t, cur, ErrInvalidState, func() { VerifyStudent(cross(cur), alice) })
}

func TestT04_StudentCannotVerifyThemselves(cur realm, t *testing.T) {
	resetState()
	testing.SetRealm(testing.NewUserRealm(alice))
	RegisterStudent(cross(cur), commit("alice"))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { VerifyStudent(cross(cur), alice) })

	// Nor can another student, a service officer or a department admin.
	setupInstitution(cur)
	for _, who := range []address{bob, carol, erin} {
		testing.SetRealm(testing.NewUserRealm(who))
		uassert.AbortsContains(t, cur, ErrUnauthorized, func() { VerifyStudent(cross(cur), pat) })
	}
	uassert.Equal(t, accessPending, GetAccessState(pat))
}

func TestT05_StaffSelfAssignmentAttempt(cur realm, t *testing.T) {
	setupInstitution(cur)
	// A staff applicant cannot grant itself any role.
	testing.SetRealm(testing.NewUserRealm(frank))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantServiceOfficer(cross(cur), frank, deptRegistry) })
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantDepartmentAdmin(cross(cur), frank, deptRegistry) })
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), frank) })
	// An officer cannot promote itself.
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantDepartmentAdmin(cross(cur), carol, deptRegistry) })
	// A department admin cannot re-grant itself, even within its department.
	testing.SetRealm(testing.NewUserRealm(erin))
	uassert.AbortsContains(t, cur, ErrSelfAction, func() { GrantServiceOfficer(cross(cur), erin, deptRegistry) })
	// An institution admin cannot change its own role either.
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrSelfAction, func() { GrantInstitutionAdmin(cross(cur), admin) })
	uassert.AbortsContains(t, cur, ErrSelfAction, func() { RevokeRole(cross(cur), admin, "") })

	uassert.Equal(t, accessPending, GetAccessState(frank))
	uassert.Equal(t, accessServiceOfficer, GetAccessState(carol))
}

func TestT06_ValidStaffRoleAssignment(cur realm, t *testing.T) {
	setupInstitution(cur)
	uassert.Equal(t, accessServiceOfficer, GetAccessState(carol))
	uassert.Equal(t, accessDepartmentAdmin, GetAccessState(erin))
	uassert.Equal(t, deptRegistry, getAccount(carol).department)

	// A department admin can appoint officers in its own department.
	testing.SetRealm(testing.NewUserRealm(erin))
	GrantServiceOfficer(cross(cur), frank, deptRegistry)
	uassert.Equal(t, accessServiceOfficer, GetAccessState(frank))
	e := lastAudit()
	uassert.Equal(t, actionGrantOfficer, e.action)
	uassert.Equal(t, erin, e.actor)
	uassert.Equal(t, accessPending, e.from)

	// An institution admin can promote an officer and appoint another admin.
	testing.SetRealm(testing.NewUserRealm(admin2))
	RegisterStaff(cross(cur), commit("admin2"))
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantDepartmentAdmin(cross(cur), dave, deptFinance)
	uassert.Equal(t, accessDepartmentAdmin, GetAccessState(dave))
	GrantInstitutionAdmin(cross(cur), admin2)
	uassert.Equal(t, accessInstitutionAdmin, GetAccessState(admin2))
	uassert.Equal(t, 2, activeInstitutionAdmins)
}

func TestT07_InvalidAdminRoleEscalation(cur realm, t *testing.T) {
	setupInstitution(cur)
	// A department admin cannot appoint department or institution admins.
	testing.SetRealm(testing.NewUserRealm(erin))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantDepartmentAdmin(cross(cur), frank, deptRegistry) })
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), frank) })
	// ...nor appoint officers outside its department.
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { GrantServiceOfficer(cross(cur), frank, deptFinance) })
	// ...nor revoke a role outside its scope.
	uassert.AbortsContains(t, cur, ErrOutOfScope, func() { RevokeRole(cross(cur), dave, "") })
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { RevokeRole(cross(cur), admin, "") })
	// Students can never hold staff roles, even when an admin tries.
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrWrongCategory, func() { GrantServiceOfficer(cross(cur), alice, deptRegistry) })
	uassert.AbortsContains(t, cur, ErrWrongCategory, func() { GrantInstitutionAdmin(cross(cur), alice) })
	// Holding a role means revoke first, not silent replacement.
	uassert.AbortsContains(t, cur, ErrInvalidRoleChange, func() { GrantServiceOfficer(cross(cur), carol, deptFinance) })

	uassert.Equal(t, accessPending, GetAccessState(frank))
	uassert.Equal(t, accessVerifiedStudent, GetAccessState(alice))
	uassert.Equal(t, 1, activeInstitutionAdmins)
}

func TestT08_RoleRevocation(cur realm, t *testing.T) {
	setupInstitution(cur)
	before := seq

	// Department admin revokes an officer of its own department.
	testing.SetRealm(testing.NewUserRealm(erin))
	RevokeRole(cross(cur), carol, commit("reason:carol"))
	uassert.Equal(t, accessRoleRevoked, GetAccessState(carol))
	acc := getAccount(carol)
	uassert.True(t, acc.roleRevoked)
	uassert.Equal(t, "", acc.department)

	// History is kept: the grant and the revocation are both in the log.
	h := GetAccountHistory(carol, 0, 50)
	uassert.True(t, contains(h, `"action":"GRANT_SERVICE_OFFICER"`), "grant kept")
	uassert.True(t, contains(h, `"action":"REVOKE_ROLE"`), "revocation recorded")
	uassert.Equal(t, before+1, seq)

	// The revoked officer can no longer act.
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { StartReview(cross(cur), reqA) })

	// A role can be granted again later.
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantServiceOfficer(cross(cur), carol, deptRegistry)
	uassert.Equal(t, accessServiceOfficer, GetAccessState(carol))
	uassert.False(t, getAccount(carol).roleRevoked)

	// Revoking a department admin needs an institution admin.
	RevokeRole(cross(cur), erin, "")
	uassert.Equal(t, accessRoleRevoked, GetAccessState(erin))
	uassert.AbortsContains(t, cur, ErrInvalidRoleChange, func() { RevokeRole(cross(cur), erin, "") })
}

func TestT09_SuspendedAccountOperations(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)

	testing.SetRealm(testing.NewUserRealm(admin))
	SuspendAccount(cross(cur), alice, commit("suspend:alice"))
	SuspendAccount(cross(cur), carol, commit("suspend:carol"))
	uassert.Equal(t, accessSuspended, GetAccessState(alice))
	uassert.Equal(t, accessSuspended, GetAccessState(carol))

	// A suspended student can do nothing.
	testing.SetRealm(testing.NewUserRealm(alice))
	uassert.AbortsContains(t, cur, ErrSuspended, func() { SubmitRequest(cross(cur), reqB, svcTranscript, commit("b")) })
	uassert.AbortsContains(t, cur, ErrSuspended, func() { CancelRequest(cross(cur), reqA, "") })
	uassert.AbortsContains(t, cur, ErrSuspended, func() { RegisterStudent(cross(cur), commit("again")) })
	// A suspended officer keeps its role on record but cannot use it.
	testing.SetRealm(testing.NewUserRealm(carol))
	uassert.AbortsContains(t, cur, ErrSuspended, func() { StartReview(cross(cur), reqA) })
	uassert.Equal(t, "SERVICE_OFFICER", getAccount(carol).role.String())
	// Suspension needs an institution admin, a reason, and another account.
	testing.SetRealm(testing.NewUserRealm(erin))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { SuspendAccount(cross(cur), bob, commit("x")) })
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrCommitmentRequired, func() { SuspendAccount(cross(cur), bob, "") })
	uassert.AbortsContains(t, cur, ErrSelfAction, func() { SuspendAccount(cross(cur), admin, commit("self")) })
	uassert.AbortsContains(t, cur, ErrUnchanged, func() { SuspendAccount(cross(cur), alice, commit("again")) })

	// Reactivation restores the previous access.
	ReactivateAccount(cross(cur), carol)
	uassert.Equal(t, accessServiceOfficer, GetAccessState(carol))
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	uassert.Equal(t, "UNDER_REVIEW", mustRequest(reqA).status.String())
}

func TestIdentity_RejectWithdrawAndReregister(cur realm, t *testing.T) {
	setupInstitution(cur)
	testing.SetRealm(testing.NewUserRealm(admin))
	RejectRegistration(cross(cur), pat, commit("reject:pat"))
	uassert.Equal(t, accessRejected, GetAccessState(pat))
	testing.SetRealm(testing.NewUserRealm(pat))
	RegisterStudent(cross(cur), commit("pat-second"))
	uassert.Equal(t, accessPending, GetAccessState(pat))
	WithdrawRegistration(cross(cur))
	uassert.Equal(t, accessWithdrawn, GetAccessState(pat))
	uassert.AbortsContains(t, cur, ErrInvalidState, func() { WithdrawRegistration(cross(cur)) })
	// A rejected or withdrawn account cannot be granted a staff role.
	testing.SetRealm(testing.NewUserRealm(frank))
	WithdrawRegistration(cross(cur))
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrInvalidState, func() { GrantServiceOfficer(cross(cur), frank, deptRegistry) })
	uassert.AbortsContains(t, cur, ErrInvalidState, func() { RejectRegistration(cross(cur), frank, commit("r")) })
}

func TestIdentity_LastAdminInvariant(cur realm, t *testing.T) {
	setupInstitution(cur)
	testing.SetRealm(testing.NewUserRealm(admin2))
	RegisterStaff(cross(cur), commit("admin2"))
	testing.SetRealm(testing.NewUserRealm(admin))
	GrantInstitutionAdmin(cross(cur), admin2)
	uassert.Equal(t, 2, activeInstitutionAdmins)

	// admin2 suspends admin: one active admin remains (admin2).
	testing.SetRealm(testing.NewUserRealm(admin2))
	SuspendAccount(cross(cur), admin, commit("suspend:admin"))
	uassert.Equal(t, 1, activeInstitutionAdmins)
	// The suspended admin cannot act, so the remaining one can never be removed.
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, ErrSuspended, func() { RevokeRole(cross(cur), admin2, "") })
	uassert.AbortsContains(t, cur, ErrSuspended, func() { SuspendAccount(cross(cur), admin2, commit("x")) })
	// Revoking the suspended admin's role does not change the active count.
	testing.SetRealm(testing.NewUserRealm(admin2))
	RevokeRole(cross(cur), admin, "")
	uassert.Equal(t, 1, activeInstitutionAdmins)
	ReactivateAccount(cross(cur), admin)
	uassert.Equal(t, accessRoleRevoked, GetAccessState(admin))
	uassert.Equal(t, 1, activeInstitutionAdmins)
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
