/**
 * Auth constants shared by proxy.ts (optimistic checks) and the server data
 * layer (authoritative checks). No secrets here.
 */

/**
 * `__Host-` prefix forces Secure, Path=/ and no Domain attribute, so the
 * cookie can't be set by or leaked to subdomains. Browsers require HTTPS for
 * it, so development on plain http://localhost uses an unprefixed name.
 */
export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === "production" ? "__Host-campusflow_session" : "campusflow_session";

/** Route prefixes that require an authenticated wallet session. */
export const PROTECTED_PREFIXES = ["/onboarding", "/student", "/staff", "/department", "/admin"] as const;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Only allow same-site relative paths as post-sign-in destinations, to
 * prevent open redirects (`//evil.example`, `/\evil.example`, absolute URLs).
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return null;
  }
  return isProtectedPath(value.split(/[?#]/)[0]) ? value : null;
}
