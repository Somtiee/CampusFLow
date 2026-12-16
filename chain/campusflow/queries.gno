package campusflow

import (
	"strconv"
	"strings"

	"gno.land/p/nt/avl/v0"
)

// Read-only queries. None of these is a crossing function, none writes state,
// and none returns a pointer: each returns a freshly built JSON string, so no
// caller can reach the realm's objects through a result. Call them with
// vm/qeval (no transaction, no gas fee, no signature).
//
// Everything here is public by nature: anyone can read realm state. The
// realm only ever holds non-sensitive data, which is why that is acceptable.

// GetAccessState returns the derived access state of addr, e.g.
// "VERIFIED_STUDENT", or "UNREGISTERED".
func GetAccessState(addr address) string {
	acc := getAccount(addr)
	if acc == nil {
		return accessUnregistered
	}
	return acc.accessState()
}

// GetAccount returns the account as JSON, or "null".
func GetAccount(addr address) string {
	acc := getAccount(addr)
	if acc == nil {
		return "null"
	}
	return accountJSON(acc)
}

// GetRequest returns the request as JSON, or "null".
func GetRequest(id string) string {
	if !isRequestID(id) {
		return "null"
	}
	v := requests.Get(id)
	if v == nil {
		return "null"
	}
	return requestJSON(v.(*request))
}

// VerifyRequestCommitment reports whether commitment is the request's current
// commitment. The caller computes the commitment locally from the private
// payload and secret; neither is ever sent to the chain.
func VerifyRequestCommitment(id, commitment string) bool {
	if !isRequestID(id) || !isCommitment(commitment) {
		return false
	}
	v := requests.Get(id)
	if v == nil {
		return false
	}
	return v.(*request).commitment == commitment
}

// VerifyAccountCommitment reports whether commitment is the account's current
// registration commitment.
func VerifyAccountCommitment(addr address, commitment string) bool {
	acc := getAccount(addr)
	return acc != nil && isCommitment(commitment) && acc.commitment == commitment
}

// GetRequestHistory returns the audit entries of one request, oldest first.
func GetRequestHistory(id string, offset, limit int) string {
	mustPage(offset, limit)
	if !isRequestID(id) {
		return "[]"
	}
	v := requests.Get(id)
	if v == nil {
		return "[]"
	}
	return historyJSON(v.(*request).history, offset, limit)
}

// GetAccountHistory returns the identity audit entries of one account,
// oldest first: registrations, verification, role grants and revocations,
// suspensions.
func GetAccountHistory(addr address, offset, limit int) string {
	mustPage(offset, limit)
	acc := getAccount(addr)
	if acc == nil {
		return "[]"
	}
	return historyJSON(acc.history, offset, limit)
}

// ListRequestsByOwner returns the request IDs owned by owner, sorted by ID.
func ListRequestsByOwner(owner address, offset, limit int) string {
	mustPage(offset, limit)
	return prefixKeysJSON(&requestsByOwner, owner.String()+"/", offset, limit)
}

// ListRequestsByDepartment returns the request IDs of a department, sorted by ID.
func ListRequestsByDepartment(dept string, offset, limit int) string {
	mustPage(offset, limit)
	if !isCode(dept) {
		return "[]"
	}
	return prefixKeysJSON(&requestsByDepartment, dept+"/", offset, limit)
}

// GetDepartment returns the department as JSON, or "null".
func GetDepartment(code string) string {
	if !isCode(code) {
		return "null"
	}
	v := departments.Get(code)
	if v == nil {
		return "null"
	}
	d := v.(*department)
	return "{" + jstr("code", d.code) + "," + jbool("active", d.active) + "," +
		juint("createdSeq", d.createdSeq) + "," + juint("updatedSeq", d.updatedSeq) + "}"
}

// ListDepartments returns department codes, sorted.
func ListDepartments(offset, limit int) string {
	mustPage(offset, limit)
	return treeKeysJSON(&departments, offset, limit)
}

// GetService returns the service as JSON, or "null".
func GetService(code string) string {
	if !isCode(code) {
		return "null"
	}
	v := services.Get(code)
	if v == nil {
		return "null"
	}
	svc := v.(*service)
	return "{" + jstr("code", svc.code) + "," + jstr("department", svc.department) + "," +
		jbool("active", svc.active) + "," + juint("createdSeq", svc.createdSeq) + "," +
		juint("updatedSeq", svc.updatedSeq) + "}"
}

// ListServices returns service codes, sorted.
func ListServices(offset, limit int) string {
	mustPage(offset, limit)
	return treeKeysJSON(&services, offset, limit)
}

// GetAuditEntry returns one audit entry as JSON, or "null".
func GetAuditEntry(s int) string {
	if s < 1 {
		return "null"
	}
	e := getAuditEntry(uint64(s))
	if e == nil {
		return "null"
	}
	return auditJSON(e)
}

// ListAudit returns audit entries in sequence order.
func ListAudit(offset, limit int) string {
	mustPage(offset, limit)
	parts := []string{}
	auditLog.IterateByOffset(offset, limit, func(_ string, v any) bool {
		parts = append(parts, auditJSON(v.(*auditEntry)))
		return false
	})
	return "[" + strings.Join(parts, ",") + "]"
}

// GetAuditHead returns the latest sequence and audit hash. A client that
// stores the head can later prove the log it reads extends what it saw.
func GetAuditHead() string {
	return "{" + juint("seq", seq) + "," + jstr("hash", auditHead) + "}"
}

// VerifyAuditChain recomputes the hashes of entries fromSeq..fromSeq+count-1
// (count 1-50) and checks each links to its predecessor. Returns false if any
// entry is missing or does not match.
func VerifyAuditChain(fromSeq, count int) bool {
	mustPage(0, count)
	if fromSeq < 1 {
		return false
	}
	prevHash := ""
	if fromSeq > 1 {
		prev := getAuditEntry(uint64(fromSeq - 1))
		if prev == nil {
			return false
		}
		prevHash = prev.hash
	}
	for i := 0; i < count; i++ {
		e := getAuditEntry(uint64(fromSeq + i))
		if e == nil {
			return false
		}
		if e.prevHash != prevHash || auditHash(e) != e.hash {
			return false
		}
		prevHash = e.hash
	}
	return true
}

// GetStats returns non-sensitive counters.
func GetStats() string {
	return "{" + jint("accounts", accountCount) + "," + jint("requests", requestCount) + "," +
		jint("departments", departments.Size()) + "," + jint("services", services.Size()) + "," +
		jint("activeInstitutionAdmins", activeInstitutionAdmins) + "," + juint("seq", seq) + "}"
}

// GetConfig returns the deployment profile the realm was initialised with.
func GetConfig() string {
	return "{" + jstr("version", Version) + "," + jstr("profile", deploymentProfile) + "," +
		jstr("chainId", allowedChainID) + "," + jstr("bootstrapAdmin", bootstrapAdmin.String()) + "}"
}

// --- JSON helpers. Values are validated to safe alphabets before storage;
// strconv.Quote still escapes anything unexpected.

func jstr(k, v string) string     { return strconv.Quote(k) + ":" + strconv.Quote(v) }
func jint(k string, v int) string { return strconv.Quote(k) + ":" + strconv.Itoa(v) }
func juint(k string, v uint64) string {
	return strconv.Quote(k) + ":" + strconv.FormatUint(v, 10)
}

func jbool(k string, v bool) string {
	return strconv.Quote(k) + ":" + strconv.FormatBool(v)
}

func accountJSON(a *account) string {
	return "{" + jstr("address", a.addr.String()) + "," +
		jstr("category", a.category.String()) + "," +
		jstr("verification", a.verification.String()) + "," +
		jstr("role", a.role.String()) + "," +
		jstr("department", a.department) + "," +
		jstr("standing", a.standing.String()) + "," +
		jbool("roleRevoked", a.roleRevoked) + "," +
		jstr("accessState", a.accessState()) + "," +
		jstr("commitment", a.commitment) + "," +
		juint("registeredSeq", a.registeredSeq) + "," +
		juint("updatedSeq", a.updatedSeq) + "}"
}

func requestJSON(r *request) string {
	return "{" + jstr("id", r.id) + "," +
		jstr("owner", r.owner.String()) + "," +
		jstr("service", r.service) + "," +
		jstr("department", r.department) + "," +
		jstr("status", r.status.String()) + "," +
		jbool("terminal", r.status.terminal()) + "," +
		jstr("assignee", r.assignee.String()) + "," +
		jstr("commitment", r.commitment) + "," +
		jint("revision", r.revision) + "," +
		juint("createdSeq", r.createdSeq) + "," +
		juint("updatedSeq", r.updatedSeq) + "}"
}

func auditJSON(e *auditEntry) string {
	return "{" + juint("seq", e.seq) + "," +
		"\"height\":" + strconv.FormatInt(e.height, 10) + "," +
		jstr("kind", e.kind) + "," +
		jstr("subject", e.subject) + "," +
		jstr("action", e.action) + "," +
		jstr("from", e.from) + "," +
		jstr("to", e.to) + "," +
		jstr("actor", e.actor.String()) + "," +
		jstr("commitment", e.commitment) + "," +
		jstr("target", e.target.String()) + "," +
		jstr("prevHash", e.prevHash) + "," +
		jstr("hash", e.hash) + "}"
}

func historyJSON(history []uint64, offset, limit int) string {
	parts := []string{}
	for i := offset; i < len(history) && len(parts) < limit; i++ {
		if e := getAuditEntry(history[i]); e != nil {
			parts = append(parts, auditJSON(e))
		}
	}
	return "[" + strings.Join(parts, ",") + "]"
}

// prefixKeysJSON lists the suffixes of keys starting with prefix ('0' is the
// byte after '/', so [prefix, prefix-with-'0') covers exactly that prefix).
func prefixKeysJSON(tree *avl.Tree, prefix string, offset, limit int) string {
	parts := []string{}
	skipped := 0
	end := prefix[:len(prefix)-1] + "0"
	tree.Iterate(prefix, end, func(k string, _ any) bool {
		if skipped < offset {
			skipped++
			return false
		}
		parts = append(parts, strconv.Quote(k[len(prefix):]))
		return len(parts) >= limit
	})
	return "[" + strings.Join(parts, ",") + "]"
}

func treeKeysJSON(tree *avl.Tree, offset, limit int) string {
	parts := []string{}
	tree.IterateByOffset(offset, limit, func(k string, _ any) bool {
		parts = append(parts, strconv.Quote(k))
		return false
	})
	return "[" + strings.Join(parts, ",") + "]"
}
