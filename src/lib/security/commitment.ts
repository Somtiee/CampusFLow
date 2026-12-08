import { concatBytes, randomBytes, sha256, toHex, utf8 } from "./encoding";

/**
 * Salted cryptographic commitments for anchoring private off-chain records
 * on-chain without revealing them.
 *
 *   commitment = SHA-256( "campusflow:commitment:v1:" || kind || "\n"
 *                         || salt[32] || canonicalJson(record) )
 *
 * - `salt` is 32 bytes from a CSPRNG, generated per record and stored only in
 *   the private database. Without it, an observer cannot brute-force
 *   predictable fields (student numbers, names, dates) from the public hash.
 * - `kind` domain-separates commitment types (e.g. "service_request",
 *   "verification_request") so a hash for one can't be replayed as another.
 * - `canonicalJson` makes the encoding deterministic.
 *
 * Only the hex commitment goes on-chain. Never the record, never the salt,
 * never a document URL.
 */

export const COMMITMENT_SALT_BYTES = 32;
const COMMITMENT_DOMAIN = "campusflow:commitment:v1:";

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | CanonicalValue[]
  | { [key: string]: CanonicalValue };

export function generateCommitmentSalt(): Uint8Array {
  return randomBytes(COMMITMENT_SALT_BYTES);
}

/** Deterministic JSON: sorted object keys, no whitespace, finite numbers only. */
export function canonicalJson(value: CanonicalValue): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Non-finite number in commitment payload");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  throw new TypeError("Unsupported value in commitment payload");
}

export async function computeCommitment(
  kind: string,
  record: CanonicalValue,
  salt: Uint8Array,
): Promise<string> {
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(kind)) throw new TypeError("Invalid commitment kind");
  if (salt.length !== COMMITMENT_SALT_BYTES) throw new RangeError("Commitment salt must be 32 bytes");
  const bytes = concatBytes(utf8(`${COMMITMENT_DOMAIN}${kind}\n`), salt, utf8(canonicalJson(record)));
  return toHex(await sha256(bytes));
}
