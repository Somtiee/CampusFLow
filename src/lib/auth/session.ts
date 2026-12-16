import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { gnoNetwork } from "@/lib/config/network";
import { getServerEnv } from "@/lib/config/server-env";
import { getRealmReader } from "@/lib/gno/server";
import { getIdentityStore } from "@/lib/identity/server";
import { can, type Permission } from "./access";
import { SESSION_COOKIE_NAME } from "./constants";
import type { Principal } from "./principal";
import { resolvePrincipal, type ResolverDeps } from "./principal-resolver";

export type { Principal } from "./principal";

export function getResolverDeps(): ResolverDeps {
  const env = getServerEnv();
  return {
    store: getIdentityStore(),
    realm: getRealmReader(),
    pepper: env.SESSION_TOKEN_PEPPER,
    idleTtlSeconds: env.SESSION_IDLE_TTL_SECONDS,
    roleCacheTtlSeconds: env.ROLE_CACHE_TTL_SECONDS,
    chainId: gnoNetwork.chainId,
    now: () => new Date(),
  };
}

async function resolve(fresh: boolean): Promise<Principal | null> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  try {
    return await resolvePrincipal(getResolverDeps(), token, { fresh });
  } catch (error) {
    console.error("[auth] session resolution failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Data Access Layer entry point for identity. Every server component, route
 * handler and server action that touches protected data must obtain the
 * principal from here, never from request bodies, query strings or headers.
 *
 * Resolution: cookie token → HMAC(pepper) → session row (unexpired,
 * unrevoked, absolute lifetime respected; idle window slides) → roles from
 * the CampusFlow realm (or its mirror, if younger than ROLE_CACHE_TTL_SECONDS)
 * → access state. Any failure (missing configuration, database error, wrong
 * chain) yields null: fail closed. An unreadable realm yields no chain role.
 *
 * Deduplicated per request with React `cache`. Deliberately not cached across
 * requests, so suspension and revocation take effect on the next request.
 */
export const getPrincipal = cache(() => resolve(false));

/**
 * Like getPrincipal, but always re-reads the realm. Use before sensitive
 * operations: approvals, role grants, reading another person's documents.
 */
export const getFreshPrincipal = cache(() => resolve(true));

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
