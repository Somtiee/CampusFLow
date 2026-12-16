package campusflow

// Institutional configuration: departments and the services they offer.
// Codes are short public identifiers (e.g. REGISTRY, TRANSCRIPT_REQUEST);
// display names and descriptions live off-chain.

// CreateDepartment adds an active department. Institution administrators only.
func CreateDepartment(cur realm, code string) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustCode(code)
	if departments.Has(code) {
		fail(ErrDuplicateDepartment, "department already exists")
	}
	s := nextSeq()
	d := &department{code: code, active: true, createdSeq: s, updatedSeq: s}
	departments.Set(code, d)
	appendAudit(&d.history, s, kindConfig, code, actionCreateDepartment, "", "ACTIVE", caller, "")
}

// SetDepartmentActive activates or deactivates a department. An inactive
// department accepts no new requests and no new role grants; requests already
// in progress continue. Institution administrators only.
func SetDepartmentActive(cur realm, code string, active bool) {
	caller := callerOf(cur)
	mustInstitutionAdmin(caller)
	mustCode(code)
	v := departments.Get(code)
	if v == nil {
		fail(ErrUnknownDepartment, "department does not exist")
	}
	d := v.(*department)
	if d.active == active {
		fail(ErrUnchanged, "department already has that state")
	}
	s := nextSeq()
	d.active = active
	d.updatedSeq = s
	appendAudit(&d.history, s, kindConfig, code, actionSetDepartment, activeLabel(!active), activeLabel(active), caller, "")
}

// CreateService adds an active service to a department. Institution
// administrators, or the department administrator of that department.
func CreateService(cur realm, code, dept string) {
	caller := callerOf(cur)
	mustCode(code)
	mustCode(dept)
	mustDepartmentManager(caller, dept)
	mustActiveDepartment(dept)
	if services.Has(code) {
		fail(ErrDuplicateService, "service already exists")
	}
	s := nextSeq()
	svc := &service{code: code, department: dept, active: true, createdSeq: s, updatedSeq: s}
	services.Set(code, svc)
	appendAudit(&svc.history, s, kindConfig, code, actionCreateService, "", "ACTIVE", caller, "")
}

// SetServiceActive activates or deactivates a service. Institution
// administrators, or the department administrator of the service's department.
func SetServiceActive(cur realm, code string, active bool) {
	caller := callerOf(cur)
	mustCode(code)
	v := services.Get(code)
	if v == nil {
		fail(ErrUnknownService, "service does not exist")
	}
	svc := v.(*service)
	mustDepartmentManager(caller, svc.department)
	if svc.active == active {
		fail(ErrUnchanged, "service already has that state")
	}
	s := nextSeq()
	svc.active = active
	svc.updatedSeq = s
	appendAudit(&svc.history, s, kindConfig, code, actionSetService, activeLabel(!active), activeLabel(active), caller, "")
}

func activeLabel(active bool) string {
	if active {
		return "ACTIVE"
	}
	return "INACTIVE"
}
