package campusflow

// Account categories: the pathway an account registered through.
type category uint8

const (
	categoryStudent category = 1
	categoryStaff   category = 2
)

func (c category) String() string {
	switch c {
	case categoryStudent:
		return "STUDENT"
	case categoryStaff:
		return "STAFF"
	}
	return "UNKNOWN"
}

type verification uint8

const (
	verificationPending   verification = 1
	verificationVerified  verification = 2
	verificationRejected  verification = 3
	verificationWithdrawn verification = 4
)

func (v verification) String() string {
	switch v {
	case verificationPending:
		return "PENDING_VERIFICATION"
	case verificationVerified:
		return "VERIFIED"
	case verificationRejected:
		return "REJECTED"
	case verificationWithdrawn:
		return "WITHDRAWN"
	}
	return "UNKNOWN"
}

type role uint8

const (
	roleNone             role = 0
	roleServiceOfficer   role = 1
	roleDepartmentAdmin  role = 2
	roleInstitutionAdmin role = 3
)

func (r role) String() string {
	switch r {
	case roleNone:
		return "NONE"
	case roleServiceOfficer:
		return "SERVICE_OFFICER"
	case roleDepartmentAdmin:
		return "DEPARTMENT_ADMIN"
	case roleInstitutionAdmin:
		return "INSTITUTION_ADMIN"
	}
	return "UNKNOWN"
}

type standing uint8

const (
	standingActive    standing = 1
	standingSuspended standing = 2
)

func (s standing) String() string {
	if s == standingSuspended {
		return "SUSPENDED"
	}
	return "ACTIVE"
}

// Request statuses (Part 4).
type status uint8

const (
	statusSubmitted          status = 1
	statusUnderReview        status = 2
	statusNeedsInformation   status = 3
	statusApproved           status = 4
	statusReadyForCollection status = 5
	statusCompleted          status = 6
	statusRejected           status = 7
	statusCancelled          status = 8
)

func (s status) String() string {
	switch s {
	case statusSubmitted:
		return "SUBMITTED"
	case statusUnderReview:
		return "UNDER_REVIEW"
	case statusNeedsInformation:
		return "NEEDS_INFORMATION"
	case statusApproved:
		return "APPROVED"
	case statusReadyForCollection:
		return "READY_FOR_COLLECTION"
	case statusCompleted:
		return "COMPLETED"
	case statusRejected:
		return "REJECTED"
	case statusCancelled:
		return "CANCELLED"
	}
	return "UNKNOWN"
}

func (s status) terminal() bool {
	return s == statusCompleted || s == statusRejected || s == statusCancelled
}

// Derived access states, returned by GetAccessState. The frontend's
// CONNECTED state corresponds to UNREGISTERED, VERIFICATION_REJECTED,
// REGISTRATION_WITHDRAWN and ROLE_REVOKED.
const (
	accessUnregistered     = "UNREGISTERED"
	accessPending          = "PENDING_VERIFICATION"
	accessRejected         = "VERIFICATION_REJECTED"
	accessWithdrawn        = "REGISTRATION_WITHDRAWN"
	accessVerifiedStudent  = "VERIFIED_STUDENT"
	accessServiceOfficer   = "SERVICE_OFFICER"
	accessDepartmentAdmin  = "DEPARTMENT_ADMIN"
	accessInstitutionAdmin = "INSTITUTION_ADMIN"
	accessRoleRevoked      = "ROLE_REVOKED"
	accessSuspended        = "SUSPENDED"
)

// account holds only non-sensitive identity state (Part 1).
type account struct {
	addr          address
	category      category
	verification  verification
	role          role
	department    string // scope for SERVICE_OFFICER and DEPARTMENT_ADMIN
	standing      standing
	roleRevoked   bool   // the most recent role was revoked (history in audit)
	commitment    string // commitment to the private verification record
	registeredSeq uint64
	updatedSeq    uint64
	history       []uint64 // audit sequences about this account, oldest first
}

func (a *account) accessState() string {
	if a.standing == standingSuspended {
		return accessSuspended
	}
	switch a.role {
	case roleInstitutionAdmin:
		return accessInstitutionAdmin
	case roleDepartmentAdmin:
		return accessDepartmentAdmin
	case roleServiceOfficer:
		return accessServiceOfficer
	}
	switch a.verification {
	case verificationPending:
		return accessPending
	case verificationRejected:
		return accessRejected
	case verificationWithdrawn:
		return accessWithdrawn
	case verificationVerified:
		if a.category == categoryStudent {
			return accessVerifiedStudent
		}
		if a.roleRevoked {
			return accessRoleRevoked
		}
	}
	return accessUnregistered
}

type department struct {
	code       string
	active     bool
	createdSeq uint64
	updatedSeq uint64
	history    []uint64
}

type service struct {
	code       string
	department string
	active     bool
	createdSeq uint64
	updatedSeq uint64
	history    []uint64
}

// request holds the public, non-sensitive part of a service request (Part 3).
type request struct {
	id         string // opaque reference created by the frontend
	owner      address
	service    string
	department string // copied from the service at submission; fixes the scope
	commitment string // commitment to the current private payload
	status     status
	assignee   address // optional officer assigned by a department admin
	revision   int     // 1 at submission, +1 per resubmission
	createdSeq uint64
	updatedSeq uint64
	history    []uint64 // audit sequences about this request, oldest first
}

// Audit kinds and actions.
const (
	kindIdentity = "IDENTITY"
	kindConfig   = "CONFIG"
	kindRequest  = "REQUEST"

	actionBootstrapAdmin       = "BOOTSTRAP_ADMIN"
	actionRegisterStudent      = "REGISTER_STUDENT"
	actionRegisterStaff        = "REGISTER_STAFF"
	actionWithdrawRegistration = "WITHDRAW_REGISTRATION"
	actionVerifyStudent        = "VERIFY_STUDENT"
	actionRejectRegistration   = "REJECT_REGISTRATION"
	actionGrantOfficer         = "GRANT_SERVICE_OFFICER"
	actionGrantDepartmentAdmin = "GRANT_DEPARTMENT_ADMIN"
	actionGrantInstitution     = "GRANT_INSTITUTION_ADMIN"
	actionRevokeRole           = "REVOKE_ROLE"
	actionSuspend              = "SUSPEND_ACCOUNT"
	actionReactivate           = "REACTIVATE_ACCOUNT"

	actionCreateDepartment = "CREATE_DEPARTMENT"
	actionSetDepartment    = "SET_DEPARTMENT_ACTIVE"
	actionCreateService    = "CREATE_SERVICE"
	actionSetService       = "SET_SERVICE_ACTIVE"

	actionSubmit      = "SUBMIT"
	actionStartReview = "START_REVIEW"
	actionRequestInfo = "REQUEST_INFORMATION"
	actionResubmit    = "RESUBMIT"
	actionApprove     = "APPROVE"
	actionReject      = "REJECT"
	actionMarkReady   = "MARK_READY_FOR_COLLECTION"
	actionComplete    = "COMPLETE"
	actionCancel      = "CANCEL"
	actionAssign      = "ASSIGN"
	actionUnassign    = "UNASSIGN"
)

// auditEntry is one immutable record (Part 5). Entries are only ever added.
type auditEntry struct {
	seq        uint64
	height     int64
	kind       string
	subject    string // request ID, account address or department/service code
	action     string // transition type
	from       string // previous state
	to         string // new state
	actor      address
	commitment string // request content, justification or reason commitment
	// target is the wallet an administrative action names when it is not the
	// subject: the officer of an ASSIGN, the previous assignee of an UNASSIGN.
	// Empty for every other action (and for every entry written before it
	// existed), in which case it is not part of the hash.
	target   address
	prevHash string
	hash     string
}
