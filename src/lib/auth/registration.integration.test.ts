import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, staffDetails, studentDetails, type Harness } from "@/test/auth-harness";
import { unknownTxHash } from "@/test/fake-realm";
import { createTestSigner } from "@/test/wallet-signer";
import {
  handleConfirmRegistration,
  handleDecideApplication,
  handleGetOwnApplication,
  handleSubmitVerification,
} from "./applications";

/**
 * Prompt 03 — wallet-first registration (RegisterStudent / RegisterStaff).
 *
 * PGlite with the real migrations, real signatures and the FakeRealm double.
 * The realm is the authority: a registration is only confirmed when it shows
 * the account, the server-issued commitment, the realm's own audit entry and
 * (when the node can be asked) the transaction that wrote it.
 */

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

interface SubmitBody {
  id: string;
  kind: "STUDENT" | "STAFF";
  commitment: string;
  chainAction: { pkgPath: string; func: string; args: string[]; caller: string } | null;
  gasPrice: unknown;
}

async function submitStudent(seed: number) {
  const session = await h.signIn(seed);
  const res = await handleSubmitVerification(h.deps, h.as(session.token), { kind: "STUDENT", details: studentDetails });
  expect(res.status).toBe(201);
  return { ...session, body: res.body as SubmitBody };
}

describe("student registration preparation", () => {
  it("returns the exact RegisterStudent call and never invents a fee", async () => {
    const { signer, token, body } = await submitStudent(201);
    expect(body.chainAction).toEqual({
      pkgPath: h.realm.realmPath,
      func: "RegisterStudent",
      args: [body.commitment],
      caller: signer.address,
    });
    // The double has no fee market: the price is null, not a guessed 1 ugnot.
    expect(body).toHaveProperty("gasPrice");
    expect(body.gasPrice).toBeNull();
    // Only a salted commitment reaches the chain; the details stay off-chain.
    expect(JSON.stringify(body.chainAction)).not.toContain(studentDetails.fullName);
    expect((await h.principalOf(token, true))?.accessState).toBe("PENDING_VERIFICATION");
  });
});

describe("registration confirmation", () => {
  it("confirms only after reading the realm, records the server-located hash and stays pending institutionally", async () => {
    const { signer, token, body } = await submitStudent(202);
    const { id, commitment } = body;

    // The applicant registered exactly what the server issued.
    h.realm.register(signer.address, "STUDENT", commitment);
    const txHash = h.realm.lastTxHash();

    const done = await handleConfirmRegistration(h.deps, h.as(token), { txHash });
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ chainRegistered: true, txHash, txStatus: "VERIFIED" });

    const own = await handleGetOwnApplication(h.deps, h.as(token));
    expect(own.body).toMatchObject({
      open: { chainRegistered: true, chainRegisteredTx: txHash, chainAction: null, gasPrice: null },
    });

    const row = await h.db.query<{ chain_registration_tx: string; chain_registered_at: Date | null }>(
      "select chain_registration_tx, chain_registered_at from student_verifications where id = $1",
      [id],
    );
    expect(row.rows[0].chain_registration_tx).toBe(txHash);
    expect(row.rows[0].chain_registered_at).not.toBeNull();

    // On-chain registration is not institutional verification.
    expect((await h.principalOf(token, true))?.accessState).toBe("PENDING_VERIFICATION");
    expect((await h.principalOf(token, true))?.roles).toEqual([]);
    const status = await h.db.query<{ status: string }>("select status from student_verifications where id = $1", [id]);
    expect(status.rows[0].status).toBe("PENDING");

    // A repeat confirmation is idempotent and needs no realm read at all.
    h.realm.available = false;
    const again = await handleConfirmRegistration(h.deps, h.as(token), {});
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ chainRegistered: true, txHash });
  });

  it("finds the genuine transaction when Adena reports no hash", async () => {
    const { signer, token, body } = await submitStudent(203);
    h.realm.register(signer.address, "STUDENT", body.commitment);
    const done = await handleConfirmRegistration(h.deps, h.as(token), {});
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ txHash: h.realm.lastTxHash(), txStatus: "VERIFIED" });
  });

  it("refuses a registration carrying a different commitment and stays unrecorded", async () => {
    const { signer, token, body } = await submitStudent(204);
    h.realm.register(signer.address, "STUDENT", "f".repeat(64));
    expect(code(await handleConfirmRegistration(h.deps, h.as(token), {}))).toBe("CHAIN_STATE_MISMATCH");
    const row = await h.db.query<{ chain_registered_at: Date | null }>(
      "select chain_registered_at from student_verifications where id = $1",
      [body.id],
    );
    expect(row.rows[0].chain_registered_at).toBeNull();
  });

  it("refuses a browser-reported hash that is not the transaction that wrote the registration", async () => {
    const { signer, token, body } = await submitStudent(205);
    h.realm.register(signer.address, "STUDENT", body.commitment);
    const done = await handleConfirmRegistration(h.deps, h.as(token), { txHash: unknownTxHash() });
    expect(done.status).toBe(409);
    expect(code(done)).toBe("TX_MISMATCH");
    const row = await h.db.query<{ chain_registered_at: Date | null }>(
      "select chain_registered_at from student_verifications where id = $1",
      [body.id],
    );
    expect(row.rows[0].chain_registered_at).toBeNull();
  });

  it("reports an authoritative absence only when no transaction was reported", async () => {
    const { token } = await submitStudent(206);
    // Nothing on chain, no reported hash: the client may safely re-sign the
    // same call later (the commitment is reused).
    expect(code(await handleConfirmRegistration(h.deps, h.as(token), {}))).toBe("CHAIN_REGISTRATION_ABSENT");
    // A reported hash may still be in flight: never "safe to resend".
    expect(code(await handleConfirmRegistration(h.deps, h.as(token), { txHash: unknownTxHash() }))).toBe(
      "CHAIN_STATE_MISMATCH",
    );
  });

  it("never reports success while the realm cannot be read, and recovers afterwards", async () => {
    const { signer, token, body } = await submitStudent(207);
    h.realm.available = false;
    const down = await handleConfirmRegistration(h.deps, h.as(token), {});
    expect(down.status).toBe(503);
    expect(code(down)).toBe("CHAIN_UNAVAILABLE");

    h.realm.available = true;
    h.realm.register(signer.address, "STUDENT", body.commitment);
    expect((await handleConfirmRegistration(h.deps, h.as(token), {})).status).toBe(200);
  });

  it("binds confirmation to the session's wallet", async () => {
    const { token } = await submitStudent(208);
    const other = await createTestSigner(9001);
    const mismatch = await handleConfirmRegistration(h.deps, h.as(token, { wallet: other.address }), {});
    expect(mismatch.status).toBe(401);
    expect(code(mismatch)).toBe("WALLET_MISMATCH");
    // The mismatched session is revoked, not merely refused.
    expect((await h.principalOf(token)) ?? null).toBeNull();
  });

  it("reports a failed transaction as TX_FAILED so the same call may be signed again", async () => {
    const { token } = await submitStudent(214);
    h.realm.gasPrice = { amount: 1, denom: "ugnot", gas: 1000 };
    const failedHash = h.realm.failedTx();
    const res = await handleConfirmRegistration(h.deps, h.as(token), { txHash: failedHash });
    expect(res.status).toBe(409);
    expect(code(res)).toBe("TX_FAILED");
    // The chain's gas price travels with TX_FAILED so the client re-signs
    // the same call without guessing; absent a price it is null, never 1.
    expect((res.body as { gasPrice: unknown }).gasPrice).toEqual({ amount: 1, denom: "ugnot", gas: 1000 });
    h.realm.gasPrice = null;
    const noPrice = await handleConfirmRegistration(h.deps, h.as(token), { txHash: h.realm.failedTx() });
    expect(code(noPrice)).toBe("TX_FAILED");
    expect((noPrice.body as { gasPrice: unknown }).gasPrice).toBeNull();
    // A successful transaction that did not record this wallet's registration
    // is a mismatch, never a reason to resend.
    const other = await submitStudent(215);
    const adminSigner = await createTestSigner(216);
    h.realm.bootstrapInstitutionAdmin(adminSigner.address);
    const confirmedHash = h.realm.lastTxHash();
    expect(code(await handleConfirmRegistration(h.deps, h.as(other.token), { txHash: confirmedHash }))).toBe(
      "CHAIN_STATE_MISMATCH",
    );
  });

  it("requires an authenticated session", async () => {
    expect(code(await handleConfirmRegistration(h.deps, h.as(null), {}))).toBe("UNAUTHENTICATED");
    expect(code(await handleConfirmRegistration(h.deps, h.as("not-a-session"), {}))).toBe("UNAUTHENTICATED");
    expect((await handleGetOwnApplication(h.deps, h.as(null))).status).toBe(401);
  });

  it("answers an expired session with 401 and clears the cookie", async () => {
    const { token } = await submitStudent(213);
    // Expire the session in the store (the database evaluates idle expiry
    // against its own clock).
    await h.db.query("update session_records set expires_at = now() - interval '1 second'");
    const expired = await handleConfirmRegistration(h.deps, h.as(token), {});
    expect(expired.status).toBe(401);
    expect(code(expired)).toBe("UNAUTHENTICATED");
    expect(expired.clearSessionCookie).toBe(true);
  });
});

describe("duplicate prevention", () => {
  it("reuses the same application and commitment, and the realm refuses a second registration", async () => {
    const { signer, token, body } = await submitStudent(209);
    // A second submission cannot open another application.
    expect(code(await handleSubmitVerification(h.deps, h.as(token), { kind: "STUDENT", details: studentDetails }))).toBe(
      "REQUEST_ALREADY_OPEN",
    );
    // The resumed view re-issues the SAME call and commitment.
    const own = await handleGetOwnApplication(h.deps, h.as(token));
    expect(own.body).toMatchObject({
      open: {
        commitment: body.commitment,
        chainAction: { func: "RegisterStudent", args: [body.commitment], caller: signer.address },
      },
    });

    h.realm.register(signer.address, "STUDENT", body.commitment);
    expect(() => h.realm.register(signer.address, "STUDENT", body.commitment)).toThrow(/ERR_ALREADY_REGISTERED/);
    expect((await handleConfirmRegistration(h.deps, h.as(token), {})).status).toBe(200);
  });
});

describe("no self-granted privileges", () => {
  it("ignores role fields sent by the browser and refuses self-review", async () => {
    const session = await h.signIn(210);
    const submitted = await handleSubmitVerification(h.deps, h.as(session.token), {
      kind: "STUDENT",
      details: { ...studentDetails, accessState: "INSTITUTION_ADMIN", role: "INSTITUTION_ADMIN" },
      accessState: "INSTITUTION_ADMIN",
      role: "INSTITUTION_ADMIN",
    });
    expect(submitted.status).toBe(201);
    const body = submitted.body as SubmitBody;

    // Extra claims are stripped by the server schema; the principal never has them.
    const principal = await h.principalOf(session.token, true);
    expect(principal?.accessState).toBe("PENDING_VERIFICATION");
    expect(principal?.roles).toEqual([]);

    const self = await handleDecideApplication(h.deps, h.as(session.token), body.id, {
      step: "prepare",
      decision: "APPROVE",
      grantRole: "INSTITUTION_ADMIN",
    });
    expect(self.status).toBe(403);
    expect(code(self)).toBe("SELF_ACTION");
  });
});

describe("staff registration", () => {
  it("prepares RegisterStaff, confirms it, and grants no role", async () => {
    const session = await h.signIn(211);
    const submitted = await handleSubmitVerification(h.deps, h.as(session.token), {
      kind: "STAFF",
      details: staffDetails("REGISTRY"),
    });
    expect(submitted.status).toBe(201);
    const body = submitted.body as SubmitBody;
    expect(body.chainAction).toMatchObject({
      func: "RegisterStaff",
      args: [body.commitment],
      caller: session.signer.address,
    });

    h.realm.register(session.signer.address, "STAFF", body.commitment);
    const done = await handleConfirmRegistration(h.deps, h.as(session.token), { txHash: h.realm.lastTxHash() });
    expect(done.status).toBe(200);

    const account = await h.realm.getAccount(session.signer.address);
    expect(account).toMatchObject({ category: "STAFF", role: "NONE", verification: "PENDING_VERIFICATION" });
    const principal = await h.principalOf(session.token, true);
    expect(principal?.accessState).toBe("PENDING_VERIFICATION");
    expect(principal?.roles).toEqual([]);

    // The applicant cannot grant themselves a privileged staff role.
    const self = await handleDecideApplication(h.deps, h.as(session.token), body.id, {
      step: "prepare",
      decision: "APPROVE",
      grantRole: "DEPARTMENT_ADMIN",
      grantDepartmentCode: "REGISTRY",
    });
    expect(self.status).toBe(403);
    expect(code(self)).toBe("SELF_ACTION");
  });

  it("recovers an interrupted staff registration with the same commitment", async () => {
    const session = await h.signIn(212);
    const submitted = await handleSubmitVerification(h.deps, h.as(session.token), {
      kind: "STAFF",
      details: staffDetails(),
    });
    const body = submitted.body as SubmitBody;
    expect(code(await handleConfirmRegistration(h.deps, h.as(session.token), {}))).toBe("CHAIN_REGISTRATION_ABSENT");

    const own = (await handleGetOwnApplication(h.deps, h.as(session.token))).body as {
      open: { commitment: string; chainAction: { func: string; args: string[] } };
    };
    expect(own.open.commitment).toBe(body.commitment);
    expect(own.open.chainAction).toEqual(expect.objectContaining({ func: "RegisterStaff", args: [body.commitment] }));

    h.realm.register(session.signer.address, "STAFF", own.open.commitment);
    expect((await handleConfirmRegistration(h.deps, h.as(session.token), {})).status).toBe(200);
  });
});

describe("onboarding wiring for the reviewer console (Prompt 05)", () => {
  it("offers realm-backed departments to staff applicants and exposes the chain withdrawal call once registered", async () => {
    const session = await h.signIn(221);
    const submitted = await handleSubmitVerification(h.deps, h.as(session.token), {
      kind: "STAFF", details: staffDetails("REGISTRY", 7),
    });
    const { id, commitment } = submitted.body as { id: string; commitment: string };
    const own = (await handleGetOwnApplication(h.deps, h.as(session.token))).body as {
      open: { chainRegistered: boolean; withdrawalAction: { func: string } | null; withdrawalGasPrice: unknown };
      departments: { code: string; active: boolean }[];
    };
    // Departments come from the realm (active state read from it).
    expect(own.departments.length).toBeGreaterThan(0);
    expect(own.departments).toContainEqual(expect.objectContaining({ code: "REGISTRY", active: true }));
    expect(own.open.chainRegistered).toBe(false);
    expect(own.open.withdrawalAction).toBeNull();

    h.realm.register(session.signer.address, "STAFF", commitment);
    expect((await handleConfirmRegistration(h.deps, h.as(session.token), {})).status).toBe(200);
    const after = (await handleGetOwnApplication(h.deps, h.as(session.token))).body as {
      open: { chainRegistered: boolean; withdrawalAction: { func: string; args: string[] } | null; reviewerNote: string | null };
    };
    expect(after.open.chainRegistered).toBe(true);
    expect(after.open.withdrawalAction).toEqual(expect.objectContaining({ func: "WithdrawRegistration", args: [] }));

    // Requesting more information surfaces the reviewer's note to the applicant.
    const admin = await h.admin(222);
    const info = await handleDecideApplication(h.deps, h.as(admin.token), id, {
      step: "prepare", decision: "REQUEST_INFO", note: "Please confirm your staff number",
    });
    expect(info.status).toBe(200);
    const withNote = (await handleGetOwnApplication(h.deps, h.as(session.token))).body as {
      open: { status: string; reviewerNote: string | null };
    };
    expect(withNote.open).toMatchObject({ status: "INFO_REQUESTED", reviewerNote: "Please confirm your staff number" });
  });
});
