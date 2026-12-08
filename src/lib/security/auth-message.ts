import { isGnoAddress } from "@/lib/wallet/address";
import { randomBytes, toBase64Url, utf8 } from "./encoding";

/**
 * CampusFlow wallet sign-in message.
 *
 * The browser asks Adena to sign this text with `signArbitrary` (ADR-036,
 * `sign/MsgSignData`). Adena wraps it in a sign document bound to the
 * wallet's current chain id; that document can never be broadcast as a
 * transaction, so signing it costs nothing and moves nothing.
 *
 * The server stores the exact message it issued and later requires the proof
 * to cover byte-for-byte the same text, so every field below (domain, origin,
 * chain, nonce, expiry) is cryptographically bound by the signature.
 *
 * The layout follows the familiar EIP-4361 ("Sign-In with Ethereum") shape so
 * that users can read what they are approving.
 */

export const AUTH_MESSAGE_VERSION = "1";
export const AUTH_STATEMENT =
  "Sign in to CampusFlow. This proves you control this wallet. It is not a transaction: it costs no fees and moves no funds.";

/** Adena rejects `signArbitrary` data larger than this (MAX_ARBITRARY_MESSAGE_BYTES). */
export const MAX_AUTH_MESSAGE_BYTES = 4096;

export interface AuthMessageFields {
  /** Host (and port) of the CampusFlow deployment, e.g. `campusflow.example` or `localhost:3000`. */
  domain: string;
  /** Full origin, e.g. `https://campusflow.example`. */
  uri: string;
  address: string;
  chainId: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
}

/** 256-bit unpredictable nonce, base64url. */
export function generateNonce(): string {
  return toBase64Url(randomBytes(32));
}

export function buildAuthMessage(fields: AuthMessageFields): string {
  if (!isGnoAddress(fields.address)) throw new TypeError("Invalid Gno address");
  if (!/^[A-Za-z0-9_-]{32,}$/.test(fields.nonce)) throw new TypeError("Invalid nonce");
  if (fields.expiresAt <= fields.issuedAt) throw new RangeError("Expiry must follow issue time");
  const origin = new URL(fields.uri);
  if (origin.host !== fields.domain) throw new TypeError("URI host must match domain");

  const message = [
    `${fields.domain} wants you to sign in to CampusFlow with your Gno account:`,
    fields.address,
    "",
    AUTH_STATEMENT,
    "",
    `URI: ${origin.origin}`,
    `Version: ${AUTH_MESSAGE_VERSION}`,
    `Chain ID: ${fields.chainId}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${fields.issuedAt.toISOString()}`,
    `Expiration Time: ${fields.expiresAt.toISOString()}`,
  ].join("\n");

  if (utf8(message).length > MAX_AUTH_MESSAGE_BYTES) {
    throw new RangeError("Auth message exceeds wallet size limit");
  }
  return message;
}

const MESSAGE_PATTERN = new RegExp(
  [
    "^(?<domain>[^\\s]+) wants you to sign in to CampusFlow with your Gno account:",
    "(?<address>g1[0-9a-z]+)",
    "",
    escapeRegExp(AUTH_STATEMENT),
    "",
    "URI: (?<uri>[^\\s]+)",
    `Version: ${AUTH_MESSAGE_VERSION}`,
    "Chain ID: (?<chainId>[^\\s]+)",
    "Nonce: (?<nonce>[A-Za-z0-9_-]+)",
    "Issued At: (?<issuedAt>[^\\s]+)",
    "Expiration Time: (?<expiresAt>[^\\s]+)$",
  ].join("\\n"),
);

/**
 * Parses a message produced by `buildAuthMessage`. Returns null for anything
 * that is not exactly in that format. Used for display and defence in depth;
 * the server's primary check is exact equality with the stored message.
 */
export function parseAuthMessage(message: string): AuthMessageFields | null {
  const match = MESSAGE_PATTERN.exec(message);
  if (!match?.groups) return null;
  const g = match.groups as Record<string, string>;
  const issuedAt = new Date(g.issuedAt);
  const expiresAt = new Date(g.expiresAt);
  if (Number.isNaN(issuedAt.getTime()) || Number.isNaN(expiresAt.getTime())) return null;
  const fields: AuthMessageFields = {
    domain: g.domain,
    uri: g.uri,
    address: g.address,
    chainId: g.chainId,
    nonce: g.nonce,
    issuedAt,
    expiresAt,
  };
  try {
    return buildAuthMessage(fields) === message ? fields : null;
  } catch {
    return null;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
