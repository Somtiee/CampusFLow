import { describe, expect, it } from "vitest";
import { createTestSigner } from "@/test/wallet-signer";
import { isGnoAddress, shortenAddress } from "./address";

describe("isGnoAddress", () => {
  it("accepts a derived g1 address", async () => {
    const { address } = await createTestSigner(5);
    expect(isGnoAddress(address)).toBe(true);
  });

  it("rejects bad checksums, prefixes, case and types", async () => {
    const { address } = await createTestSigner(5);
    const flipped = address.slice(0, -1) + (address.endsWith("q") ? "p" : "q");
    expect(isGnoAddress(flipped)).toBe(false);
    expect(isGnoAddress(address.toUpperCase())).toBe(false);
    expect(isGnoAddress("cosmos1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu")).toBe(false);
    expect(isGnoAddress(42)).toBe(false);
    expect(isGnoAddress("")).toBe(false);
  });

  it("shortens for display", () => {
    expect(shortenAddress("g1abcdefghijklmnopqrstuvwxyz", 4)).toBe("g1ab…wxyz");
  });
});
