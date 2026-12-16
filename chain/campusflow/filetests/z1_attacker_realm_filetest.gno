// PKGPATH: gno.land/r/attacker/evil
package evil

// A real deployed attacker realm calls the registry directly. It is the
// immediate caller, so the registry must refuse it rather than register the
// realm's own address as a student.

import "gno.land/r/dev/campusflow"

func main(cur realm) {
	campusflow.RegisterStudent(cross(cur), "1111111111111111111111111111111111111111111111111111111111111111")
}

// Error:
// campusflow: ERR_USER_ONLY: only externally owned accounts may call this function
