package campusflow

import (
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"testing"

	"gno.land/p/nt/uassert/v0"
)

// Audit tests 25-29 (Prompt 03, Part 9).

// snapshot captures every stored field and the hash of an entry.
func snapshot(e *auditEntry) string {
	return padSeq(e.seq) + "|" + e.kind + "|" + e.subject + "|" + e.action + "|" + e.from + "|" +
		e.to + "|" + e.actor.String() + "|" + e.commitment + "|" + e.target.String() + "|" + e.prevHash + "|" + e.hash
}

// TestAudit_AssignmentNamesTheOfficer: ASSIGN records the officer and UNASSIGN
// the previous assignee, as part of the hashed entry (I2).
func TestAudit_AssignmentNamesTheOfficer(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(erin))
	AssignRequest(cross(cur), reqA, carol)
	e := lastAudit()
	uassert.Equal(t, actionAssign, e.action)
	uassert.Equal(t, erin, e.actor)
	uassert.Equal(t, carol, e.target)
	uassert.Equal(t, reqA, e.subject)
	uassert.True(t, contains(GetAuditEntry(int(e.seq)), `"target":"`+carol.String()+`"`))
	uassert.True(t, contains(GetRequestHistory(reqA, 0, 50), `"target":"`+carol.String()+`"`))

	UnassignRequest(cross(cur), reqA)
	u := lastAudit()
	uassert.Equal(t, actionUnassign, u.action)
	uassert.Equal(t, carol, u.target, "unassign names who was removed")

	// The target is covered by the hash: rewriting it breaks the chain.
	uassert.True(t, VerifyAuditChain(1, int(seq)))
	e.target = frank
	uassert.False(t, VerifyAuditChain(1, int(seq)))
	e.target = carol
	uassert.True(t, VerifyAuditChain(1, int(seq)))
}

// TestAudit_HashUnchangedWithoutTarget: entries that name no target hash
// exactly as before the field existed, so earlier history stays verifiable.
func TestAudit_HashUnchangedWithoutTarget(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	e := lastAudit()
	uassert.Equal(t, address(""), e.target)
	legacy := auditHashDomain + "\n" + itoa(int(e.seq)) + "\n" + strconv.FormatInt(e.height, 10) + "\n" +
		e.kind + "\n" + e.subject + "\n" + e.action + "\n" + e.from + "\n" + e.to + "\n" +
		e.actor.String() + "\n" + e.commitment + "\n" + e.prevHash
	sum := sha256.Sum256([]byte(legacy))
	uassert.Equal(t, hex.EncodeToString(sum[:]), e.hash)
}

func TestT25_AuditHistoryAppend(cur realm, t *testing.T) {
	setupInstitution(cur)
	before := auditLog.Size()
	submitAs(cur, alice, reqA)
	uassert.Equal(t, before+1, auditLog.Size())
	e := lastAudit()
	uassert.Equal(t, kindRequest, e.kind)
	uassert.Equal(t, reqA, e.subject)
	uassert.Equal(t, actionSubmit, e.action)
	uassert.Equal(t, "", e.from)
	uassert.Equal(t, "SUBMITTED", e.to)
	uassert.Equal(t, commit("request:"+reqA), e.commitment)
	uassert.Equal(t, e.hash, auditHead)

	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	RejectRequest(cross(cur), reqA, commit("justification"))
	uassert.Equal(t, before+3, auditLog.Size())
	h := GetRequestHistory(reqA, 0, 50)
	uassert.True(t, contains(h, `"action":"SUBMIT"`))
	uassert.True(t, contains(h, `"action":"START_REVIEW"`))
	uassert.True(t, contains(h, `"action":"REJECT"`))
	uassert.True(t, contains(h, commit("justification")))
	// Paging over one subject's history.
	uassert.True(t, contains(GetRequestHistory(reqA, 2, 1), `"action":"REJECT"`))
	uassert.Equal(t, "[]", GetRequestHistory(reqA, 3, 10))
	// Failed calls leave no trace: a refused transition aborts the whole call.
	size := auditLog.Size()
	uassert.AbortsContains(t, cur, ErrTerminalState, func() { StartReview(cross(cur), reqA) })
	uassert.Equal(t, size, auditLog.Size())
}

func TestT26_PreviousEntriesRemainIntact(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	n := int(seq)
	saved := make([]string, n+1)
	for i := 1; i <= n; i++ {
		saved[i] = snapshot(getAuditEntry(uint64(i)))
	}
	// Plenty of further activity, including on the same subjects.
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	RequestInformation(cross(cur), reqA, commit("n"))
	testing.SetRealm(testing.NewUserRealm(alice))
	ResubmitRequest(cross(cur), reqA, commit("v2"))
	testing.SetRealm(testing.NewUserRealm(admin))
	SuspendAccount(cross(cur), bob, commit("s"))
	ReactivateAccount(cross(cur), bob)
	RevokeRole(cross(cur), carol, "")
	for i := 1; i <= n; i++ {
		uassert.Equal(t, saved[i], snapshot(getAuditEntry(uint64(i))), "entry "+itoa(i)+" unchanged")
	}
	uassert.True(t, VerifyAuditChain(1, int(seq)))
}

func TestT27_CorrectWalletAttribution(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	uassert.Equal(t, alice, lastAudit().actor)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	uassert.Equal(t, carol, lastAudit().actor)
	testing.SetRealm(testing.NewUserRealm(erin))
	RequestInformation(cross(cur), reqA, commit("note"))
	uassert.Equal(t, erin, lastAudit().actor)
	testing.SetRealm(testing.NewUserRealm(alice))
	ResubmitRequest(cross(cur), reqA, commit("v2"))
	uassert.Equal(t, alice, lastAudit().actor)
	// Administrative actions are attributed to the administrator, not the target.
	testing.SetRealm(testing.NewUserRealm(admin))
	VerifyStudent(cross(cur), pat)
	e := lastAudit()
	uassert.Equal(t, admin, e.actor)
	uassert.Equal(t, pat.String(), e.subject)
	// The bootstrap entry has no actor: nobody called anything.
	b := getAuditEntry(1)
	uassert.Equal(t, actionBootstrapAdmin, b.action)
	uassert.Equal(t, address(""), b.actor)
	uassert.Equal(t, admin.String(), b.subject)
}

func TestT28_IncorrectCallerAddressSpoofing(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	RequestInformation(cross(cur), reqA, commit("note"))
	size := auditLog.Size()
	start := int(seq)

	// mallory holds alice's address, request ID and commitment (all public),
	// but no function accepts "who I am" as an argument.
	testing.SetRealm(testing.NewUserRealm(mallory))
	uassert.AbortsContains(t, cur, ErrNotOwner, func() { ResubmitRequest(cross(cur), reqA, commit("forged")) })
	uassert.AbortsContains(t, cur, ErrNotOwner, func() { CancelRequest(cross(cur), reqA, "") })
	// Naming an officer as the target of an admin call does not make mallory one.
	uassert.AbortsContains(t, cur, ErrUnauthorized, func() { GrantServiceOfficer(cross(cur), mallory, deptRegistry) })
	// With alice as the transaction signer (origin), a realm in between is
	// still the immediate caller and is refused: origin is never trusted.
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetRealm(testing.NewCodeRealm(evilRealm))
	uassert.AbortsContains(t, cur, ErrUserOnly, func() { ResubmitRequest(cross(cur), reqA, commit("relayed")) })
	uassert.AbortsContains(t, cur, ErrUserOnly, func() { CancelRequest(cross(cur), reqA, "") })

	uassert.Equal(t, size, auditLog.Size(), "no forged entries")
	uassert.Equal(t, "NEEDS_INFORMATION", statusOf(reqA))
	for i := start + 1; i <= int(seq); i++ {
		uassert.True(t, getAuditEntry(uint64(i)).actor != mallory, "no entry attributed to mallory")
	}
}

func TestT29_SequenceConsistency(cur realm, t *testing.T) {
	setupInstitution(cur)
	submitAs(cur, alice, reqA)
	submitAs(cur, bob, reqB)
	testing.SetRealm(testing.NewUserRealm(carol))
	StartReview(cross(cur), reqA)
	StartReview(cross(cur), reqB)

	// Sequence numbers are contiguous from 1, one per state change, and the
	// global counter equals the number of entries.
	uassert.Equal(t, int(seq), auditLog.Size())
	var prev uint64
	prevHash := ""
	auditLog.Iterate("", "", func(_ string, v any) bool {
		e := v.(*auditEntry)
		uassert.Equal(t, prev+1, e.seq)
		uassert.Equal(t, prevHash, e.prevHash)
		uassert.Equal(t, auditHash(e), e.hash)
		prev = e.seq
		prevHash = e.hash
		return false
	})
	uassert.Equal(t, seq, prev)
	uassert.Equal(t, prevHash, auditHead)
	uassert.Equal(t, `{"seq":`+itoa(int(seq))+`,"hash":"`+auditHead+`"}`, GetAuditHead())

	// Request sequences come from the same counter.
	ra, rb := mustRequest(reqA), mustRequest(reqB)
	uassert.True(t, ra.createdSeq < rb.createdSeq)
	uassert.True(t, ra.updatedSeq < rb.updatedSeq)
	uassert.Equal(t, seq, rb.updatedSeq)
	uassert.Equal(t, `{"seq":`+itoa(int(rb.updatedSeq))+`,"height":123,"kind":"REQUEST","subject":"CF-REQ-0002","action":"START_REVIEW","from":"SUBMITTED","to":"UNDER_REVIEW","actor":"`+carol.String()+`","commitment":"","target":"","prevHash":"`+getAuditEntry(seq-1).hash+`","hash":"`+auditHead+`"}`, GetAuditEntry(int(seq)))
	uassert.Equal(t, "null", GetAuditEntry(0))
	uassert.Equal(t, "null", GetAuditEntry(int(seq)+1))
	uassert.True(t, VerifyAuditChain(1, int(seq)))
	uassert.True(t, VerifyAuditChain(int(seq), 1))
	uassert.False(t, VerifyAuditChain(int(seq), 2), "range past the head")
}
