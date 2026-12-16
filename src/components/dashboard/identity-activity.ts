import { BadgeCheck, LogIn, ShieldCheck, XCircle } from "lucide-react";
import type { Principal } from "@/lib/auth/principal";
import type { ActivityItem } from "./activity-feed";

/**
 * Activity that CampusFlow actually knows about today: sign-in and identity
 * decisions. Request, queue and appointment events join this feed when those
 * services exist.
 */
export function identityActivity(p: Principal): ActivityItem[] {
  const items: ActivityItem[] = [
    { id: "session", icon: LogIn, title: "Signed in with Adena", detail: "Wallet signature verified by CampusFlow", at: p.sessionCreatedAt },
  ];
  const d = p.onboarding.lastDecision;
  if (d?.decidedAt) {
    const approved = d.status === "APPROVED";
    items.push({
      id: "decision",
      icon: approved ? (d.kind === "STAFF" ? ShieldCheck : BadgeCheck) : XCircle,
      title: approved ? `${d.kind === "STAFF" ? "Staff" : "Student"} verification approved` : "Verification request not approved",
      detail: approved ? "Your institution confirmed your identity" : (d.note ?? undefined),
      at: d.decidedAt,
      tone: approved ? "success" : "danger",
    });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}
