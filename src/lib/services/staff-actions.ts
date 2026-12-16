import type { StaffActionKind } from "@/lib/identity/store";

/** Copy for realm request actions, shared by the staff workspace, timelines and dashboards. */
export const ACTION_LABELS: Record<string, string> = {
  SUBMIT: "Submitted",
  START_REVIEW: "Review started",
  REQUEST_INFORMATION: "Information requested",
  RESUBMIT: "Student resubmitted",
  APPROVE: "Approved",
  REJECT: "Rejected",
  MARK_READY_FOR_COLLECTION: "Ready for collection",
  COMPLETE: "Completed",
  CANCEL: "Cancelled by student",
  ASSIGN: "Assigned",
  UNASSIGN: "Unassigned",
  CREATED: "Draft saved",
  CHAIN_CONFIRMED: "Anchored on chain",
  INTERNAL_NOTE: "Internal note",
  DOCUMENT_REVIEW: "Document reviewed",
};

export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action.replaceAll("_", " ").toLowerCase();

/** The buttons a staff member sees, in workflow order. */
export const ACTION_BUTTONS: { action: StaffActionKind; label: string; verb: string; tone: "primary" | "secondary" | "danger" }[] = [
  { action: "START_REVIEW", label: "Start review", verb: "start reviewing", tone: "primary" },
  { action: "APPROVE", label: "Approve", verb: "approve", tone: "primary" },
  { action: "REQUEST_INFORMATION", label: "Request information", verb: "ask the student for information on", tone: "secondary" },
  { action: "REJECT", label: "Reject", verb: "reject", tone: "danger" },
  { action: "MARK_READY_FOR_COLLECTION", label: "Mark ready for collection", verb: "mark ready for collection", tone: "primary" },
  { action: "COMPLETE", label: "Complete", verb: "complete", tone: "primary" },
];

/** Why an action is unavailable, in words a staff member can act on. */
export const UNAVAILABLE_REASONS: Record<string, string> = {
  NOT_ANCHORED: "The request isn't on the realm yet.",
  TERMINAL_STATE: "The request is closed.",
  INVALID_TRANSITION: "Not available at the current status.",
  NOT_ASSIGNEE: "Assigned to another officer.",
  SELF_ACTION: "You can't act on your own request.",
  OUT_OF_SCOPE: "Outside your department.",
  FORBIDDEN: "Your role can't take this action.",
};

export const MESSAGE_KIND_LABELS: Record<string, string> = {
  INFORMATION_REQUEST: "Information requested",
  REJECTION: "Reason for rejection",
  DECISION: "Decision note",
  COLLECTION: "Collection details",
  COMPLETION: "Completion note",
};
