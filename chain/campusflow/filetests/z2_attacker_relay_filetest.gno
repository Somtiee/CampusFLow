// PKGPATH: gno.land/r/attacker/relay
package relay

// A user (here the bootstrap administrator) is tricked into calling an
// attacker realm, which relays an admin action. The transaction signer is
// the administrator, but the registry sees the relay realm as its caller and
// refuses: authority is never taken from the transaction origin.

import (
	"testing"

	"gno.land/r/dev/campusflow"
)

func Innocent(cur realm) {
	campusflow.CreateDepartment(cross(cur), "PHISHED")
}

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")))
	Innocent(cross(cur))
}

// Error:
// campusflow: ERR_USER_ONLY: only externally owned accounts may call this function
