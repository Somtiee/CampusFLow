package campusflow

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/testutils/v0"
)

// Test fixtures. Every address is derived by testutils.TestAddress from a
// label: none has a private key, and none is used outside tests. The
// bootstrap administrator is the LOCAL profile's address from config.gno.

var (
	admin     = bootstrapAdmin
	admin2    = testutils.TestAddress("admin2")
	alice     = testutils.TestAddress("alice")   // student, verified in setup
	bob       = testutils.TestAddress("bob")     // student, verified in setup
	pat       = testutils.TestAddress("pat")     // student, left pending
	carol     = testutils.TestAddress("carol")   // staff: SERVICE_OFFICER, REGISTRY
	dave      = testutils.TestAddress("dave")    // staff: SERVICE_OFFICER, FINANCE
	erin      = testutils.TestAddress("erin")    // staff: DEPARTMENT_ADMIN, REGISTRY
	frank     = testutils.TestAddress("frank")   // staff applicant, no role
	mallory   = testutils.TestAddress("mallory") // registered student, adversarial
	evilRealm = "gno.land/r/attacker/evil"
)

const (
	deptRegistry  = "REGISTRY"
	deptFinance   = "FINANCE"
	svcTranscript = "TRANSCRIPT_REQUEST"
	svcFeesLetter = "FEES_LETTER"
	reqA          = "CF-REQ-0001"
	reqB          = "CF-REQ-0002"
)

// commit returns a deterministic test commitment. Real commitments are
// SHA-256(canonical payload || random secret), computed by the frontend.
func commit(label string) string {
	sum := sha256.Sum256([]byte("test-commitment:" + label))
	return hex.EncodeToString(sum[:])
}

// Callers are set with testing.SetRealm directly in the function that then
// calls cross(cur): SetRealm overrides only the frame it is called from, so a
// wrapper helper would set the caller on its own frame and lose it on return.

// resetState returns the realm to exactly what init() leaves behind.
func resetState() {
	seq = 0
	accounts = avl.Tree{}
	departments = avl.Tree{}
	services = avl.Tree{}
	requests = avl.Tree{}
	usedCommitments = avl.Tree{}
	requestsByOwner = avl.Tree{}
	requestsByDepartment = avl.Tree{}
	auditLog = avl.Tree{}
	auditHead = ""
	accountCount = 0
	requestCount = 0
	activeInstitutionAdmins = 0
	bootstrap()
}

// setupInstitution builds the shared fixture: two departments, one service
// each, verified students alice, bob and mallory, pending student pat, officers
// carol (REGISTRY) and dave (FINANCE), department admin erin (REGISTRY) and
// staff applicant frank.
func setupInstitution(cur realm) {
	resetState()

	testing.SetRealm(testing.NewUserRealm(admin))
	CreateDepartment(cross(cur), deptRegistry)
	CreateDepartment(cross(cur), deptFinance)
	CreateService(cross(cur), svcTranscript, deptRegistry)
	CreateService(cross(cur), svcFeesLetter, deptFinance)

	for _, s := range []address{alice, bob, pat, mallory} {
		testing.SetRealm(testing.NewUserRealm(s))
		RegisterStudent(cross(cur), commit("student:"+s.String()))
	}
	for _, s := range []address{carol, dave, erin, frank} {
		testing.SetRealm(testing.NewUserRealm(s))
		RegisterStaff(cross(cur), commit("staff:"+s.String()))
	}

	testing.SetRealm(testing.NewUserRealm(admin))
	VerifyStudent(cross(cur), alice)
	VerifyStudent(cross(cur), bob)
	VerifyStudent(cross(cur), mallory)
	GrantServiceOfficer(cross(cur), carol, deptRegistry)
	GrantServiceOfficer(cross(cur), dave, deptFinance)
	GrantDepartmentAdmin(cross(cur), erin, deptRegistry)
}

// submitAs submits a transcript request as student.
func submitAs(cur realm, student address, id string) {
	testing.SetRealm(testing.NewUserRealm(student))
	SubmitRequest(cross(cur), id, svcTranscript, commit("request:"+id))
}

// lastAudit returns the most recent audit entry.
func lastAudit() *auditEntry {
	return getAuditEntry(seq)
}
