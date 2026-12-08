import { hmacSha256, randomBytes, toBase64Url, toHex, utf8 } from "./encoding";

/**
 * Opaque session tokens.
 *
 * The browser holds a random 256-bit token in an HttpOnly cookie. The
 * database stores only HMAC-SHA256(pepper, token), so neither a database leak
 * nor a pepper leak alone yields a usable session.
 */
export function generateSessionToken(): string {
  return toBase64Url(randomBytes(32));
}

export async function hashSessionToken(token: string, pepperBase64: string): Promise<string> {
  const pepper = Uint8Array.from(atob(pepperBase64), (c) => c.charCodeAt(0));
  if (pepper.length < 32) throw new RangeError("Session pepper must be at least 32 bytes");
  return toHex(await hmacSha256(pepper, utf8(token)));
}
