import type { RealmReader } from "@/lib/gno/realm-reader";
import type { IdentityStore } from "@/lib/identity/store";
import { hmacSha256, toHex, utf8 } from "@/lib/security/encoding";
import type { DocumentStorage } from "@/lib/storage/documents";
import { apiError, type ApiErrorCode } from "./api-errors";
import type { Decision } from "./authorize";
import type { Principal } from "./principal";
import { resolvePrincipal, type ResolverDeps } from "./principal-resolver";

/**
 * Shared plumbing for the framework-independent handlers (auth,
 * applications, documents). Route files adapt these to Next.js; the
 * integration tests call them directly against PGlite, real signatures and a
 * test-only realm double.
 */
export interface AuthDeps {
  store: IdentityStore;
  /** Null when no realm is configured: nobody holds a chain role. */
  realm: RealmReader | null;
  /** Null when storage isn't configured: document endpoints answer 503. */
  storage: DocumentStorage | null;
  pepper: string;
  challengeTtlSeconds: number;
  idleTtlSeconds: number;
  absoluteTtlSeconds: number;
  roleCacheTtlSeconds: number;
  signedUrlTtlSeconds: number;
  maxDocumentBytes: number;
  institutionEmailDomains: readonly string[];
  /** Canonical origin of this deployment, e.g. https://campusflow.example. */
  appUrl: string;
  /** Chain this deployment accepts, e.g. onyx-1. */
  chainId: string;
  now: () => Date;
}

export interface HandlerResult {
  status: number;
  body: unknown;
  setSessionCookie?: { token: string; maxAge: number };
  clearSessionCookie?: boolean;
}

/** Everything a handler may know about the HTTP request. */
export interface RequestContext {
  origin: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** Fetch metadata (`Sec-Fetch-Site`), when the browser sends it. */
  secFetchSite?: string | null;
  contentType?: string | null;
  /** `X-CampusFlow-Wallet`: the address Adena currently reports. Never a credential. */
  wallet?: string | null;
  /** HTTP method. State-changing methods must carry the wallet header (see authenticate). */
  method?: string | null;
  /** The raw session cookie value. */
  sessionToken?: string | null;
}

export const fail = (status: number, code: ApiErrorCode, fields?: Record<string, string>): HandlerResult => ({
  status,
  body: apiError(code, fields),
});

export function resolverDeps(deps: AuthDeps): ResolverDeps {
  return {
    store: deps.store,
    realm: deps.realm,
    pepper: deps.pepper,
    idleTtlSeconds: deps.idleTtlSeconds,
    roleCacheTtlSeconds: deps.roleCacheTtlSeconds,
    chainId: deps.chainId,
    now: deps.now,
  };
}

/**
 * CSRF defence for every state-changing request:
 *   - Origin must be exactly this deployment's origin;
 *   - Sec-Fetch-Site, when present, must be same-origin;
 *   - JSON endpoints require Content-Type: application/json, which a
 *     cross-site HTML form cannot send (it would need a CORS preflight, which
 *     CampusFlow never answers). Bodyless endpoints (DELETE, token refresh)
 *     read no input, so only the origin checks apply.
 * The session cookie is also SameSite=Lax.
 */
export function checkMutation(
  deps: AuthDeps,
  ctx: RequestContext,
  kind: "json" | "multipart" | "bodyless" = "json",
): HandlerResult | null {
  if (ctx.origin !== new URL(deps.appUrl).origin) return fail(403, "BAD_ORIGIN");
  if (ctx.secFetchSite && ctx.secFetchSite !== "same-origin") return fail(403, "BAD_ORIGIN");
  const type = (ctx.contentType ?? "").toLowerCase();
  if (kind === "json" && !type.startsWith("application/json")) return fail(415, "BAD_CONTENT_TYPE");
  if (kind === "multipart" && !type.startsWith("multipart/form-data")) return fail(415, "BAD_CONTENT_TYPE");
  return null;
}

export async function keyedHash(deps: AuthDeps, value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  const pepper = Uint8Array.from(atob(deps.pepper), (c) => c.charCodeAt(0));
  return toHex(await hmacSha256(pepper, utf8(value))).slice(0, 32);
}

/**
 * Resolves the session into a Principal (roles from the realm) and enforces
 * the wallet binding (docs/WALLET_AUTHENTICATION.md §wallet consistency).
 *
 * The session cookie and its server-side record ARE the authentication: the
 * principal's address comes only from the session the wallet signed for,
 * never from a header or body. `X-CampusFlow-Wallet` is the address Adena
 * currently reports; it proves nothing and is only compared:
 *
 *   - present and different from the session's wallet → the session is
 *     revoked on the spot (WALLET_CHANGED): an account switch in Adena can
 *     never act with the previous account's session;
 *   - missing on a state-changing request (any method but GET/HEAD) → 401
 *     WALLET_HEADER_REQUIRED, session kept (nothing shows another wallet).
 *     CampusFlow's own fetch helper always sends it once a wallet is
 *     connected, so only a request made outside the app omits it.
 *   - GET/HEAD navigations (page loads, document links) cannot carry a
 *     custom header; they rely on the session alone, and on the browser
 *     signing out when Adena reports another account.
 */
export async function authenticate(
  deps: AuthDeps,
  ctx: RequestContext,
  options: { fresh?: boolean; requireWallet?: boolean } = {},
): Promise<{ principal: Principal } | { result: HandlerResult }> {
  const principal = await resolvePrincipal(resolverDeps(deps), ctx.sessionToken ?? undefined, options);
  if (!principal) return { result: { ...fail(401, "UNAUTHENTICATED"), clearSessionCookie: Boolean(ctx.sessionToken) } };
  if (ctx.wallet && ctx.wallet !== principal.address) {
    await deps.store.revokeSessionById(principal.sessionId, "WALLET_CHANGED");
    return { result: { ...fail(401, "WALLET_MISMATCH"), clearSessionCookie: true } };
  }
  const method = (ctx.method ?? "").toUpperCase();
  const mutating = method !== "" && method !== "GET" && method !== "HEAD";
  if (!ctx.wallet && (options.requireWallet ?? mutating)) {
    return { result: fail(401, "WALLET_HEADER_REQUIRED") };
  }
  return { principal };
}

/** Writes an access-audit row; failures to audit fail the request (closed). */
export async function audit(
  deps: AuthDeps,
  principal: Principal | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  decision: Decision,
): Promise<void> {
  await deps.store.recordAccess({
    actor: principal?.address ?? null,
    action,
    resourceType,
    resourceId,
    outcome: decision.allowed ? "ALLOWED" : "DENIED",
    reason: decision.allowed ? null : decision.reason,
  });
}

export const denied = (decision: Extract<Decision, { allowed: false }>): HandlerResult => fail(decision.status, decision.code);

export async function rateLimited(deps: AuthDeps, bucket: string, windowSeconds: number, max: number): Promise<boolean> {
  const r = await deps.store.hitRateLimit(bucket, windowSeconds, max);
  return !r.ok;
}
