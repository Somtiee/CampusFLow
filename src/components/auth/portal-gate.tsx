import "server-only";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PORTAL_ACCESS, homePortalFor, portalPath, type Portal } from "@/lib/auth/access";
import { getPrincipal } from "@/lib/auth/session";

/**
 * Authoritative server-side gate for a portal segment. Children are rendered
 * only after the session has been resolved and the access state checked, so
 * no protected markup is ever sent to an unauthenticated or unauthorised
 * client. Render it inside <Suspense> (Cache Components requirement for
 * request-time cookie reads).
 *
 * This gates the page; it does not replace per-request authorisation in route
 * handlers and server actions (`requirePermission`).
 */
export async function PortalGate({
  portal,
  children,
}: {
  portal: Exclude<Portal, "suspended">;
  children: ReactNode;
}) {
  const principal = await getPrincipal();
  if (!principal) redirect("/connect");

  if (!PORTAL_ACCESS[portal].includes(principal.accessState)) {
    redirect(portalPath(homePortalFor(principal.accessState)));
  }

  return <>{children}</>;
}
