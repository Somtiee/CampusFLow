import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";

/**
 * Optimistic gate for protected portals: a request without a session cookie
 * is redirected to /connect before any rendering happens.
 *
 * This is NOT the authorisation boundary. A present cookie proves nothing;
 * the PortalGate (pages) and requirePermission (route handlers, server
 * actions) validate the session against the server-side store on every
 * request.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE_NAME)) {
    return NextResponse.next();
  }
  const url = request.nextUrl.clone();
  url.pathname = "/connect";
  url.search = "";
  url.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/onboarding/:path*",
    "/student/:path*",
    "/staff/:path*",
    "/department/:path*",
    "/admin/:path*",
  ],
};
