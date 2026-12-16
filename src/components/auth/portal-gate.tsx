import "server-only";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AccessDenied } from "./access-denied";
import { ACCESS_STATE_LABELS, homePortalFor, portalPath, type Portal } from "@/lib/auth/access";
import { getPortalAccess } from "@/lib/auth/portal";

const PORTAL_NAMES: Record<Exclude<Portal, "suspended">, string> = {
  onboarding: "onboarding",
  student: "student portal",
  staff: "staff portal",
  admin: "administration portal",
};

/**
 * Authoritative server-side gate for a portal segment. Children are rendered
 * only after the session has been resolved and the access state checked, so
 * no protected markup is ever sent to an unauthenticated or unauthorised
 * client. Render it inside <Suspense> (Cache Components requirement for
 * request-time cookie reads).
 *
 *   no session  → /login?next=/<portal>
 *   suspended   → /suspended
 *   wrong role  → Access denied (state O), with a link to the right portal
 *
 * This gates the page; it does not replace per-request authorisation in route
 * handlers, server actions and data loaders (`requirePermission`, `portalPrincipal`).
 */
export async function PortalGate({ portal, children }: { portal: Exclude<Portal, "suspended">; children: ReactNode }) {
  const access = await getPortalAccess(portal);
  switch (access.kind) {
    case "unauthenticated":
      redirect(`/login?next=${encodeURIComponent(`/${portal}`)}`);
    case "suspended":
      redirect("/suspended");
    case "denied": {
      const home = portalPath(homePortalFor(access.principal.accessState));
      return (
        <AccessDenied
          portalName={PORTAL_NAMES[portal]}
          stateLabel={ACCESS_STATE_LABELS[access.principal.accessState]}
          homePath={home}
        />
      );
    }
    case "allowed":
      return <>{children}</>;
  }
}
