import "server-only";
import { cookies } from "next/headers";
import type { GnoAddress } from "@/lib/wallet/address";
import { can, type AccessState, type Permission } from "./access";
import { SESSION_COOKIE_NAME } from "./constants";

/**
 * Data Access Layer entry point for identity. Every server component, route
 * handler and server action that touches protected data must obtain the
 * principal from here, never from request bodies, query strings or headers.
 */
export interface Principal {
  sessionId: string;
  address: GnoAddress;
  chainId: string;
  accessState: AccessState;
  /** Departments the principal is scoped to (staff roles only). */
  departmentIds: readonly string[];
}

/**
 * Resolve the current session.
 *
 * FOUNDATION STATE (Prompt 01): the session store does not exist yet, so no
 * cookie can map to a valid session and this always returns null. Every
 * protected route therefore redirects to /connect. Prompt 02 implements the
 * lookup: HMAC the cookie token, load the session row, enforce idle and
 * absolute expiry and revocation, reload the access state, and slide the
 * idle window.
 */
export async function getPrincipal(): Promise<Principal | null> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return null;
}

export class AuthorizationError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthorizationError";
  }
}

/**
 * For route handlers and server actions: returns the principal or throws an
 * AuthorizationError (401 without a session, 403 without the permission).
 */
export async function requirePermission(permission: Permission): Promise<Principal> {
  const principal = await getPrincipal();
  if (!principal) throw new AuthorizationError(401, "Authentication required");
  if (!can(principal.accessState, permission)) {
    throw new AuthorizationError(403, "Not permitted");
  }
  return principal;
}
