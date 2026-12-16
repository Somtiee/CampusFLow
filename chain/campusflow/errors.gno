package campusflow

// Every refusal panics with "campusflow: <CODE>: <detail>". A panic aborts
// the whole transaction, so nothing is half-written. The frontend maps CODE;
// the detail is for humans and may change.
const (
	ErrUserOnly            = "ERR_USER_ONLY"
	ErrUnauthorized        = "ERR_UNAUTHORIZED"
	ErrSelfAction          = "ERR_SELF_ACTION"
	ErrSuspended           = "ERR_SUSPENDED"
	ErrNotRegistered       = "ERR_NOT_REGISTERED"
	ErrAlreadyRegistered   = "ERR_ALREADY_REGISTERED"
	ErrInvalidState        = "ERR_INVALID_STATE"
	ErrWrongCategory       = "ERR_WRONG_CATEGORY"
	ErrInvalidRoleChange   = "ERR_INVALID_ROLE_CHANGE"
	ErrLastAdmin           = "ERR_LAST_ADMIN"
	ErrInvalidAddress      = "ERR_INVALID_ADDRESS"
	ErrInvalidCommitment   = "ERR_INVALID_COMMITMENT"
	ErrCommitmentRequired  = "ERR_COMMITMENT_REQUIRED"
	ErrDuplicateCommitment = "ERR_DUPLICATE_COMMITMENT"
	ErrInvalidCode         = "ERR_INVALID_CODE"
	ErrUnknownDepartment   = "ERR_UNKNOWN_DEPARTMENT"
	ErrDepartmentInactive  = "ERR_DEPARTMENT_INACTIVE"
	ErrDuplicateDepartment = "ERR_DUPLICATE_DEPARTMENT"
	ErrUnknownService      = "ERR_UNKNOWN_SERVICE"
	ErrServiceInactive     = "ERR_SERVICE_INACTIVE"
	ErrDuplicateService    = "ERR_DUPLICATE_SERVICE"
	ErrNotVerifiedStudent  = "ERR_NOT_VERIFIED_STUDENT"
	ErrInvalidRequestID    = "ERR_INVALID_REQUEST_ID"
	ErrDuplicateRequest    = "ERR_DUPLICATE_REQUEST"
	ErrUnknownRequest      = "ERR_UNKNOWN_REQUEST"
	ErrNotOwner            = "ERR_NOT_OWNER"
	ErrOutOfScope          = "ERR_OUT_OF_SCOPE"
	ErrNotAssignee         = "ERR_NOT_ASSIGNEE"
	ErrInvalidTransition   = "ERR_INVALID_TRANSITION"
	ErrTerminalState       = "ERR_TERMINAL_STATE"
	ErrCancellationRefused = "ERR_CANCELLATION_REFUSED"
	ErrInvalidPagination   = "ERR_INVALID_PAGINATION"
	ErrUnchanged           = "ERR_UNCHANGED"
)

func fail(code, detail string) {
	panic("campusflow: " + code + ": " + detail)
}
