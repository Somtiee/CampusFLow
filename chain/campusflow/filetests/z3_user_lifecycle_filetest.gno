// PKGPATH: gno.land/r/dev/campusflow_lifecycle
package campusflow_lifecycle

// End-to-end lifecycle through the public API only, as separate users, then
// the public Render page and JSON queries a frontend would read.

import (
	"testing"

	"gno.land/r/dev/campusflow"
)

const (
	admin   = address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	student = address("g1wdjkuer9wgc47h6lta047h6lta047h6l56jtjc")
	officer = address("g1wfjkx6tsd9jkuap3ta047h6lta047h6lkk20gv")
	c1      = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	c2      = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	c3      = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(admin))
	campusflow.CreateDepartment(cross(cur), "REGISTRY")
	campusflow.CreateService(cross(cur), "TRANSCRIPT_REQUEST", "REGISTRY")

	testing.SetRealm(testing.NewUserRealm(student))
	campusflow.RegisterStudent(cross(cur), c1)
	testing.SetRealm(testing.NewUserRealm(officer))
	campusflow.RegisterStaff(cross(cur), c2)

	testing.SetRealm(testing.NewUserRealm(admin))
	campusflow.VerifyStudent(cross(cur), student)
	campusflow.GrantServiceOfficer(cross(cur), officer, "REGISTRY")

	testing.SetRealm(testing.NewUserRealm(student))
	campusflow.SubmitRequest(cross(cur), "CF-2026-AB12CD", "TRANSCRIPT_REQUEST", c3)

	testing.SetRealm(testing.NewUserRealm(officer))
	campusflow.StartReview(cross(cur), "CF-2026-AB12CD")
	campusflow.ApproveRequest(cross(cur), "CF-2026-AB12CD", "")
	campusflow.MarkReadyForCollection(cross(cur), "CF-2026-AB12CD")
	campusflow.CompleteRequest(cross(cur), "CF-2026-AB12CD", "")

	println(campusflow.GetAccessState(student))
	println(campusflow.GetAccessState(officer))
	println(campusflow.VerifyRequestCommitment("CF-2026-AB12CD", c3))
	println(campusflow.VerifyAuditChain(1, 12))
	println(campusflow.GetStats())
	println(campusflow.Render("request/CF-2026-AB12CD"))
}

// Output:
// VERIFIED_STUDENT
// SERVICE_OFFICER
// true
// true
// {"accounts":3,"requests":1,"departments":1,"services":1,"activeInstitutionAdmins":1,"seq":12}
// # Request `CF-2026-AB12CD`
//
// | | |
// |---|---|
// | Status | **COMPLETED** |
// | Service | TRANSCRIPT_REQUEST |
// | Department | REGISTRY |
// | Revision | 1 |
// | Commitment | `cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc` |
//
// ## History
//
// | Seq | Action | From | To | Actor |
// |---|---|---|---|---|
// | 8 | SUBMIT |  | SUBMITTED | `g1wdjkue…jtjc` |
// | 9 | START_REVIEW | SUBMITTED | UNDER_REVIEW | `g1wfjkx6…20gv` |
// | 10 | APPROVE | UNDER_REVIEW | APPROVED | `g1wfjkx6…20gv` |
// | 11 | MARK_READY_FOR_COLLECTION | APPROVED | READY_FOR_COLLECTION | `g1wfjkx6…20gv` |
// | 12 | COMPLETE | READY_FOR_COLLECTION | COMPLETED | `g1wfjkx6…20gv` |
