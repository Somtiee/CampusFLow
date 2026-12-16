import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl, gnoNetwork } from "@/lib/config/network";
import { getServerEnv, ServerConfigError } from "@/lib/config/server-env";
import { getRealmReader } from "@/lib/gno/server";
import { getIdentityStore } from "@/lib/identity/server";
import type { DocumentStorage } from "@/lib/storage/documents";
import { createSupabaseDocumentStorage } from "@/lib/storage/supabase-storage";
import { WALLET_HEADER } from "@/lib/http/fetch-json";
import { apiError } from "./api-errors";
import { SESSION_COOKIE_NAME } from "./constants";
import type { AuthDeps, HandlerResult, RequestContext } from "./handler-kit";

let storage: DocumentStorage | undefined;

/** Builds handler dependencies from server configuration (fails closed). */
export function getAuthDeps(): AuthDeps {
  const env = getServerEnv();
  storage ??= createSupabaseDocumentStorage();
  return {
    store: getIdentityStore(),
    realm: getRealmReader(),
    storage,
    pepper: env.SESSION_TOKEN_PEPPER,
    challengeTtlSeconds: env.AUTH_CHALLENGE_TTL_SECONDS,
    idleTtlSeconds: env.SESSION_IDLE_TTL_SECONDS,
    absoluteTtlSeconds: env.SESSION_ABSOLUTE_TTL_SECONDS,
    roleCacheTtlSeconds: env.ROLE_CACHE_TTL_SECONDS,
    signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
    maxDocumentBytes: env.DOCUMENT_MAX_BYTES,
    institutionEmailDomains: env.INSTITUTION_EMAIL_DOMAINS,
    appUrl,
    chainId: gnoNetwork.chainId,
    now: () => new Date(),
  };
}

/** Everything handlers may read from the HTTP request; nothing else reaches them. */
export function requestContext(request: NextRequest): RequestContext {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    origin: request.headers.get("origin"),
    ip: forwarded || request.headers.get("x-real-ip"),
    userAgent: request.headers.get("user-agent"),
    secFetchSite: request.headers.get("sec-fetch-site"),
    contentType: request.headers.get("content-type"),
    wallet: request.headers.get(WALLET_HEADER),
    method: request.method,
    sessionToken: request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null,
  };
}

export async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function toResponse(result: HandlerResult): NextResponse {
  const response = NextResponse.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
  if (result.setSessionCookie) {
    response.cookies.set(SESSION_COOKIE_NAME, result.setSessionCookie.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: result.setSessionCookie.maxAge,
    });
  }
  if (result.clearSessionCookie) {
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  }
  return response;
}

/** Runs a handler, mapping missing configuration and store failures to 503. */
export async function runHandler(fn: () => Promise<HandlerResult>): Promise<NextResponse> {
  try {
    return toResponse(await fn());
  } catch (error) {
    if (error instanceof ServerConfigError) {
      console.error("[auth]", error.message);
      return toResponse({ status: 503, body: apiError("NOT_CONFIGURED") });
    }
    console.error("[auth] handler failed:", error instanceof Error ? error.message : error);
    return toResponse({ status: 503, body: apiError("SERVICE_UNAVAILABLE") });
  }
}
