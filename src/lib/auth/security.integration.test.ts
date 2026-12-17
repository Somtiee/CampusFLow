import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CHAIN, createHarness, file, PDF_BYTES, PNG_BYTES, staffDetails, studentDetails, type Harness } from "@/test/auth-harness";
import { RealmRejected, unknownTxHash } from "@/test/fake-realm";
import { createTestSigner } from "@/test/wallet-signer";
import { createTestDatabase } from "@/test/pglite";
import {
  handleConfirmRegistration,
  handleDecideApplication,
  handleGetApplication,
  handleGetOwnApplication,
  handleSubmitVerification,
} from "./applications";
import { handleGetDocument, handleUploadDocument } from "./documents";
import { handleChallenge, handleLogout, handleRefresh, handleSession, handleVerify } from "./handlers";
import { resolvePrincipal } from "./principal-resolver";

/**
 * Prompt 05 security suite. Each `describe` is one numbered requirement.
 * Everything runs against real Postgres (PGlite + the real migrations),
 * real secp256k1 signatures and the real handlers; the realm is the
 * test-only FakeRealm double and storage is in memory.
 */

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

async function events(address: string | null) {
  const rows = await h.db.query<{ event_type: string; reason: string | null }>(
    "select event_type, reason from authentication_events where address is not distinct from $1 order by id",
    [address],
  );
  return rows.rows;
}

async function insertRequest(id: string, owner: string, service: string) {
  // Each row needs a distinct commitment — the live table has a uniqueness
  // constraint that mirrors the realm's one-commitment-per-request rule.
  const commitment = createHash("sha256").update(id + ":" + owner).digest("hex");
  await h.db.query(
    `insert into service_requests (id, owner_address, service_id, department_id, commitment)
     select $1, $2, s.id, s.department_id, $4 from service_catalogue s where s.code = $3`,
    [id, owner, service, commitment],
  );
}

async function upload(token: string, purpose: string, bytes = PDF_BYTES, applicationId: string | null = null, name = "evidence.pdf") {
  return handleUploadDocument(h.deps, h.as(token, { contentType: "multipart/form-data; boundary=x" }), {
    purpose,
    applicationId,
    file: file(bytes, name),
  });
}

// ── 1 ────────────────────────────────────────────────────────────────────────
describe("1. valid wallet authentication", () => {
  it("challenge → ADR-036 signature → verified session, with audit events and only a hashed token stored", async () => {
    const { signer, verified, token } = await h.signIn(11);
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ authenticated: true, address: signer.address, accessState: "CONNECTED", chainStatus: "FRESH" });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await h.principalOf(token))?.address).toBe(signer.address);

    const rows = await h.db.query<{ token_hash: string }>("select token_hash from session_records");
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.rows[0].token_hash).not.toContain(token);
    expect((await events(signer.address)).map((e) => e.event_type)).toEqual(["CHALLENGE_ISSUED", "SIGN_IN_SUCCEEDED"]);
  });
});

// ── 2 ────────────────────────────────────────────────────────────────────────
describe("2. invalid signature", () => {
  it("rejects a proof signed by another key, and a signature over a different message", async () => {
    const victim = await createTestSigner(13);
    const attacker = await createTestSigner(14);
    const c = await handleChallenge(h.deps, h.ctx, { address: victim.address, chainId: CHAIN });
    const { nonce, message } = c.body as { nonce: string; message: string };

    const forged = await attacker.signArbitrary(CHAIN, message, victim.address);
    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof: forged }))).toBe("INVALID_SIGNATURE");

    const otherText = await victim.signArbitrary(CHAIN, message.replace("Nonce:", "Nonce: x"));
    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof: otherText }))).toBe("INVALID_SIGNATURE");

    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof: { signed: {}, signature: "nope" } }))).toBe("MALFORMED_PROOF");
    expect(await h.db.query("select 1 from session_records").then((r) => r.rows)).toHaveLength(0);
    expect((await events(victim.address)).filter((e) => e.event_type === "SIGN_IN_FAILED").map((e) => e.reason)).toEqual([
      "INVALID_SIGNATURE",
      "INVALID_SIGNATURE",
      "MALFORMED_PROOF",
    ]);
  });
});

// ── 3 ────────────────────────────────────────────────────────────────────────
describe("3. expired nonce", () => {
  it("rejects an expired challenge in the application and again in the database", async () => {
    const signer = await createTestSigner(15);
    const c = await handleChallenge(h.deps, h.ctx, { address: signer.address, chainId: CHAIN });
    const { nonce, message } = c.body as { nonce: string; message: string };
    const proof = await signer.signArbitrary(CHAIN, message);

    const late = { ...h.deps, now: () => new Date(Date.now() + 301_000) };
    expect(code(await handleVerify(late, h.ctx, { nonce, proof }))).toBe("CHALLENGE_EXPIRED");

    // Even with an application clock that thinks it's still valid, the
    // database's own expiry check refuses to open a session.
    await h.db.query("update auth_challenges set expires_at = now() - interval '1 second', issued_at = now() - interval '10 minutes' where nonce = $1", [nonce]);
    const skewed = { ...h.deps, now: () => new Date(Date.now() - 600_000) };
    expect(code(await handleVerify(skewed, h.ctx, { nonce, proof }))).toBe("CHALLENGE_CONSUMED");
    expect(await h.db.query("select 1 from session_records").then((r) => r.rows)).toHaveLength(0);
  });
});

// ── 4 ────────────────────────────────────────────────────────────────────────
describe("4. replayed nonce", () => {
  it("accepts a proof once; replays and concurrent duplicates fail", async () => {
    const { nonce, proof } = await h.signIn(16);
    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof }))).toBe("CHALLENGE_CONSUMED");

    const signer = await createTestSigner(17);
    const c = await handleChallenge(h.deps, h.ctx, { address: signer.address, chainId: CHAIN });
    const { nonce: n2, message } = c.body as { nonce: string; message: string };
    const p2 = await signer.signArbitrary(CHAIN, message);
    const results = await Promise.all([1, 2, 3].map(() => handleVerify(h.deps, h.ctx, { nonce: n2, proof: p2 })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const count = await h.db.query<{ n: number }>("select count(*)::int as n from session_records where address = $1", [signer.address]);
    expect(count.rows[0].n).toBe(1);
  });
});

// ── 5 ────────────────────────────────────────────────────────────────────────
describe("5. incorrect domain", () => {
  it("rejects a challenge issued for another deployment, cross-origin requests and non-JSON posts", async () => {
    const signer = await createTestSigner(18);
    const other = { ...h.deps, appUrl: "https://phishing.example" };
    const c = await handleChallenge(other, { ...h.ctx, origin: "https://phishing.example" }, { address: signer.address, chainId: CHAIN });
    const { nonce, message } = c.body as { nonce: string; message: string };
    expect(message.startsWith("phishing.example wants you to sign in")).toBe(true);
    const proof = await signer.signArbitrary(CHAIN, message);
    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof }))).toBe("DOMAIN_MISMATCH");

    const body = { address: signer.address, chainId: CHAIN };
    expect(code(await handleChallenge(h.deps, { ...h.ctx, origin: "https://evil.example" }, body))).toBe("BAD_ORIGIN");
    expect(code(await handleChallenge(h.deps, { ...h.ctx, origin: null }, body))).toBe("BAD_ORIGIN");
    expect(code(await handleChallenge(h.deps, { ...h.ctx, secFetchSite: "cross-site" }, body))).toBe("BAD_ORIGIN");
    expect(code(await handleChallenge(h.deps, { ...h.ctx, contentType: "text/plain" }, body))).toBe("BAD_CONTENT_TYPE");
  });
});

// ── 6 ────────────────────────────────────────────────────────────────────────
describe("6. wrong network", () => {
  it("refuses other chains at challenge, signature and session level", async () => {
    const signer = await createTestSigner(19);
    expect(code(await handleChallenge(h.deps, h.ctx, { address: signer.address, chainId: "gnoland1" }))).toBe("WRONG_CHAIN");

    // A signature made while the wallet is on another network doesn't verify.
    const c = await handleChallenge(h.deps, h.ctx, { address: signer.address, chainId: CHAIN });
    const { nonce, message } = c.body as { nonce: string; message: string };
    const proof = await signer.signArbitrary("gnoland1", message);
    expect(code(await handleVerify(h.deps, h.ctx, { nonce, proof }))).toBe("INVALID_SIGNATURE");

    // A session issued for onyx-1 is worthless to a deployment serving another chain.
    const { token } = await h.signIn(20);
    expect(await h.principalOf(token)).not.toBeNull();
    const elsewhere = { ...h.deps, chainId: "test12" };
    expect((await handleSession(elsewhere, h.as(token))).body).toEqual({ authenticated: false });

    // Switching network in Adena ends the session (client sends NETWORK_CHANGED).
    await handleLogout(h.deps, h.as(token), { reason: "NETWORK_CHANGED" });
    expect(await h.principalOf(token)).toBeNull();
    const signerAddress = (await h.db.query<{ address: string }>("select address from session_records where revoked_reason = 'NETWORK_CHANGED'")).rows[0].address;
    expect((await events(signerAddress)).some((e) => e.event_type === "NETWORK_CHANGED")).toBe(true);
  });
});

// ── 7 ────────────────────────────────────────────────────────────────────────
describe("7. wallet change", () => {
  it("revokes the session when the browser reports a different active wallet", async () => {
    const a = await h.signIn(21);
    const b = await createTestSigner(22);
    const res = await handleSubmitVerification(h.deps, h.as(a.token, { wallet: b.address }), { kind: "STUDENT", details: studentDetails });
    expect(res.status).toBe(401);
    expect(code(res)).toBe("WALLET_MISMATCH");
    expect(res.clearSessionCookie).toBe(true);

    // The old session is dead even without the header: wallet B never inherits it.
    expect(await h.principalOf(a.token)).toBeNull();
    expect(code(await handleSubmitVerification(h.deps, h.as(a.token), { kind: "STUDENT", details: studentDetails }))).toBe("UNAUTHENTICATED");
    expect((await events(a.signer.address)).map((e) => e.event_type)).toContain("WALLET_CHANGED");

    // Wallet B must prove itself with its own signature.
    const bSession = await h.signIn(22);
    expect((bSession.verified.body as { address: string }).address).toBe(b.address);
  });
});

// ── 8 ────────────────────────────────────────────────────────────────────────
describe("8. wallet disconnection", () => {
  it("ends the session on disconnect and reports it as unauthenticated", async () => {
    const { signer, token } = await h.signIn(23);
    const out = await handleLogout(h.deps, h.as(token), { reason: "WALLET_DISCONNECTED" });
    expect(out.clearSessionCookie).toBe(true);
    expect((await handleSession(h.deps, h.as(token))).body).toEqual({ authenticated: false });
    expect((await events(signer.address)).map((e) => e.event_type)).toContain("WALLET_DISCONNECTED");
  });
});

// ── 9 ────────────────────────────────────────────────────────────────────────
describe("9. expired session", () => {
  it("honours idle expiry, absolute expiry and rotation without extending the absolute lifetime", async () => {
    const { token } = await h.signIn(24);
    const r = await handleRefresh(h.deps, h.as(token, { contentType: null }));
    expect(r.status).toBe(200);
    const rotated = r.setSessionCookie!.token;
    expect(rotated).not.toBe(token);
    expect(await h.principalOf(token)).toBeNull(); // the old token stops working
    const abs = await h.db.query<{ a: string; n: number }>("select absolute_expires_at::text as a, rotation_count as n from session_records");
    expect(abs.rows[0].n).toBe(1);

    await h.db.query("update session_records set expires_at = now() - interval '1 second'");
    expect(await h.principalOf(rotated)).toBeNull();
    expect(code(await handleRefresh(h.deps, h.as(rotated, { contentType: null })))).toBe("UNAUTHENTICATED");

    const second = await h.signIn(25);
    await h.db.query("update session_records set absolute_expires_at = now() - interval '1 second', expires_at = now() + interval '1 hour' where address = $1", [
      second.signer.address,
    ]);
    expect(await h.principalOf(second.token)).toBeNull();
    expect(abs.rows[0].a).toBeTruthy();
  });
});

// ── 10 ───────────────────────────────────────────────────────────────────────
describe("10. session revocation", () => {
  it("revokes one session, every session, and takes chain suspension into account on sensitive reads", async () => {
    const one = await h.signIn(26);
    const two = await h.signIn(26);
    await handleLogout(h.deps, h.as(one.token), {}, { everywhere: true });
    expect(await h.principalOf(one.token)).toBeNull();
    expect(await h.principalOf(two.token)).toBeNull();
    expect((await events(one.signer.address)).map((e) => e.event_type)).toContain("SIGNED_OUT_EVERYWHERE");

    // Suspension on the realm: a fresh read (used before sensitive operations) sees it at once.
    const admin = await h.admin(27);
    const student = await h.verifiedStudent(28, admin.signer.address);
    expect((await h.principalOf(student.token, true))?.accessState).toBe("VERIFIED_STUDENT");
    h.realm.suspend(admin.signer.address, student.signer.address);
    expect((await h.principalOf(student.token, true))?.accessState).toBe("SUSPENDED");
    // …and the cached mirror now says so too.
    expect((await h.principalOf(student.token))?.accessState).toBe("SUSPENDED");
    expect(code(await upload(student.token, "CLEARANCE"))).toBe("ACCOUNT_INACTIVE");
  });
});

// ── 11 ───────────────────────────────────────────────────────────────────────
describe("11. unauthorised student data access", () => {
  it("keeps unverified wallets and students out of data they don't own", async () => {
    const admin = await h.admin(29);
    const owner = await h.verifiedStudent(30, admin.signer.address);
    await insertRequest("REQ-ALPHA-0001", owner.signer.address, "TRANSCRIPT");

    const stranger = await h.signIn(31); // CONNECTED: no verification
    expect(code(await upload(stranger.token, "TRANSCRIPT_SUPPORT"))).toBe("FORBIDDEN");
    expect(await h.store.getRequestForActor(stranger.signer.address, "REQ-ALPHA-0001")).toBeNull();
    expect(await h.store.listRequestsForActor(stranger.signer.address)).toEqual([]);

    // A student can't read anyone's application details.
    const app = await handleGetApplication(h.deps, h.as(stranger.token), owner.applicationId);
    expect(app.status).toBe(403);

    // The owner sees their request but never the staff-only internal notes.
    await h.db.query("insert into request_internal_notes (request_id, author_address, body) values ('REQ-ALPHA-0001', $1, 'internal')", [
      admin.signer.address,
    ]);
    const own = await h.store.getRequestForActor(owner.signer.address, "REQ-ALPHA-0001");
    expect(own?.id).toBe("REQ-ALPHA-0001");
    expect(own?.internal_notes).toBeNull();
  });
});

// ── 12 ───────────────────────────────────────────────────────────────────────
describe("12. cross-wallet access", () => {
  it("never lets one wallet read or attach to another wallet's documents or applications", async () => {
    const admin = await h.admin(32);
    const a = await h.verifiedStudent(33, admin.signer.address);
    const b = await h.verifiedStudent(34, admin.signer.address, { ...studentDetails, studentNumber: "2026-00999", institutionalEmail: "b@uni.edu" });

    const up = await upload(a.token, "CLEARANCE");
    expect(up.status).toBe(201);
    const docId = (up.body as { id: string }).id;

    const read = await handleGetDocument(h.deps, h.as(b.token), docId);
    expect(read.status).toBe(403);
    const denied = await h.db.query<{ outcome: string }>(
      "select outcome from access_audit_logs where actor_address = $1 and resource_id = $2",
      [b.signer.address, docId],
    );
    expect(denied.rows.map((r) => r.outcome)).toEqual(["DENIED"]);

    await insertRequest("REQ-BRAVO-0001", a.signer.address, "FEE_CLEARANCE");
    expect(await h.store.getRequestForActor(b.signer.address, "REQ-BRAVO-0001")).toBeNull();

    // An applicant can't attach files to someone else's application.
    const applicant = await h.signIn(35);
    const other = await h.signIn(36);
    const sub = await handleSubmitVerification(h.deps, h.as(other.token), {
      kind: "STUDENT",
      details: { ...studentDetails, studentNumber: "2026-00777", institutionalEmail: "o@uni.edu" },
    });
    const otherAppId = (sub.body as { id: string }).id;
    expect(code(await upload(applicant.token, "VERIFICATION", PDF_BYTES, otherAppId))).toBe("INVALID_REQUEST");
  });
});

// ── 13 ───────────────────────────────────────────────────────────────────────
describe("13. unauthorised staff access", () => {
  it("grants staff access only through a chain role, never through database rows", async () => {
    const admin = await h.admin(37);
    const applicant = await h.signIn(38);
    const sub = await handleSubmitVerification(h.deps, h.as(applicant.token), { kind: "STAFF", details: staffDetails("REGISTRY") });
    expect(sub.status).toBe(201);
    const appId = (sub.body as { id: string }).id;

    // Marking the application approved in the database grants nothing.
    await h.db.query("update staff_access_requests set status = 'APPROVED', granted_role = 'SERVICE_OFFICER', granted_department_code = 'REGISTRY', decided_at = now() where id = $1", [appId]);
    expect((await h.principalOf(applicant.token, true))?.accessState).toBe("CONNECTED");

    // A forged mirror row is overwritten by the fresh realm read that sensitive endpoints make.
    await h.db.query(
      "update institutional_memberships set role = 'INSTITUTION_ADMIN', chain_access_state = 'INSTITUTION_ADMIN', department_code = null, observed_at = now() where address = $1",
      [applicant.signer.address],
    );
    const victim = await h.verifiedStudent(39, admin.signer.address);
    const res = await handleGetApplication(h.deps, h.as(applicant.token), victim.applicationId);
    expect(res.status).toBe(403);
    const mirror = await h.db.query<{ role: string }>("select role from institutional_memberships where address = $1", [applicant.signer.address]);
    expect(mirror.rows[0].role).toBe("NONE");

    // A pending staff applicant can't review anything.
    const s2 = await h.signIn(40);
    const pending = await handleSubmitVerification(h.deps, h.as(s2.token), { kind: "STUDENT", details: { ...studentDetails, studentNumber: "2026-04040", institutionalEmail: "s2@uni.edu" } });
    const decide = await handleDecideApplication(h.deps, h.as(applicant.token), (pending.body as { id: string }).id, {
      step: "prepare",
      decision: "REQUEST_INFO",
    });
    expect(decide.status).toBe(403);
  });
});

// ── 14 ───────────────────────────────────────────────────────────────────────
describe("14. department scope", () => {
  it("confines officers and department admins to their own department", async () => {
    const admin = await h.admin(41);
    const officer = await h.staff(42, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");
    const deptAdmin = await h.staff(43, admin.signer.address, "DEPARTMENT_ADMIN", "REGISTRY");
    const student = await h.verifiedStudent(44, admin.signer.address);

    await insertRequest("REQ-REG-00001", student.signer.address, "TRANSCRIPT");
    await insertRequest("REQ-BUR-00001", student.signer.address, "FEE_CLEARANCE");
    const listed = await h.store.listRequestsForActor(officer.signer.address);
    expect(listed.map((r) => r.id)).toEqual(["REQ-REG-00001"]);
    expect(await h.store.getRequestForActor(officer.signer.address, "REQ-BUR-00001")).toBeNull();
    expect((await h.store.getRequestForActor(officer.signer.address, "REQ-REG-00001"))?.internal_notes).toEqual([]);

    // Request documents: readable by the handling department only.
    const regDoc = (await upload(student.token, "TRANSCRIPT_SUPPORT")).body as { id: string };
    const burDoc = (await upload(student.token, "CLEARANCE")).body as { id: string };
    await h.db.query("insert into request_documents (request_id, document_id) values ('REQ-REG-00001', $1), ('REQ-BUR-00001', $2)", [regDoc.id, burDoc.id]);
    expect((await handleGetDocument(h.deps, h.as(officer.token), regDoc.id)).status).toBe(200);
    expect((await handleGetDocument(h.deps, h.as(officer.token), burDoc.id)).status).toBe(403);

    // Department admin: service officers for their own department only.
    const forBursary = await h.signIn(45);
    const bApp = await handleSubmitVerification(h.deps, h.as(forBursary.token), { kind: "STAFF", details: staffDetails("BURSARY", 45) });
    const bId = (bApp.body as { id: string }).id;
    h.realm.register(forBursary.signer.address, "STAFF", (bApp.body as { commitment: string }).commitment);
    const outOfScope = await handleDecideApplication(h.deps, h.as(deptAdmin.token), bId, {
      step: "prepare",
      decision: "APPROVE",
      grantRole: "SERVICE_OFFICER",
      grantDepartmentCode: "BURSARY",
    });
    expect(code(outOfScope)).toBe("OUT_OF_SCOPE");
    expect((await handleGetApplication(h.deps, h.as(deptAdmin.token), bId)).status).toBe(403); // nor read it

    const forRegistry = await h.signIn(46);
    const rApp = await handleSubmitVerification(h.deps, h.as(forRegistry.token), { kind: "STAFF", details: staffDetails("REGISTRY", 46) });
    const rId = (rApp.body as { id: string }).id;
    h.realm.register(forRegistry.signer.address, "STAFF", (rApp.body as { commitment: string }).commitment);
    const crossGrant = await handleDecideApplication(h.deps, h.as(deptAdmin.token), rId, {
      step: "prepare",
      decision: "APPROVE",
      grantRole: "SERVICE_OFFICER",
      grantDepartmentCode: "BURSARY",
    });
    expect(code(crossGrant)).toBe("OUT_OF_SCOPE");
    const ok = await handleDecideApplication(h.deps, h.as(deptAdmin.token), rId, {
      step: "prepare",
      decision: "APPROVE",
      grantRole: "SERVICE_OFFICER",
      grantDepartmentCode: "REGISTRY",
    });
    expect(ok.status).toBe(200);
    expect((ok.body as { call: { func: string; args: string[] } }).call).toMatchObject({
      func: "GrantServiceOfficer",
      args: [forRegistry.signer.address, "REGISTRY"],
      caller: deptAdmin.signer.address,
    });
    h.realm.grant(deptAdmin.signer.address, forRegistry.signer.address, "SERVICE_OFFICER", "REGISTRY");
    const confirmed = await handleDecideApplication(h.deps, h.as(deptAdmin.token), rId, {
      step: "confirm",
      decision: "APPROVE",
      txHash: h.realm.lastTxHash(),
      grantRole: "SERVICE_OFFICER",
      grantDepartmentCode: "REGISTRY",
    });
    expect(confirmed.status).toBe(200);
    expect((await h.principalOf(forRegistry.token, true))?.departmentCodes).toEqual(["REGISTRY"]);
  });
});

// ── 15 ───────────────────────────────────────────────────────────────────────
describe("15. admin escalation", () => {
  it("refuses grants above the reviewer's reach and decisions the chain hasn't made", async () => {
    const admin = await h.admin(47);
    const deptAdmin = await h.staff(48, admin.signer.address, "DEPARTMENT_ADMIN", "REGISTRY");
    const officer = await h.staff(49, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");

    const applicant = await h.signIn(50);
    const sub = await handleSubmitVerification(h.deps, h.as(applicant.token), { kind: "STAFF", details: staffDetails("REGISTRY", 50) });
    const id = (sub.body as { id: string }).id;
    h.realm.register(applicant.signer.address, "STAFF", (sub.body as { commitment: string }).commitment);

    for (const grantRole of ["DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const) {
      const r = await handleDecideApplication(h.deps, h.as(deptAdmin.token), id, {
        step: "prepare",
        decision: "APPROVE",
        grantRole,
        grantDepartmentCode: grantRole === "INSTITUTION_ADMIN" ? undefined : "REGISTRY",
      });
      expect(code(r)).toBe("FORBIDDEN");
    }
    expect(
      (await handleDecideApplication(h.deps, h.as(officer.token), id, { step: "prepare", decision: "APPROVE", grantRole: "SERVICE_OFFICER", grantDepartmentCode: "REGISTRY" })).status,
    ).toBe(403);

    // An institution admin's approval is recorded only once the realm shows it.
    const prep = await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "prepare", decision: "APPROVE", grantRole: "INSTITUTION_ADMIN" });
    expect((prep.body as { call: { func: string } }).call.func).toBe("GrantInstitutionAdmin");
    const premature = await handleDecideApplication(h.deps, h.as(admin.token), id, {
      step: "confirm",
      decision: "APPROVE",
      txHash: unknownTxHash(),
      grantRole: "INSTITUTION_ADMIN",
    });
    expect(code(premature)).toBe("CHAIN_STATE_MISMATCH");
    expect((await h.principalOf(applicant.token, true))?.accessState).toBe("PENDING_VERIFICATION");

    // The realm itself refuses a department admin's escalation attempt.
    expect(() => h.realm.grant(deptAdmin.signer.address, applicant.signer.address, "INSTITUTION_ADMIN")).toThrow(RealmRejected);
  });
});

// ── 16 ───────────────────────────────────────────────────────────────────────
describe("16. private document access", () => {
  it("stores documents privately, checks their bytes and serves them only through short-lived signed URLs", async () => {
    const admin = await h.admin(51);
    const applicant = await h.signIn(52);
    const sub = await handleSubmitVerification(h.deps, h.as(applicant.token), { kind: "STUDENT", details: studentDetails });
    const appId = (sub.body as { id: string }).id;

    const up = await upload(applicant.token, "VERIFICATION", PNG_BYTES, appId, "../../id card.png");
    expect(up.status).toBe(201);
    expect(JSON.stringify(up.body)).not.toMatch(/https?:|storage|bucket/);
    const id = (up.body as { id: string }).id;

    const row = await h.db.query<{ bucket: string; object_path: string; original_name: string; mime_type: string }>(
      "select bucket, object_path, original_name, mime_type from documents where id = $1",
      [id],
    );
    expect(row.rows[0]).toMatchObject({ bucket: "verification-documents", original_name: "id card.png", mime_type: "image/png" });
    expect(row.rows[0].object_path).toMatch(new RegExp(`^${applicant.signer.address}/[0-9a-f-]{36}\\.png$`));

    // Disguised or oversized files are refused.
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(code(await upload(applicant.token, "VERIFICATION", html, appId, "cv.pdf"))).toBe("UNSUPPORTED_FILE_TYPE");
    const big = new Uint8Array(h.deps.maxDocumentBytes + 1);
    big.set(PDF_BYTES);
    expect(code(await upload(applicant.token, "VERIFICATION", big, appId))).toBe("FILE_TOO_LARGE");

    // Owner and institution admin get a 60-second signed URL; each read is audited.
    const own = await handleGetDocument(h.deps, h.as(applicant.token), id);
    expect(own.status).toBe(200);
    const asAdmin = await handleGetDocument(h.deps, h.as(admin.token), id);
    expect(asAdmin.status).toBe(200);
    expect(h.memory.signed.every((s) => s.ttlSeconds === 60 && s.bucket === "verification-documents")).toBe(true);
    const audits = await h.db.query<{ outcome: string }>("select outcome from access_audit_logs where resource_id = $1 and action = 'document:read'", [id]);
    expect(audits.rows.map((r) => r.outcome)).toEqual(["ALLOWED", "ALLOWED"]);

    expect((await handleGetDocument(h.deps, h.as(admin.token), crypto.randomUUID())).status).toBe(404);
    // The schema itself refuses a path outside the owner's prefix.
    await expect(
      h.db.query(
        `insert into documents (owner_address, purpose, bucket, object_path, original_name, mime_type, size_bytes, sha256, uploaded_by)
         values ($1, 'CLEARANCE', 'clearance-documents', $2, 'x.pdf', 'application/pdf', 10, repeat('a', 64), $1)`,
        [applicant.signer.address, `${admin.signer.address}/${crypto.randomUUID()}.pdf`],
      ),
    ).rejects.toThrow();
  });
});

// ── 17 ───────────────────────────────────────────────────────────────────────
describe("17. student self-verification", () => {
  it("never lets an applicant approve themselves; approval happens only through the realm", async () => {
    const admin = await h.admin(53);
    const student = await h.signIn(54);
    const sub = await handleSubmitVerification(h.deps, h.as(student.token), { kind: "STUDENT", details: studentDetails });
    expect(sub.body).toMatchObject({ chainAction: { func: "RegisterStudent", caller: student.signer.address } });
    const { id, commitment } = sub.body as { id: string; commitment: string };

    const self = await handleDecideApplication(h.deps, h.as(student.token), id, { step: "prepare", decision: "APPROVE" });
    expect(code(self)).toBe("SELF_ACTION");
    expect(() => h.realm.verifyStudent(student.signer.address, student.signer.address)).toThrow(RealmRejected);
    expect((await h.db.query("select public.cf_decide_application($1, 'APPROVED', $2, null, null, null, null, null, null, null) as r", [id, student.signer.address])).rows[0]).toEqual({
      r: { ok: false, reason: "SELF_ACTION" },
    });

    // Registration must match the server-issued commitment. Before anything
    // is on chain, and with no reported transaction, the realm's answer is
    // authoritative: the same call may be signed again. A reported hash means
    // it could still be in flight, so that answer is a wait.
    expect(code(await handleConfirmRegistration(h.deps, h.as(student.token), {}))).toBe("CHAIN_REGISTRATION_ABSENT");
    expect(code(await handleConfirmRegistration(h.deps, h.as(student.token), { txHash: unknownTxHash() }))).toBe("CHAIN_STATE_MISMATCH");
    h.realm.register(student.signer.address, "STUDENT", commitment);
    expect((await handleConfirmRegistration(h.deps, h.as(student.token), { txHash: h.realm.lastTxHash() })).status).toBe(200);
    expect(((await handleGetOwnApplication(h.deps, h.as(student.token))).body as { open: { chainRegistered: boolean } }).open.chainRegistered).toBe(true);

    // Admin prepares → signs VerifyStudent in the wallet → confirms.
    const prep = await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "prepare", decision: "APPROVE" });
    expect(prep.body).toMatchObject({ call: { func: "VerifyStudent", args: [student.signer.address], caller: admin.signer.address } });
    expect(code(await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "confirm", decision: "APPROVE", txHash: unknownTxHash() }))).toBe(
      "CHAIN_STATE_MISMATCH",
    );
    h.realm.verifyStudent(admin.signer.address, student.signer.address);
    const done = await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "confirm", decision: "APPROVE", txHash: h.realm.lastTxHash() });
    expect(done.body).toMatchObject({ status: "APPROVED", onChain: true, actor: admin.signer.address });

    const app = await h.db.query<{ status: string; reviewer_address: string }>("select status, reviewer_address from student_verifications where id = $1", [id]);
    expect(app.rows[0]).toEqual({ status: "APPROVED", reviewer_address: admin.signer.address });
    expect((await h.principalOf(student.token, true))?.accessState).toBe("VERIFIED_STUDENT");
    expect(await h.store.displayName(student.signer.address)).toBe("Ada");
  });

  it("rejects on chain with a commitment to the private reason", async () => {
    const admin = await h.admin(55);
    const student = await h.signIn(56);
    const sub = await handleSubmitVerification(h.deps, h.as(student.token), { kind: "STUDENT", details: studentDetails });
    const { id, commitment } = sub.body as { id: string; commitment: string };
    h.realm.register(student.signer.address, "STUDENT", commitment);
    const prep = await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "prepare", decision: "REJECT", note: "Student number not found" });
    const call = (prep.body as { call: { func: string; args: string[] } }).call;
    expect(call.func).toBe("RejectRegistration");
    expect(call.args[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(call)).not.toContain("Student number not found");
    h.realm.rejectRegistration(admin.signer.address, student.signer.address, call.args[1]);
    const done = await handleDecideApplication(h.deps, h.as(admin.token), id, { step: "confirm", decision: "REJECT", txHash: h.realm.lastTxHash() });
    expect(done.body).toMatchObject({ status: "REJECTED", onChain: true });
    expect((await h.principalOf(student.token, true))?.accessState).toBe("CONNECTED");
  });
});

// ── 18 ───────────────────────────────────────────────────────────────────────
describe("18. unauthorised Gno role claims", () => {
  it("ignores roles claimed by the browser, stale or foreign mirrors, and mismatched realm answers", async () => {
    const admin = await h.admin(57);
    const user = await h.signIn(58);

    // Extra fields claiming a role are ignored; the response reflects the chain only.
    const sub = await handleSubmitVerification(h.deps, h.as(user.token), {
      kind: "STUDENT",
      details: studentDetails,
      accessState: "INSTITUTION_ADMIN",
      role: "INSTITUTION_ADMIN",
    });
    expect(sub.status).toBe(201);
    expect((await h.principalOf(user.token, true))?.accessState).toBe("PENDING_VERIFICATION");

    // A mirror written for another realm path is not trusted.
    await h.db.query(
      "update institutional_memberships set role = 'INSTITUTION_ADMIN', chain_access_state = 'INSTITUTION_ADMIN', realm_path = 'gno.land/r/other/realm', observed_at = now() where address = $1",
      [user.signer.address],
    );
    expect((await h.principalOf(user.token))?.accessState).toBe("PENDING_VERIFICATION");

    // Realm unreachable + stale mirror: no chain role at all (fail closed).
    const adminPrincipal = await h.principalOf(admin.token, true);
    expect(adminPrincipal?.accessState).toBe("INSTITUTION_ADMIN");
    await h.db.query("update institutional_memberships set observed_at = now() - interval '1 hour' where address = $1", [admin.signer.address]);
    h.realm.available = false;
    const offline = await h.principalOf(admin.token);
    expect(offline?.accessState).toBe("CONNECTED");
    expect(offline?.chain.status).toBe("UNAVAILABLE");
    h.realm.available = true;

    // A realm answer for a different account is refused.
    h.realm.impersonate = { asked: user.signer.address, answer: admin.signer.address };
    expect((await h.principalOf(user.token, true))?.chain.status).toBe("UNAVAILABLE");
    h.realm.impersonate = null;

    // Revoked roles map back to CONNECTED.
    const exOfficer = await h.staff(59, admin.signer.address, "SERVICE_OFFICER", "LIBRARY");
    h.realm.revokeRole(admin.signer.address, exOfficer.signer.address);
    expect((await h.principalOf(exOfficer.token, true))?.accessState).toBe("CONNECTED");

    // No realm configured: nobody holds a role.
    const unconfigured = await resolvePrincipal({ ...h.deps, realm: null }, admin.token);
    expect(unconfigured?.accessState).toBe("CONNECTED");
    expect(unconfigured?.chain.status).toBe("UNCONFIGURED");
  });
});

// ── 19 ───────────────────────────────────────────────────────────────────────
describe("19. migration correctness", { timeout: 60_000 }, () => {
  it("creates the full schema, locked down, with integrity constraints and seed data", async () => {
    const tables = (await h.db.query<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public' order by 1")).rows.map((r) => r.t);
    for (const t of [
      "profiles", "wallet_accounts", "student_verifications", "staff_access_requests", "institutional_memberships", "departments",
      "service_categories", "service_catalogue", "service_requirements",
      "service_requests", "request_documents", "request_submissions", "request_assignments", "request_internal_notes", "request_activity",
      "authentication_events", "session_records", "access_audit_logs", "documents", "rate_limits", "auth_challenges",
    ]) {
      expect(tables).toContain(t);
    }
    expect(tables).not.toContain("verification_requests");
    expect(tables).not.toContain("sessions");

    const noRls = await h.db.query("select tablename from pg_tables where schemaname = 'public' and not rowsecurity");
    expect(noRls.rows).toEqual([]);
    const policies = await h.db.query("select 1 from pg_policies where schemaname = 'public'");
    expect(policies.rows).toEqual([]);

    for (const role of ["anon", "authenticated"]) {
      const grants = await h.db.query(
        "select table_name from information_schema.role_table_grants where grantee = $1 and table_schema = 'public'",
        [role],
      );
      expect(grants.rows).toEqual([]);
      await h.db.exec(`set role ${role}`);
      await expect(h.db.query("select * from session_records")).rejects.toThrow(/permission denied/);
      await expect(h.db.query("select * from profiles")).rejects.toThrow(/permission denied/);
      await expect(h.db.query("select public.cf_institution_overview()")).rejects.toThrow(/permission denied/);
      await h.db.exec("reset role");
    }

    // The interim editable role registry is gone.
    const fns = (await h.db.query<{ p: string }>("select proname as p from pg_proc where proname like 'cf\\_%'")).rows.map((r) => r.p);
    expect(fns).not.toContain("cf_bootstrap_institution_admin");

    // Audit trails are append-only.
    await h.signIn(60);
    await expect(h.db.query("update authentication_events set reason = 'x'")).rejects.toThrow(/append-only/);
    await expect(h.db.query("delete from authentication_events")).rejects.toThrow(/append-only/);

    // Seed: reference data only, no wallets and no roles.
    const seeded = await createTestDatabase({ seed: true });
    const counts = await seeded.db.query<{ d: number; s: number; w: number; m: number }>(
      "select (select count(*)::int from departments) d, (select count(*)::int from service_catalogue) s, (select count(*)::int from wallet_accounts) w, (select count(*)::int from institutional_memberships) m",
    );
    expect(counts.rows[0]).toMatchObject({ w: 0, m: 0 });
    expect(counts.rows[0].d).toBeGreaterThan(0);
    expect(counts.rows[0].s).toBeGreaterThan(0);

    // One open application per wallet, across both kinds.
    const u = await h.signIn(61);
    expect((await handleSubmitVerification(h.deps, h.as(u.token), { kind: "STUDENT", details: studentDetails })).status).toBe(201);
    expect(code(await handleSubmitVerification(h.deps, h.as(u.token), { kind: "STAFF", details: staffDetails() }))).toBe("REQUEST_ALREADY_OPEN");
    await expect(
      h.db.query("insert into student_verifications (address, details, commitment, commitment_salt) values ($1, '{}', repeat('c', 64), decode(repeat('00', 32), 'hex'))", [
        u.signer.address,
      ]),
    ).rejects.toThrow();

    // Realm ID rule for requests.
    await expect(insertRequest("bad--id", u.signer.address, "TRANSCRIPT")).rejects.toThrow();
  });
});

// ── 20 ───────────────────────────────────────────────────────────────────────
describe("20. server-only secret exposure", { timeout: 60_000 }, () => {
  const root = process.cwd();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  const source = walk(join(root, "src")).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes(`${join("src", "test")}`));
  const SECRET_NAMES = /SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|SESSION_TOKEN_PEPPER|supabaseServerKey/;
  const SERVER_MODULES = /@\/lib\/(supabase\/server|config\/server-env|identity\/server|gno\/server|storage\/supabase-storage|auth\/session|auth\/route-adapter)["']/;

  it("reads secrets only in modules marked server-only", () => {
    const offenders = source.filter((f) => {
      const text = readFileSync(f, "utf8");
      return SECRET_NAMES.test(text) && !text.includes('import "server-only"');
    });
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });

  it("never imports server modules from client components", () => {
    const offenders = source.filter((f) => {
      const text = readFileSync(f, "utf8");
      return /^["']use client["']/m.test(text) && SERVER_MODULES.test(text);
    });
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });

  it("exposes no secret through NEXT_PUBLIC_ variables", () => {
    const files = [...source, join(root, ".env.example")].filter(existsSync);
    const publicNames = new Set(files.flatMap((f) => readFileSync(f, "utf8").match(/NEXT_PUBLIC_[A-Z0-9_]+/g) ?? []));
    expect([...publicNames].filter((n) => /SECRET|SERVICE_ROLE|PEPPER|PRIVATE|_KEY/.test(n))).toEqual([]);
  });

  it("ships no secret names or values in the client bundle (when built)", () => {
    const staticDir = join(root, ".next", "static");
    if (!existsSync(staticDir)) return; // covered by `npm run check:bundle` after `next build`
    const values = [process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.SESSION_TOKEN_PEPPER].filter(
      (v): v is string => Boolean(v && v.length >= 20),
    );
    const leaks = walk(staticDir)
      .filter((f) => f.endsWith(".js"))
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return SECRET_NAMES.test(text) || values.some((v) => text.includes(v));
      });
    expect(leaks.map((f) => relative(root, f))).toEqual([]);
  });
});
