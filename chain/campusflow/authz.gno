package campusflow

// Caller identity and authorization helpers (Part 2).
//
// The caller is ALWAYS cur.Previous().Address() of the live crossing frame:
//   - cur.IsCurrent() is checked first, as the Gno security guide requires
//     before any identity is read from a realm value;
//   - cur.Previous() must be an externally owned account (IsUser: a direct
//     MsgCall, or the user's own MsgRun). A call relayed through another realm
//     has that realm as Previous and is refused, so an intermediary realm can
//     neither act as itself nor impersonate the user who called it.
//
// unsafe.OriginCaller() is deliberately not used: it is the transaction
// signer even when an intermediate realm is the immediate caller (Gno's
// tx.origin), so trusting it would let any realm the user calls act on the
// user's behalf. With the IsUser() rule above, the immediate caller and the
// signer are the same account in every call this realm accepts.
//
// No function takes an address parameter as the caller's identity. Address
// parameters only ever name the TARGET of an administrative action.

// callerOf is called non-crossing (callerOf(cur)) from exported crossing
// functions, so cur is that function's own frame and Previous() is its caller.
func callerOf(cur realm) address {
	if !cur.IsCurrent() {
		fail(ErrUnauthorized, "realm token is not the live caller")
	}
	prev := cur.Previous()
	if !prev.IsUser() {
		fail(ErrUserOnly, "only externally owned accounts may call this function")
	}
	return prev.Address()
}

func getAccount(addr address) *account {
	v := accounts.Get(addr.String())
	if v == nil {
		return nil
	}
	return v.(*account)
}

// mustActiveAccount returns the caller's account, refusing unregistered and
// suspended accounts.
func mustActiveAccount(addr address) *account {
	acc := getAccount(addr)
	if acc == nil {
		fail(ErrNotRegistered, "account is not registered")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "account is suspended")
	}
	return acc
}

func mustInstitutionAdmin(addr address) *account {
	acc := getAccount(addr)
	if acc == nil || acc.role != roleInstitutionAdmin {
		fail(ErrUnauthorized, "institution administrator role required")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "account is suspended")
	}
	return acc
}

// mustDepartmentManager: an active institution admin, or an active department
// admin of exactly this department.
func mustDepartmentManager(addr address, dept string) *account {
	acc := getAccount(addr)
	if acc == nil {
		fail(ErrUnauthorized, "administrator role required")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "account is suspended")
	}
	if acc.role == roleInstitutionAdmin {
		return acc
	}
	if acc.role == roleDepartmentAdmin {
		if acc.department != dept {
			fail(ErrOutOfScope, "department administrator of another department")
		}
		return acc
	}
	fail(ErrUnauthorized, "administrator role required")
	return nil
}

// mustRequestHandler: an active service officer or department admin of the
// request's department. A service officer must also be the assignee when the
// request has one. Institution admins are deliberately not handlers: request
// decisions belong to the department that owns the service.
func mustRequestHandler(addr address, req *request) *account {
	acc := getAccount(addr)
	if acc == nil || (acc.role != roleServiceOfficer && acc.role != roleDepartmentAdmin) {
		fail(ErrUnauthorized, "service officer or department administrator role required")
	}
	if acc.standing == standingSuspended {
		fail(ErrSuspended, "account is suspended")
	}
	if acc.department != req.department {
		fail(ErrOutOfScope, "request belongs to another department")
	}
	if acc.role == roleServiceOfficer && req.assignee != "" && req.assignee != addr {
		fail(ErrNotAssignee, "request is assigned to another officer")
	}
	if req.owner == addr {
		fail(ErrSelfAction, "cannot handle your own request")
	}
	return acc
}

func mustNotSelf(caller, target address) {
	if caller == target {
		fail(ErrSelfAction, "cannot perform this action on your own account")
	}
}

func mustActiveDepartment(code string) *department {
	v := departments.Get(code)
	if v == nil {
		fail(ErrUnknownDepartment, "department does not exist")
	}
	d := v.(*department)
	if !d.active {
		fail(ErrDepartmentInactive, "department is inactive")
	}
	return d
}
