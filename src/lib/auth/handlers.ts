import { z } from "zod";
import { buildAuthMessage, generateNonce } from "@/lib/security/auth-message";
import { generateSessionToken, hashSessionToken } from "@/lib/security/session-token";
import { verifyWalletProof } from "@/lib/security/wallet-proof";
import { isGnoAddress } from "@/lib/wallet/address";
import {
  authenticate,
  checkMutation,
  fail,
  keyedHash,
  rateLimited,
  resolverDeps,
  type AuthDeps,
  type HandlerResult,
  type RequestContext,
} from "./handler-kit";
import { toSessionSummary } from "./principal";
import { resolvePrincipal } from "./principal-resolver";

export type { AuthDeps, HandlerResult, RequestContext } from "./handler-kit";

/**
 * Wallet sign-in and session handlers (framework-independent). Route files
 * adapt them to Next.js; tests call them directly against a real Postgres
 * (PGlite) store and real secp256k1 signatures.
 */

// ── POST /api/auth/challenge ─────────────────────────────────────────────────
const challengeBody = z.object({ address: z.string().max(90), chainId: z.string().max(64) });

export async function handleChallenge(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;

  const parsed = challengeBody.safeParse(body);
  if (!parsed.success) return fail(400, "INVALID_REQUEST");
  const { address, chainId } = parsed.data;
  if (!isGnoAddress(address)) return fail(400, "INVALID_ADDRESS");
  if (chainId !== deps.chainId) return fail(400, "WRONG_CHAIN");

  const url = new URL(deps.appUrl);
  const issuedAt = deps.now();
  const expiresAt = new Date(issuedAt.getTime() + deps.challengeTtlSeconds * 1000);
  const nonce = generateNonce();
  const message = buildAuthMessage({ domain: url.host, uri: url.origin, address, chainId, nonce, issuedAt, expiresAt });
  const ipHash = await keyedHash(deps, ctx.ip);

  const result = await deps.store.issueChallenge({
    nonce,
    address,
    chainId,
    domain: url.host,
    message,
    issuedAt,
    expiresAt,
    ipHash,
  });
  if (!result.ok) {
    await deps.store.recordAuthEvent({ type: "RATE_LIMITED", address, reason: "challenge", ipHash });
    return fail(429, "RATE_LIMITED");
  }
  await deps.store.recordAuthEvent({ type: "CHALLENGE_ISSUED", address, ipHash });
  return { status: 200, body: { nonce, message, expiresAt: expiresAt.toISOString() } };
}

// ── POST /api/auth/verify ────────────────────────────────────────────────────
const verifyBody = z.object({ nonce: z.string().min(32).max(64), proof: z.unknown() });

/** Verification attempts per IP (successful or not) in a 10-minute window. */
export const VERIFY_ATTEMPTS_PER_WINDOW = 30;

export async function handleVerify(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;

  const ipHash = await keyedHash(deps, ctx.ip);
  const userAgentHash = await keyedHash(deps, ctx.userAgent);
  if (ipHash && (await rateLimited(deps, `verify:ip:${ipHash}`, 600, VERIFY_ATTEMPTS_PER_WINDOW))) {
    await deps.store.recordAuthEvent({ type: "RATE_LIMITED", address: null, reason: "verify", ipHash });
    return fail(429, "RATE_LIMITED");
  }

  const parsed = verifyBody.safeParse(body);
  if (!parsed.success) return fail(400, "INVALID_REQUEST");

  const challenge = await deps.store.getChallenge(parsed.data.nonce);
  if (!challenge) {
    await deps.store.recordAuthEvent({ type: "SIGN_IN_FAILED", address: null, reason: "CHALLENGE_NOT_FOUND", ipHash, userAgentHash });
    return fail(401, "CHALLENGE_NOT_FOUND");
  }

  const verdict = await verifyWalletProof({
    challenge: {
      nonce: challenge.nonce,
      address: challenge.address,
      chainId: challenge.chain_id,
      domain: challenge.domain,
      message: challenge.message,
      issuedAt: challenge.issued_at,
      expiresAt: challenge.expires_at,
      consumedAt: challenge.consumed_at,
    },
    proof: parsed.data.proof,
    expectedDomain: new URL(deps.appUrl).host,
    expectedChainId: deps.chainId,
    now: deps.now(),
  });
  if (!verdict.ok) {
    await deps.store.recordAuthEvent({
      type: "SIGN_IN_FAILED",
      address: challenge.address,
      reason: verdict.reason,
      ipHash,
      userAgentHash,
    });
    return fail(401, verdict.reason);
  }

  const token = generateSessionToken();
  const tokenHash = await hashSessionToken(token, deps.pepper);
  const completed = await deps.store.completeSignIn({
    nonce: challenge.nonce,
    address: verdict.address,
    chainId: verdict.chainId,
    tokenHash,
    idleSeconds: deps.idleTtlSeconds,
    absoluteSeconds: deps.absoluteTtlSeconds,
    userAgentHash,
  });
  if (!completed.ok) {
    await deps.store.recordAuthEvent({
      type: "SIGN_IN_FAILED",
      address: verdict.address,
      reason: "CHALLENGE_CONSUMED",
      ipHash,
      userAgentHash,
    });
    return fail(401, "CHALLENGE_CONSUMED");
  }

  // Roles are read from the realm now, so the first response is accurate.
  const principal = await resolvePrincipal(resolverDeps(deps), token, { fresh: true });
  if (!principal) return fail(503, "SERVICE_UNAVAILABLE");

  return {
    status: 200,
    body: toSessionSummary(principal),
    setSessionCookie: { token, maxAge: deps.absoluteTtlSeconds },
  };
}

// ── POST /api/auth/session/refresh ───────────────────────────────────────────
/**
 * Rotates the session token: a fresh random token replaces the old one (the
 * old value stops working immediately). The absolute lifetime is unchanged.
 */
export async function handleRefresh(deps: AuthDeps, ctx: RequestContext): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx, "bodyless");
  if (bad) return bad;
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;

  const token = generateSessionToken();
  const rotated = await deps.store.rotateSession(
    await hashSessionToken(ctx.sessionToken as string, deps.pepper),
    await hashSessionToken(token, deps.pepper),
    deps.idleTtlSeconds,
  );
  if (!rotated.ok) return { ...fail(401, "UNAUTHENTICATED"), clearSessionCookie: true };

  const remaining = Math.max(
    0,
    Math.floor((Date.parse(auth.principal.sessionAbsoluteExpiresAt) - deps.now().getTime()) / 1000),
  );
  const principal = await resolvePrincipal(resolverDeps(deps), token);
  return {
    status: 200,
    body: toSessionSummary(principal),
    setSessionCookie: { token, maxAge: remaining },
  };
}

// ── POST /api/auth/logout ────────────────────────────────────────────────────
const LOGOUT_REASONS = ["SIGN_OUT", "WALLET_CHANGED", "NETWORK_CHANGED", "WALLET_LOCKED", "WALLET_DISCONNECTED"] as const;
const logoutBody = z.object({ reason: z.enum(LOGOUT_REASONS).optional() }).nullable().catch(null);

/** Ends this session, or with `everywhere` every session of the wallet. */
export async function handleLogout(
  deps: AuthDeps,
  ctx: RequestContext,
  body: unknown,
  options: { everywhere?: boolean } = {},
): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const reason = logoutBody.parse(body)?.reason ?? "SIGN_OUT";
  const token = ctx.sessionToken;

  if (options.everywhere && token) {
    const principal = await resolvePrincipal(resolverDeps(deps), token);
    if (principal) await deps.store.revokeAllSessions(principal.address, "SIGN_OUT_EVERYWHERE");
  } else if (token) {
    await deps.store.revokeSession(await hashSessionToken(token, deps.pepper), reason);
  }
  return { status: 200, body: { authenticated: false }, clearSessionCookie: true };
}

// ── GET /api/auth/session ────────────────────────────────────────────────────
export async function handleSession(deps: AuthDeps, ctx: RequestContext): Promise<HandlerResult> {
  const principal = await resolvePrincipal(resolverDeps(deps), ctx.sessionToken ?? undefined);
  return { status: 200, body: toSessionSummary(principal), clearSessionCookie: !principal && Boolean(ctx.sessionToken) };
}
