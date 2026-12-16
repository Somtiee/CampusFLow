package campusflow

// Identity registry and role authorization (Part 1, Part 7).

// RegisterStudent registers the caller as a student applicant
// (PENDING_VERIFICATION). commitment is the SHA-256 commitment to the private
// verification record held off-chain. An account whose earlier registration
// was rejected or withdrawn may register again with a new commitment.
func RegisterStudent(cur realm, commitment string) {
	caller := callerOf(cur)
	register(caller, categoryStudent, commitment, actionRegisterStudent)
}

// RegisterStaff registers the caller as a staff applicant
// (PENDING_VERIFICATION). Registration grants no role: only an administrator
// can, through the Grant* functions.
func RegisterStaff(cur realm, commitment string) {
	caller := callerOf(cur)
	register(caller, categoryStaff, commitment, actionRegisterStaff)
}

func register(caller address, cat category, commitment, action string) {
	mustCommitment(commitment)
	mustUnusedCommitment(commitment)

	acc := getAccount(caller)
	from := accessUnregistered
	if acc != nil {
		if acc.standing == standingSuspended {
			fail(ErrSuspended, "account is suspended")
		}
		if acc.verification != verificationRejected && acc.verification != verificationWithdrawn {
			fail(ErrAlreadyRegistered, "account is already registered")
		}
		from = acc.accessState()
	}

	s := nextSeq()
	if acc == nil {
		acc = &account{addr: caller, registeredSeq: s, standing: standingActive}
		accounts.Set(caller.String(), acc)
		accountCount++
	}
	acc.category = cat
	acc.verification = verificationPending
	acc.role = roleNone
	acc.department = ""
	acc.roleRevoked = false
	acc.commitment = commitment
	acc.updatedSeq = s
	usedCommitments.Set(commitment, caller.String())
	appendAudit(&acc.history, s, kindIdentity, caller.String(), action, from, acc.accessState(), caller, commitment)
}

// WithdrawRegistration withdraws the caller's own pending registration.
func WithdrawRegistration(cur realm) {
	caller := callerOf(cur)
	acc := mustActiveAccount(caller)
	if acc.verification != verificationPending {
		fail(ErrInvalidState, "only a pending registration can be withdrawn")
	}
	from := acc.accessState()
	s := nextSeq()
	acc.verification = verificationWithdrawn
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, caller.String(), actionWithdrawRegistration, from, acc.accessState(), caller, "")
}

// VerifyStudent marks a pending student as VERIFIED_STUDENT. Institution
// administrators only; nobody can verify themselves.
func VerifyStudent(cur realm, student address) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustAddress(student)
	mustNotSelf(caller, student)
	acc := mustActiveAccount(student)
	if acc.category != categoryStudent {
		fail(ErrWrongCategory, "account did not register as a student")
	}
	if acc.verification != verificationPending {
		fail(ErrInvalidState, "student is not pending verification")
	}
	from := acc.accessState()
	s := nextSeq()
	acc.verification = verificationVerified
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, student.String(), actionVerifyStudent, from, acc.accessState(), caller, "")
}

// RejectRegistration rejects a pending student or staff registration.
// reasonCommitment commits to the private reason. Institution administrators only.
func RejectRegistration(cur realm, applicant address, reasonCommitment string) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustAddress(applicant)
	mustNotSelf(caller, applicant)
	mustCommitment(reasonCommitment)
	acc := mustActiveAccount(applicant)
	if acc.verification != verificationPending {
		fail(ErrInvalidState, "registration is not pending")
	}
	from := acc.accessState()
	s := nextSeq()
	acc.verification = verificationRejected
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, applicant.String(), actionRejectRegistration, from, acc.accessState(), caller, reasonCommitment)
}

// GrantServiceOfficer makes a registered staff account a SERVICE_OFFICER of
// department. Allowed for institution administrators and for the department
// administrator of that department. The account must hold no role.
func GrantServiceOfficer(cur realm, staff address, dept string) {
	caller := callerOf(cur)
	mustCode(dept)
	mustDepartmentManager(caller, dept)
	mustActiveDepartment(dept)
	acc := mustGrantTarget(caller, staff)
	if acc.role != roleNone {
		fail(ErrInvalidRoleChange, "account already holds a role; revoke it first")
	}
	grantRole(caller, acc, roleServiceOfficer, dept, actionGrantOfficer)
}

// GrantDepartmentAdmin makes a registered staff account the DEPARTMENT_ADMIN
// of department, or promotes a SERVICE_OFFICER. Institution administrators only.
func GrantDepartmentAdmin(cur realm, staff address, dept string) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustCode(dept)
	mustActiveDepartment(dept)
	acc := mustGrantTarget(caller, staff)
	if acc.role != roleNone && acc.role != roleServiceOfficer {
		fail(ErrInvalidRoleChange, "only an account without a role or a service officer can be made department administrator")
	}
	grantRole(caller, acc, roleDepartmentAdmin, dept, actionGrantDepartmentAdmin)
}

// GrantInstitutionAdmin makes a registered staff account an
// INSTITUTION_ADMIN. Institution administrators only.
func GrantInstitutionAdmin(cur realm, staff address) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	acc := mustGrantTarget(caller, staff)
	if acc.role == roleInstitutionAdmin {
		fail(ErrInvalidRoleChange, "account is already an institution administrator")
	}
	grantRole(caller, acc, roleInstitutionAdmin, "", actionGrantInstitution)
}

// mustGrantTarget: an active, staff-category account that is not the caller.
// Students can never receive staff roles, so nobody can review requests they
// could also submit.
func mustGrantTarget(caller, target address) *account {
	mustAddress(target)
	mustNotSelf(caller, target)
	acc := mustActiveAccount(target)
	if acc.category != categoryStaff {
		fail(ErrWrongCategory, "only staff accounts can hold staff roles")
	}
	if acc.verification != verificationPending && acc.verification != verificationVerified {
		fail(ErrInvalidState, "registration was rejected or withdrawn")
	}
	return acc
}

func grantRole(caller address, acc *account, r role, dept, action string) {
	from := acc.accessState()
	s := nextSeq()
	if r == roleInstitutionAdmin {
		activeInstitutionAdmins++
	}
	acc.role = r
	acc.department = dept
	acc.verification = verificationVerified
	acc.roleRevoked = false
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, acc.addr.String(), action, from, acc.accessState(), caller, "")
}

// RevokeRole removes the staff role held by account. Institution
// administrators may revoke any role but their own; a department administrator
// may revoke service officers of their own department. The account and its
// history remain; the role can be granted again later.
func RevokeRole(cur realm, staff address, reasonCommitment string) {
	caller := callerOf(cur)
	mustAddress(staff)
	mustNotSelf(caller, staff)
	mustOptionalCommitment(reasonCommitment)
	acc := getAccount(staff)
	if acc == nil {
		fail(ErrNotRegistered, "account is not registered")
	}
	if acc.role == roleNone {
		fail(ErrInvalidRoleChange, "account holds no role")
	}
	if acc.role == roleServiceOfficer {
		mustDepartmentManager(caller, acc.department)
	} else {
		mustInstitutionAdmin(caller)
	}
	if acc.role == roleInstitutionAdmin && acc.standing == standingActive {
		if activeInstitutionAdmins <= 1 {
			fail(ErrLastAdmin, "cannot remove the last active institution administrator")
		}
		activeInstitutionAdmins--
	}
	from := acc.accessState()
	s := nextSeq()
	acc.role = roleNone
	acc.department = ""
	acc.roleRevoked = true
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, staff.String(), actionRevokeRole, from, acc.accessState(), caller, reasonCommitment)
}

// SuspendAccount suspends any other account. A suspended account keeps its
// role and history but can do nothing until reactivated. Institution
// administrators only.
func SuspendAccount(cur realm, target address, reasonCommitment string) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustAddress(target)
	mustNotSelf(caller, target)
	mustCommitment(reasonCommitment)
	acc := getAccount(target)
	if acc == nil {
		fail(ErrNotRegistered, "account is not registered")
	}
	if acc.standing == standingSuspended {
		fail(ErrUnchanged, "account is already suspended")
	}
	if acc.role == roleInstitutionAdmin {
		if activeInstitutionAdmins <= 1 {
			fail(ErrLastAdmin, "cannot suspend the last active institution administrator")
		}
		activeInstitutionAdmins--
	}
	from := acc.accessState()
	s := nextSeq()
	acc.standing = standingSuspended
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, target.String(), actionSuspend, from, acc.accessState(), caller, reasonCommitment)
}

// ReactivateAccount lifts a suspension. Institution administrators only.
func ReactivateAccount(cur realm, target address) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustAddress(target)
	mustNotSelf(caller, target)
	acc := getAccount(target)
	if acc == nil {
		fail(ErrNotRegistered, "account is not registered")
	}
	if acc.standing != standingSuspended {
		fail(ErrUnchanged, "account is not suspended")
	}
	if acc.role == roleInstitutionAdmin {
		activeInstitutionAdmins++
	}
	from := acc.accessState()
	s := nextSeq()
	acc.standing = standingActive
	acc.updatedSeq = s
	appendAudit(&acc.history, s, kindIdentity, target.String(), actionReactivate, from, acc.accessState(), caller, "")
}
