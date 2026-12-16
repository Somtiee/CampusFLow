// Package campusflow is the CampusFlow identity registry, role authorization,
// request engine and append-only audit log.
//
// What lives here: wallet addresses, account categories, verification and
// role states, department and service codes, opaque request references,
// SHA-256 commitments, statuses and sequence numbers.
//
// What never lives here: names, student or staff numbers, emails, phone
// numbers, documents, document URLs, transcripts or any other personal data.
// Those stay in the institution's private database; the realm stores only a
// salted commitment to them.
//
// Every state change is a crossing function (func F(cur realm, ...)). The
// caller is always derived from cur.Previous() and must be an externally owned
// account; no function accepts an address as proof of who is calling.
package campusflow

import (
	"chain/runtime"

	"gno.land/p/nt/avl/v0"
)

// Version of the realm's public interface.
const Version = "0.1.0"

// All state is unexported. No exported function returns a pointer into it
// (see docs/GNO_SECURITY_REVIEW.md).
var (
	// seq is the single monotonic sequence. Every state change takes the
	// next value, and that value is also the change's audit sequence.
	seq uint64

	accounts    avl.Tree // address -> *account
	departments avl.Tree // department code -> *department
	services    avl.Tree // service code -> *service
	requests    avl.Tree // request ID -> *request

	// usedCommitments makes every registration and request-content
	// commitment single-use, so a commitment cannot be replayed.
	usedCommitments avl.Tree // commitment -> subject

	requestsByOwner      avl.Tree // owner + "/" + request ID -> true
	requestsByDepartment avl.Tree // department + "/" + request ID -> true

	auditLog  avl.Tree // padded seq -> *auditEntry
	auditHead string   // hash of the latest audit entry

	accountCount            int
	requestCount            int
	activeInstitutionAdmins int
)

func init() {
	assertDeployable(runtime.ChainID(), bootstrapAdmin)
	bootstrap()
}

// assertDeployable aborts deployment when the configuration does not belong
// to this chain: the local profile (a public test key as admin) can never
// initialise on Onyx, and an Onyx build never on another chain.
func assertDeployable(chainID string, admin address) {
	if chainID != allowedChainID {
		panic("campusflow: ERR_CONFIG: profile " + deploymentProfile +
			" may only initialise on chain " + allowedChainID + ", not " + chainID)
	}
	if !admin.IsValid() {
		panic("campusflow: ERR_CONFIG: bootstrap admin is not a valid address")
	}
}

// bootstrap creates the configured institution administrator. It runs once,
// from init(); no exported function can create an administrator from nothing.
func bootstrap() {
	s := nextSeq()
	acc := &account{
		addr:          bootstrapAdmin,
		category:      categoryStaff,
		verification:  verificationVerified,
		role:          roleInstitutionAdmin,
		standing:      standingActive,
		registeredSeq: s,
		updatedSeq:    s,
	}
	accounts.Set(bootstrapAdmin.String(), acc)
	accountCount = 1
	activeInstitutionAdmins = 1
	appendAudit(&acc.history, s, kindIdentity, bootstrapAdmin.String(), actionBootstrapAdmin,
		accessUnregistered, accessInstitutionAdmin, address(""), "")
}

func nextSeq() uint64 {
	seq++
	return seq
}
