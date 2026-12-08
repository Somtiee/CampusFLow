import { fromBech32 } from "@cosmjs/encoding";

export const GNO_ADDRESS_PREFIX = "g";

/** A bech32 Gno account address (`g1…`). Branded so raw strings must be validated first. */
export type GnoAddress = string & { readonly __brand: "GnoAddress" };

/**
 * Validates a Gno account address: bech32 checksum, `g` prefix, 20-byte
 * payload, lowercase canonical form. Never trust an unvalidated address.
 */
export function isGnoAddress(value: unknown): value is GnoAddress {
  if (typeof value !== "string" || value.length > 90) return false;
  if (value !== value.toLowerCase()) return false;
  try {
    // cosmjs 0.39 requires an explicit limit (its Infinity default throws).
    // 90 is the BIP-173 maximum, as used by @adena-wallet/sdk.
    const { prefix, data } = fromBech32(value, 90);
    return prefix === GNO_ADDRESS_PREFIX && data.length === 20;
  } catch {
    return false;
  }
}

export function parseGnoAddress(value: unknown): GnoAddress {
  if (!isGnoAddress(value)) {
    throw new TypeError("Invalid Gno address");
  }
  return value;
}

/** `g1abcd…wxyz` for display. Never use the shortened form as an identifier. */
export function shortenAddress(address: string, visible = 6): string {
  if (address.length <= visible * 2 + 1) return address;
  return `${address.slice(0, visible)}…${address.slice(-visible)}`;
}
