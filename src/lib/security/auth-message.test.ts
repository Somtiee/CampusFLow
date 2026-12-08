import { describe, expect, it } from "vitest";
import { createTestSigner } from "@/test/wallet-signer";
import { buildAuthMessage, generateNonce, parseAuthMessage, type AuthMessageFields } from "./auth-message";

async function fields(): Promise<AuthMessageFields> {
  const { address } = await createTestSigner(3);
  return {
    domain: "localhost:3000",
    uri: "http://localhost:3000",
    address,
    chainId: "onyx-1",
    nonce: generateNonce(),
    issuedAt: new Date("2026-12-08T12:00:00.000Z"),
    expiresAt: new Date("2026-12-08T12:05:00.000Z"),
  };
}

describe("auth message", () => {
  it("generates distinct 256-bit base64url nonces", () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("binds domain, address, chain, nonce and expiry into the text", async () => {
    const f = await fields();
    const message = buildAuthMessage(f);
    expect(message).toContain("localhost:3000 wants you to sign in to CampusFlow");
    expect(message).toContain(f.address);
    expect(message).toContain("Chain ID: onyx-1");
    expect(message).toContain(`Nonce: ${f.nonce}`);
    expect(message).toContain("Expiration Time: 2026-12-08T12:05:00.000Z");
  });

  it("round-trips through parseAuthMessage", async () => {
    const f = await fields();
    expect(parseAuthMessage(buildAuthMessage(f))).toEqual(f);
  });

  it("rejects altered messages when parsing", async () => {
    const message = buildAuthMessage(await fields());
    expect(parseAuthMessage(message.replace("onyx-1", "onyx-1 extra"))).toBeNull();
    expect(parseAuthMessage(`${message}\nInjected: yes`)).toBeNull();
  });

  it("refuses invalid inputs", async () => {
    const f = await fields();
    expect(() => buildAuthMessage({ ...f, address: "g1notanaddress" })).toThrow();
    expect(() => buildAuthMessage({ ...f, nonce: "short" })).toThrow();
    expect(() => buildAuthMessage({ ...f, uri: "https://evil.example" })).toThrow();
    expect(() => buildAuthMessage({ ...f, expiresAt: f.issuedAt })).toThrow();
  });
});
