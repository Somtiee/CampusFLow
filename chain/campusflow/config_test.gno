package campusflow

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Bootstrap and deployment-profile tests.

func TestConfig_LocalProfileRefusesOtherChains(cur realm, t *testing.T) {
	uassert.NotPanics(t, cur, func() { assertDeployable("dev", bootstrapAdmin) })
	uassert.PanicsContains(t, cur, "ERR_CONFIG", func() { assertDeployable("onyx-1", bootstrapAdmin) })
	uassert.PanicsContains(t, cur, "ERR_CONFIG", func() { assertDeployable("gnoland-1", bootstrapAdmin) })
	uassert.PanicsContains(t, cur, "ERR_CONFIG", func() { assertDeployable("dev", address("g1invalid")) })
}

func TestConfig_BootstrapCreatesExactlyOneAdmin(cur realm, t *testing.T) {
	resetState()
	uassert.Equal(t, uint64(1), seq)
	uassert.Equal(t, 1, accountCount)
	uassert.Equal(t, 1, activeInstitutionAdmins)
	uassert.Equal(t, accessInstitutionAdmin, GetAccessState(bootstrapAdmin))
	uassert.Equal(t, `{"version":"0.1.0","profile":"local","chainId":"dev","bootstrapAdmin":"`+bootstrapAdmin.String()+`"}`, GetConfig())

	// No first caller becomes administrator: a fresh wallet registering first
	// is just a pending applicant, and there is no "claim admin" function.
	testing.SetRealm(testing.NewUserRealm(alice))
	RegisterStaff(cross(cur), commit("first-caller"))
	uassert.Equal(t, accessPending, GetAccessState(alice))
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantInstitutionAdmin(cross(cur), alice) })
	uassert.Equal(t, 1, activeInstitutionAdmins)
}

func TestRender_PublicPages(cur realm, t *testing.T) {
	setupInstitution(cur)
	testing.SetRealm(testing.NewUserRealm(alice))
	SubmitRequest(cross(cur), reqA, svcTranscript, commit("render"))

	home := Render("")
	uassert.True(t, contains(home, "# CampusFlow"))
	uassert.True(t, contains(home, "| Requests | 1 |"))
	uassert.True(t, contains(home, "SUBMIT"))

	page := Render("request/" + reqA)
	uassert.True(t, contains(page, "**SUBMITTED**"))
	uassert.True(t, contains(page, "TRANSCRIPT_REQUEST"))
	uassert.True(t, contains(page, commit("render")))

	uassert.True(t, contains(Render("request/CF-NONE-0001"), "No request with reference"))
	uassert.True(t, contains(Render("account/"+alice.String()), "VERIFIED_STUDENT"))
	uassert.True(t, contains(Render("audit"), "# CampusFlow audit log"))
	uassert.True(t, contains(Render("nope"), "There is no page at this path."))

	// Pages never contain anything that is not on-chain state: no names,
	// emails or numbers exist to leak, which is the point.
	for _, p := range []string{home, page} {
		uassert.False(t, contains(p, "@"), "no email-like text")
	}
}
