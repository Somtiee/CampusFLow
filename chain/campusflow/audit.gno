package campusflow

import (
	"chain"
	"chain/runtime"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
)

// Append-only, hash-chained audit log (Part 5).
//
// appendAudit is the only function that writes auditLog, and it only ever
// adds keys that cannot already exist (the sequence is strictly increasing).
// No code path updates or removes an entry. The subject's own history slice
// (on the account, request, department or service) gets the new sequence, so
// per-subject history needs no second tree: one avl insert per change.
//
// Each entry's hash is SHA-256 over its canonical encoding plus the previous
// entry's hash, so changing or dropping any past entry would break every
// later hash. VerifyAuditChain recomputes them.

const auditHashDomain = "campusflow-audit-v1"

func padSeq(s uint64) string {
	str := strconv.FormatUint(s, 10)
	for len(str) < 20 {
		str = "0" + str
	}
	return str
}

func auditHash(e *auditEntry) string {
	// Every field is validated to a charset without '\n', so joining with
	// '\n' is unambiguous.
	canonical := auditHashDomain + "\n" +
		strconv.FormatUint(e.seq, 10) + "\n" +
		strconv.FormatInt(e.height, 10) + "\n" +
		e.kind + "\n" + e.subject + "\n" + e.action + "\n" +
		e.from + "\n" + e.to + "\n" +
		e.actor.String() + "\n" + e.commitment + "\n" + e.prevHash
	// The target is appended only when set, so entries without one (all
	// entries before it was introduced) keep exactly the same hash.
	if e.target != "" {
		canonical += "\ntarget:" + e.target.String()
	}
	sum := sha256.Sum256([]byte(canonical))
	return hex.EncodeToString(sum[:])
}

func appendAudit(history *[]uint64, s uint64, kind, subject, action, from, to string, actor address, commitment string) {
	appendAuditTarget(history, s, kind, subject, action, from, to, actor, commitment, address(""))
}

// appendAuditTarget is appendAudit for actions that name a second wallet.
func appendAuditTarget(history *[]uint64, s uint64, kind, subject, action, from, to string, actor address, commitment string, target address) {
	e := &auditEntry{
		seq:        s,
		height:     runtime.ChainHeight(),
		kind:       kind,
		subject:    subject,
		action:     action,
		from:       from,
		to:         to,
		actor:      actor,
		commitment: commitment,
		target:     target,
		prevHash:   auditHead,
	}
	e.hash = auditHash(e)
	key := padSeq(s)
	if auditLog.Has(key) {
		panic("campusflow: audit sequence reused") // unreachable: seq only grows
	}
	auditLog.Set(key, e)
	*history = append(*history, s)
	auditHead = e.hash

	// Events let an indexer follow the log without polling. Same
	// non-sensitive fields as the entry.
	chain.Emit("CampusFlowAudit",
		"seq", strconv.FormatUint(s, 10),
		"kind", kind,
		"subject", subject,
		"action", action,
		"from", from,
		"to", to,
		"actor", actor.String(),
		"commitment", commitment,
		"target", target.String(),
		"hash", e.hash,
	)
}

func getAuditEntry(s uint64) *auditEntry {
	v := auditLog.Get(padSeq(s))
	if v == nil {
		return nil
	}
	return v.(*auditEntry)
}
