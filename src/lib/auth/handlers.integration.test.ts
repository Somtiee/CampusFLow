import { beforeEach, describe, expect, it } from "vitest";
import { CHAIN, createHarness, staffDetails, studentDetails, type Harness } from "@/test/auth-harness";
import { createTestSigner } from "@/test/wallet-signer";
import { handleGetOwnApplication, handleSubmitVerification, handleWithdrawVerification } from "./applications";
import { handleChallenge, handleVerify, VERIFY_ATTEMPTS_PER_WINDOW } from "./handlers";

/**
 * Sign-in and onboarding behaviour beyond the numbered security suite
 * (security.integration.test.ts): rate limits, validation, withdrawal and
 * the off-chain account lock. PGlite + real signatures + FakeRealm.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

describe("rate limiting", () => {
  it("limits challenges per address", async () => {
    const signer = await createTestSigner(17);
    for (let i = 0; i < 10; i++) {
      expect((await handleChallenge(h.deps, { ...h.ctx, ip: `198.51.100.${i}` }, { address: signer.address, chainId: CHAIN })).status).toBe(200);
    }
    expect((await handleChallenge(h.deps, h.ctx, { address: signer.address, chainId: CHAIN })).status).toBe(429);
  });

  it("limits verification attempts per IP", async () => {
    const ctx = { ...h.ctx, ip: "192.0.2.55" };
    for (let i = 0; i < VERIFY_ATTEMPTS_PER_WINDOW; i++) {
      expect(code(await handleVerify(h.deps, ctx, { nonce: "x".repeat(43), proof: {} }))).toBe("CHALLENGE_NOT_FOUND");
    }
    expect(code(await handleVerify(h.deps, ctx, { nonce: "x".repeat(43), proof: {} }))).toBe("RATE_LIMITED");
    // Other clients are unaffected.
    expect(code(await handleVerify(h.deps, h.ctx, { nonce: "x".repeat(43), proof: {} }))).toBe("CHALLENGE_NOT_FOUND");
  });
});

describe("onboarding", () => {
  it("moves a wallet to PENDING_VERIFICATION, returns the realm call to sign and allows withdrawal before registration", async () => {
    const { token } = await h.signIn(21);
    const res = await handleSubmitVerification(h.deps, h.as(token), { kind: "STUDENT", details: studentDetails });
    expect(res.status).toBe(201);
    const body = res.body as { commitment: string; chainAction: { func: string; args: string[]; pkgPath: string } };
    expect(body.chainAction).toMatchObject({ func: "RegisterStudent", args: [body.commitment], pkgPath: h.realm.realmPath });

    const p = await h.principalOf(token);
    expect(p?.accessState).toBe("PENDING_VERIFICATION");
    expect(p?.onboarding.open).toMatchObject({ kind: "STUDENT", chainRegistered: false });

    // Only a salted commitment accompanies the private details.
    const row = await h.db.query<{ commitment: string; salt: number }>(
      "select commitment, octet_length(commitment_salt) as salt from student_verifications",
    );
    expect(row.rows[0]).toMatchObject({ commitment: body.commitment, salt: 32 });

    const own = await handleGetOwnApplication(h.deps, h.as(token));
    expect(own.body).toMatchObject({ open: { commitment: body.commitment, chainRegistered: false, documents: [] } });

    expect((await handleWithdrawVerification(h.deps, h.as(token, { contentType: null }))).status).toBe(200);
    expect((await h.principalOf(token))?.accessState).toBe("CONNECTED");
  });

  it("refuses an off-chain withdrawal once the application is registered on chain", async () => {
    const { signer, token } = await h.signIn(22);
    const res = await handleSubmitVerification(h.deps, h.as(token), { kind: "STAFF", details: staffDetails("REGISTRY") });
    const { id, commitment } = res.body as { id: string; commitment: string };
    h.realm.register(signer.address, "STAFF", commitment);
    await h.store.markChainRegistered(signer.address, id, null);
    expect(code(await handleWithdrawVerification(h.deps, h.as(token, { contentType: null })))).toBe("CHAIN_REGISTERED");
  });

  it("returns field errors and enforces institutional email domains", async () => {
    const { token } = await h.signIn(23);
    const bad = await handleSubmitVerification(h.deps, h.as(token), {
      kind: "STUDENT",
      details: { ...studentDetails, studentNumber: "!!", consent: false },
    });
    expect(bad.status).toBe(422);
    expect(Object.keys((bad.body as { error: { fields: object } }).error.fields)).toEqual(
      expect.arrayContaining(["studentNumber", "consent"]),
    );
    const restricted = { ...h.deps, institutionEmailDomains: ["campus.example"] };
    expect(code(await handleSubmitVerification(restricted, h.as(token), { kind: "STUDENT", details: studentDetails }))).toBe(
      "EMAIL_DOMAIN_NOT_ALLOWED",
    );
  });

  it("requires a session", async () => {
    expect((await handleSubmitVerification(h.deps, h.as(null), { kind: "STUDENT", details: studentDetails })).status).toBe(401);
  });

  it("blocks institution staff from opening applications", async () => {
    const admin = await h.admin(24);
    expect(code(await handleSubmitVerification(h.deps, h.as(admin.token), { kind: "STAFF", details: staffDetails() }))).toBe(
      "ALREADY_AFFILIATED",
    );
  });
});

describe("off-chain account lock", () => {
  it("can only remove access: a locked wallet is SUSPENDED even with a chain role", async () => {
    const admin = await h.admin(25);
    await h.db.query("update wallet_accounts set status = 'SUSPENDED' where address = $1", [admin.signer.address]);
    const p = await h.principalOf(admin.token, true);
    expect(p?.accessState).toBe("SUSPENDED");
    expect((await handleSubmitVerification(h.deps, h.as(admin.token), { kind: "STUDENT", details: studentDetails })).status).toBe(403);
  });
});
