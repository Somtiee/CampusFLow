import "server-only";
import { PORTAL_ACCESS, type Portal } from "./access";
import { getPrincipal, type Principal } from "./session";

export type PortalAccess =
  | { kind: "unauthenticated" }
  | { kind: "suspended"; principal: Principal }
  | { kind: "denied"; principal: Principal }
  | { kind: "allowed"; principal: Principal };

/**
 * Server-side portal authorisation, used by the portal layout gate AND by
 * every page that loads data (layouts and pages render in parallel, so a
 * page must never rely on its layout having checked first).
 */
export async function getPortalAccess(portal: Exclude<Portal, "suspended">): Promise<PortalAccess> {
  const principal = await getPrincipal();
  if (!principal) return { kind: "unauthenticated" };
  if (principal.accessState === "SUSPENDED") return { kind: "suspended", principal };
  if (!PORTAL_ACCESS[portal].includes(principal.accessState)) return { kind: "denied", principal };
  return { kind: "allowed", principal };
}

/** For pages: the principal if this portal is allowed, otherwise null (the layout gate renders the outcome). */
export async function portalPrincipal(portal: Exclude<Portal, "suspended">): Promise<Principal | null> {
  const access = await getPortalAccess(portal);
  return access.kind === "allowed" ? access.principal : null;
}
