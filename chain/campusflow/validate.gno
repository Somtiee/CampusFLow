package campusflow

// Input validation. Every string the realm stores comes through one of these
// checks, so stored values are drawn from small, known alphabets: they cannot
// carry free text (and so no personal data), and they are safe to put in
// JSON, events, hashes and Render output.

const (
	commitmentLength = 64 // hex-encoded SHA-256
	requestIDMin     = 8
	requestIDMax     = 64
	codeMin          = 2
	codeMax          = 32
	maxPageSize      = 50
)

// isCommitment: exactly 64 lowercase hex characters (a SHA-256 digest).
func isCommitment(s string) bool {
	if len(s) != commitmentLength {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

// isRequestID: 8-64 characters of A-Z, 0-9 and '-', starting with a letter
// or digit, no "--" and no trailing '-'. A stricter subset of what the
// frontend's normaliseReference() accepts (5-64 characters, any hyphens): the
// frontend must generate IDs that also pass this rule.
func isRequestID(s string) bool {
	if len(s) < requestIDMin || len(s) > requestIDMax {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		upperOrDigit := (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if upperOrDigit {
			continue
		}
		if c == '-' && i > 0 && i < len(s)-1 && s[i-1] != '-' {
			continue
		}
		return false
	}
	return true
}

// isCode: department and service codes, 2-32 characters of A-Z, 0-9 and '_',
// starting with a letter.
func isCode(s string) bool {
	if len(s) < codeMin || len(s) > codeMax {
		return false
	}
	if s[0] < 'A' || s[0] > 'Z' {
		return false
	}
	for i := 1; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') {
			return false
		}
	}
	return true
}

func mustCommitment(s string) {
	if s == "" {
		fail(ErrCommitmentRequired, "a commitment is required")
	}
	if !isCommitment(s) {
		fail(ErrInvalidCommitment, "commitment must be 64 lowercase hex characters")
	}
}

// mustOptionalCommitment accepts "" (no commitment) or a valid commitment.
func mustOptionalCommitment(s string) {
	if s != "" && !isCommitment(s) {
		fail(ErrInvalidCommitment, "commitment must be empty or 64 lowercase hex characters")
	}
}

func mustUnusedCommitment(s string) {
	if usedCommitments.Has(s) {
		fail(ErrDuplicateCommitment, "commitment has already been used")
	}
}

func mustRequestID(s string) {
	if !isRequestID(s) {
		fail(ErrInvalidRequestID, "request ID must be 8-64 characters of A-Z, 0-9 and single hyphens")
	}
}

func mustCode(s string) {
	if !isCode(s) {
		fail(ErrInvalidCode, "code must be 2-32 characters of A-Z, 0-9 and _, starting with a letter")
	}
}

func mustAddress(a address) {
	if !a.IsValid() {
		fail(ErrInvalidAddress, "not a valid address")
	}
}

func mustPage(offset, limit int) {
	if offset < 0 || limit < 1 || limit > maxPageSize {
		fail(ErrInvalidPagination, "offset must be >= 0 and limit 1-50")
	}
}
