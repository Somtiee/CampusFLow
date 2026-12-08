import { describe, expect, it } from "vitest";
import { canonicalJson, computeCommitment, generateCommitmentSalt } from "./commitment";
import { generateSessionToken, hashSessionToken } from "./session-token";

describe("canonicalJson", () => {
  it("sorts keys at every depth", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("rejects non-finite numbers", () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
  });
});

describe("computeCommitment", () => {
  const record = { studentNumber: "2026-00123", service: "transcript" };

  it("is deterministic for the same salt and record regardless of key order", async () => {
    const salt = generateCommitmentSalt();
    const a = await computeCommitment("service_request", record, salt);
    const b = await computeCommitment("service_request", { service: "transcript", studentNumber: "2026-00123" }, salt);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
  });

  it("differs with a different salt (hides predictable data)", async () => {
    const a = await computeCommitment("service_request", record, generateCommitmentSalt());
    const b = await computeCommitment("service_request", record, generateCommitmentSalt());
    expect(a).not.toBe(b);
  });

  it("is domain-separated by kind", async () => {
    const salt = generateCommitmentSalt();
    const a = await computeCommitment("service_request", record, salt);
    const b = await computeCommitment("verification_request", record, salt);
    expect(a).not.toBe(b);
  });

  it("requires a 32-byte salt and a valid kind", async () => {
    await expect(computeCommitment("service_request", record, new Uint8Array(16))).rejects.toThrow();
    await expect(computeCommitment("Bad Kind", record, generateCommitmentSalt())).rejects.toThrow();
  });
});

describe("session tokens", () => {
  const pepper = Buffer.alloc(32, 1).toString("base64");

  it("are random and hash deterministically under the pepper", async () => {
    const t = generateSessionToken();
    expect(t).not.toBe(generateSessionToken());
    const h1 = await hashSessionToken(t, pepper);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashSessionToken(t, pepper)).toBe(h1);
    expect(await hashSessionToken(t, Buffer.alloc(32, 2).toString("base64"))).not.toBe(h1);
  });

  it("refuses a short pepper", async () => {
    await expect(hashSessionToken("t", Buffer.alloc(8).toString("base64"))).rejects.toThrow();
  });
});
