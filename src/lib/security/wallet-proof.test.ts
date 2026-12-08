import { describe, expect, it } from "vitest";
import { createTestSigner } from "@/test/wallet-signer";
import { buildAuthMessage, generateNonce } from "./auth-message";
import { verifyWalletProof, type StoredChallenge } from "./wallet-proof";

const CHAIN = "onyx-1";
const DOMAIN = "campusflow.test";
const NOW = new Date("2026-12-08T12:00:00.000Z");

async function setup(seed = 7) {
  const signer = await createTestSigner(seed);
  const issuedAt = new Date(NOW.getTime() - 10_000);
  const expiresAt = new Date(NOW.getTime() + 290_000);
  const message = buildAuthMessage({
    domain: DOMAIN,
    uri: `https://${DOMAIN}`,
    address: signer.address,
    chainId: CHAIN,
    nonce: generateNonce(),
    issuedAt,
    expiresAt,
  });
  const challenge: StoredChallenge = {
    nonce: "n",
    address: signer.address,
    chainId: CHAIN,
    domain: DOMAIN,
    message,
    issuedAt,
    expiresAt,
    consumedAt: null,
  };
  return { signer, challenge, message };
}

const verify = (challenge: StoredChallenge, proof: unknown, now = NOW) =>
  verifyWalletProof({ challenge, proof, expectedDomain: DOMAIN, expectedChainId: CHAIN, now });

describe("verifyWalletProof", () => {
  it("accepts a valid ADR-036 proof over the issued message", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    await expect(verify(challenge, proof)).resolves.toEqual({
      ok: true,
      address: signer.address,
      chainId: CHAIN,
    });
  });

  it("rejects a proof signed over a different message (other nonce)", async () => {
    const { signer, challenge } = await setup();
    const other = challenge.message.replace(/Nonce: .+/, `Nonce: ${generateNonce()}`);
    const proof = await signer.signArbitrary(CHAIN, other);
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "INVALID_SIGNATURE" });
  });

  it("rejects a proof bound to a different chain", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary("gnoland1", message);
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "INVALID_SIGNATURE" });
  });

  it("rejects a proof from a different wallet than the challenge names", async () => {
    const { challenge, message } = await setup(7);
    const attacker = await createTestSigner(9);
    const proof = await attacker.signArbitrary(CHAIN, message);
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "INVALID_SIGNATURE" });
  });

  it("rejects a forged signer field that does not match the public key", async () => {
    const { challenge, message } = await setup(7);
    const attacker = await createTestSigner(9);
    // Attacker signs a document claiming the victim's address with their own key.
    const proof = await attacker.signArbitrary(CHAIN, message, challenge.address);
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "INVALID_SIGNATURE" });
  });

  it("rejects a tampered signature", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    const bytes = Buffer.from(proof.signature.signature, "base64");
    bytes[10] ^= 0x01;
    proof.signature.signature = bytes.toString("base64");
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "INVALID_SIGNATURE" });
  });

  it("rejects an expired challenge even with a valid signature", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    await expect(verify(challenge, proof, challenge.expiresAt)).resolves.toEqual({
      ok: false,
      reason: "CHALLENGE_EXPIRED",
    });
  });

  it("rejects a replayed (already consumed) challenge", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    await expect(verify({ ...challenge, consumedAt: NOW }, proof)).resolves.toEqual({
      ok: false,
      reason: "CHALLENGE_CONSUMED",
    });
  });

  it("rejects a challenge issued for another domain", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    await expect(verify({ ...challenge, domain: "evil.test" }, proof)).resolves.toEqual({
      ok: false,
      reason: "DOMAIN_MISMATCH",
    });
  });

  it("rejects a challenge issued for another chain", async () => {
    const { signer, challenge, message } = await setup();
    const proof = await signer.signArbitrary(CHAIN, message);
    await expect(verify({ ...challenge, chainId: "dev" }, proof)).resolves.toEqual({
      ok: false,
      reason: "CHAIN_MISMATCH",
    });
  });

  it.each([null, "x", {}, { signed: {}, signature: {} }])("rejects malformed proof %#", async (proof) => {
    const { challenge } = await setup();
    await expect(verify(challenge, proof)).resolves.toEqual({ ok: false, reason: "MALFORMED_PROOF" });
  });
});
