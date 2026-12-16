package campusflow

import (
	"strconv"
	"strings"

	"gno.land/p/nt/markdown/sanitize/v0"
)

// Render serves the public, non-sensitive gnoweb pages:
//
//	""                 overview: counts, configuration, latest audit entries
//	"request/<ID>"     a request's status and full audit history
//	"account/<addr>"   an account's access state
//	"audit"            the 20 most recent audit entries
//
// path is attacker-controlled: invalid input is never echoed, and valid
// identifiers (already restricted to safe alphabets) go through sanitize.
func Render(path string) string {
	switch {
	case path == "":
		return renderHome()
	case path == "audit":
		return "# CampusFlow audit log\n\n" + renderRecentAudit(20)
	case strings.HasPrefix(path, "request/"):
		return renderRequest(path[len("request/"):])
	case strings.HasPrefix(path, "account/"):
		return renderAccount(path[len("account/"):])
	}
	return "# Not found\n\nThere is no page at this path.\n"
}

func renderHome() string {
	var b strings.Builder
	b.WriteString("# CampusFlow\n\n")
	b.WriteString("Public registry of CampusFlow service requests. It holds only opaque references, ")
	b.WriteString("statuses, commitments and wallet addresses; no personal data is stored on-chain.\n\n")
	b.WriteString("| | |\n|---|---|\n")
	b.WriteString("| Version | " + Version + " |\n")
	b.WriteString("| Profile | " + deploymentProfile + " |\n")
	b.WriteString("| Accounts | " + strconv.Itoa(accountCount) + " |\n")
	b.WriteString("| Requests | " + strconv.Itoa(requestCount) + " |\n")
	b.WriteString("| Departments | " + strconv.Itoa(departments.Size()) + " |\n")
	b.WriteString("| Services | " + strconv.Itoa(services.Size()) + " |\n")
	b.WriteString("| Audit entries | " + strconv.FormatUint(seq, 10) + " |\n")
	b.WriteString("| Audit head | " + sanitize.InlineCode(auditHead) + " |\n\n")
	b.WriteString("## Latest activity\n\n")
	b.WriteString(renderRecentAudit(10))
	return b.String()
}

func renderRequest(id string) string {
	if !isRequestID(id) {
		return "# Request not found\n\nThat is not a valid request reference.\n"
	}
	v := requests.Get(id)
	if v == nil {
		return "# Request not found\n\nNo request with reference " + sanitize.InlineCode(id) + ".\n"
	}
	r := v.(*request)
	var b strings.Builder
	b.WriteString("# Request " + sanitize.InlineCode(r.id) + "\n\n")
	b.WriteString("| | |\n|---|---|\n")
	b.WriteString("| Status | **" + r.status.String() + "** |\n")
	b.WriteString("| Service | " + r.service + " |\n")
	b.WriteString("| Department | " + r.department + " |\n")
	b.WriteString("| Revision | " + strconv.Itoa(r.revision) + " |\n")
	b.WriteString("| Commitment | " + sanitize.InlineCode(r.commitment) + " |\n\n")
	b.WriteString("## History\n\n")
	b.WriteString("| Seq | Action | From | To | Actor |\n|---|---|---|---|---|\n")
	for _, s := range r.history {
		if e := getAuditEntry(s); e != nil {
			b.WriteString(auditRow(e))
		}
	}
	return b.String()
}

func renderAccount(raw string) string {
	addr := address(raw)
	if !addr.IsValid() {
		return "# Account\n\nThat is not a valid address.\n"
	}
	return "# Account " + sanitize.InlineCode(addr.String()) + "\n\nAccess state: **" + GetAccessState(addr) + "**\n"
}

func renderRecentAudit(n int) string {
	if auditLog.Size() == 0 {
		return "No activity yet.\n"
	}
	var b strings.Builder
	b.WriteString("| Seq | Action | Subject | From | To | Actor |\n|---|---|---|---|---|---|\n")
	count := 0
	auditLog.ReverseIterate("", "", func(_ string, v any) bool {
		e := v.(*auditEntry)
		b.WriteString("| " + strconv.FormatUint(e.seq, 10) + " | " + e.action + " | " +
			sanitize.InlineCode(e.subject) + " | " + e.from + " | " + e.to + " | " +
			shortAddr(e.actor) + " |\n")
		count++
		return count >= n
	})
	return b.String()
}

func auditRow(e *auditEntry) string {
	return "| " + strconv.FormatUint(e.seq, 10) + " | " + e.action + " | " + e.from + " | " +
		e.to + " | " + shortAddr(e.actor) + " |\n"
}

func shortAddr(a address) string {
	s := a.String()
	if s == "" {
		return "-"
	}
	if len(s) > 14 {
		return sanitize.InlineCode(s[:8] + "…" + s[len(s)-4:])
	}
	return sanitize.InlineCode(s)
}
