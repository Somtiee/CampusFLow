import type { Tone } from "@/components/ui/badge";

/**
 * Request status presentation. The realm's authoritative status appears in
 * the detail page as "on-chain status"; the DB's is this status.
 */
export const REQUEST_STATUSES = [
  "SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION",
  "APPROVED", "READY_FOR_COLLECTION", "COMPLETED",
  "REJECTED", "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_META: Record<RequestStatus, { label: string; tone: Tone; terminal: boolean }> = {
  SUBMITTED:            { label: "Submitted",        tone: "info",    terminal: false },
  UNDER_REVIEW:         { label: "Under review",     tone: "pending", terminal: false },
  NEEDS_INFORMATION:    { label: "Needs information",tone: "warning", terminal: false },
  APPROVED:             { label: "Approved",         tone: "success", terminal: false },
  READY_FOR_COLLECTION: { label: "Ready for collection", tone: "accent", terminal: false },
  COMPLETED:            { label: "Completed",        tone: "brand",   terminal: true  },
  REJECTED:             { label: "Rejected",         tone: "danger",  terminal: true  },
  CANCELLED:            { label: "Cancelled",        tone: "neutral", terminal: true  },
};

/** The next required actor for an open status. */
export function nextActor(status: RequestStatus, chainAnchored: boolean): "student" | "staff" | "done" {
  if (!chainAnchored) return "student";
  if (status === "NEEDS_INFORMATION") return "student";
  if (status === "APPROVED" || status === "READY_FOR_COLLECTION") return "student";
  if (status === "COMPLETED" || status === "REJECTED" || status === "CANCELLED") return "done";
  return "staff";
}

export function statusMeta(status: string): { label: string; tone: Tone; terminal: boolean } {
  return (STATUS_META as Record<string, typeof STATUS_META[RequestStatus]>)[status] ?? {
    label: status, tone: "neutral", terminal: false,
  };
}
