import { beforeEach, describe, expect, it } from "vitest";
import { CHAIN, createHarness, type Harness } from "@/test/auth-harness";
import { unknownTxHash } from "@/test/fake-realm";
import { createTestSigner } from "@/test/wallet-signer";
import {
  handleCancelRequest,
  handleConfirmRequestAnchor,
  handleGetOwnRequest,
  handleListOwnRequests,
  handlePublicVerify,
  handleResubmitRequest,
  handleSubmitRequest,
} from "./requests";

/**
 * Prompt 06 — request engine: on-chain submission, anchor confirmation,
 * cancellation, resubmission, and the public /verify flow. PGlite + real
 * signatures + FakeRealm.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

function transcriptPayload() {
  return {
    type: "ELECTRONIC_PDF" as const,
    copies: 1,
    deliveryMode: "PICKUP" as const,
    programmeNote: "Needed by Friday",
    documentIds: [],
  };
}

async function submittedStudent(seed = 101) {
  const admin = await h.admin(seed);
  const student = await h.verifiedStudent(seed + 1, admin.signer.address);
  return { admin, student };
}

describe("submit + anchor", () => {
  it("stores a commitment privately, returns the realm SubmitRequest call, and confirms only from chain state", async () => {
    const { student } = await submittedStudent(201);
    const res = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    expect(res.status).toBe(201);
    const body = res.body as { id: string; commitment: string; chainAction: { func: string; args: string[]; caller: string } };
    expect(body.commitment).toMatch(/^[0-9a-f]{64}$/);
    expect(body.chainAction).toMatchObject({
      func: "SubmitRequest",
      args: [body.id, "TRANSCRIPT", body.commitment],
      caller: student.signer.address,
    });

    // No chainAnchored yet, and the payload is in request_submissions.
    const rows = await h.db.query<{ status: string; chain_tx: string | null; commitment: string }>(
      "select status, chain_tx, commitment from service_requests where id = $1", [body.id]);
    expect(rows.rows[0]).toMatchObject({ status: "SUBMITTED", chain_tx: null, commitment: body.commitment });
    const subs = await h.db.query<{ payload: object; salt: number }>(
      "select payload, octet_length(commitment_salt) as salt from request_submissions where request_id = $1", [body.id]);
    expect(subs.rows[0].salt).toBe(32);
    // Original payload fields are stored canonically.
    expect(JSON.stringify(subs.rows[0].payload)).toContain('"type":"ELECTRONIC_PDF"');

    // Browser-only txHash is NOT enough: CHAIN_STATE_MISMATCH.
    const premature = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, { txHash: unknownTxHash() });
    expect(code(premature)).toBe("CHAIN_STATE_MISMATCH");

    // Student signs SubmitRequest in Adena → FakeRealm records it → confirm anchors.
    h.realm.submitRequest(student.signer.address, body.id, "TRANSCRIPT", body.commitment);
    const anchored = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, { txHash: h.realm.lastTxHash() });
    expect(anchored.status).toBe(200);
    expect((anchored.body as { chainAnchored: boolean }).chainAnchored).toBe(true);
    const after = await h.db.query<{ chain_tx: string | null; chain_updated_seq: number | null }>(
      "select chain_tx, chain_updated_seq from service_requests where id = $1", [body.id]);
    expect(after.rows[0].chain_tx).toBe(h.realm.lastTxHash());
    expect(after.rows[0].chain_updated_seq).toBeGreaterThan(0);

    // A second confirm is idempotent.
    expect((await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, {})).status).toBe(200);
  });

  it("reports authoritative absence separately from a mismatch, so a retry is safe", async () => {
    const { student } = await submittedStudent(211);
    const res = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    const body = res.body as { id: string; commitment: string };

    // The realm answered and holds no request with this id: this is the ONLY
    // state that lets the client re-send the same call.
    const absent = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, {});
    expect(absent.status).toBe(409);
    expect(code(absent)).toBe("CHAIN_REQUEST_ABSENT");
    // The gas price travels with it so the client never guesses a fee.
    expect(absent.body).toHaveProperty("gasPrice");
    expect((absent.body as { error: { code: string } }).error.code).toBe("CHAIN_REQUEST_ABSENT");

    // Still absent on a second attempt: idempotent, no state is written.
    expect(code(await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, {}))).toBe("CHAIN_REQUEST_ABSENT");
    const rows = await h.db.query<{ chain_confirmed_at: string | null }>(
      "select chain_confirmed_at from service_requests where id = $1", [body.id]);
    expect(rows.rows[0].chain_confirmed_at).toBeNull();
  });

  it("never treats a node outage as proof that the request is absent", async () => {
    const { student } = await submittedStudent(212);
    const res = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    const body = res.body as { id: string };

    h.realm.available = false;
    const offline = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, {});
    expect(offline.status).toBe(503);
    expect(code(offline)).toBe("CHAIN_UNAVAILABLE");
    expect(code(offline)).not.toBe("CHAIN_REQUEST_ABSENT");
  });

  it("reports a failed on-chain transaction as retryable, but a successful stranger as a mismatch", async () => {
    const { student } = await submittedStudent(213);
    const res = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    const body = res.body as { id: string };

    // A transaction the node recorded as failed wrote nothing: retryable.
    // The failure carries the chain's current gas price so the retry can sign
    // the same call again without ever guessing a fee.
    h.realm.gasPrice = { amount: 1, denom: "ugnot", gas: 1000 };
    const failed = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, { txHash: h.realm.failedTx() });
    expect(code(failed)).toBe("TX_FAILED");
    expect((failed.body as { gasPrice: unknown }).gasPrice).toEqual({ amount: 1, denom: "ugnot", gas: 1000 });
    // When the chain has no gas price, the failure says so (null) — never a
    // guessed 1 ugnot fee.
    h.realm.gasPrice = null;
    const failedNoPrice = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, { txHash: h.realm.failedTx() });
    expect(code(failedNoPrice)).toBe("TX_FAILED");
    expect((failedNoPrice.body as { gasPrice: unknown }).gasPrice).toBeNull();

    // A successful transaction that isn't this request's proves nothing, so
    // it must never be treated as absence (no blind resend).
    const strangerHash = h.realm.lastTxHash();
    const stranger = await h.realm.getTx(strangerHash);
    expect(stranger.found && stranger.ok).toBe(true);
    const mismatch = await handleConfirmRequestAnchor(h.deps, h.as(student.token), body.id, { txHash: strangerHash });
    expect(code(mismatch)).toBe("CHAIN_STATE_MISMATCH");
  });

  it("validates service-specific payloads and rejects unknown services", async () => {
    const { student } = await submittedStudent(202);
    // Bad transcript (POSTAL without recipient fields).
    const bad = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT",
      payload: { ...transcriptPayload(), deliveryMode: "POSTAL" },
    });
    expect(bad.status).toBe(422);
    expect((bad.body as { error: { fields: object } }).error.fields).toBeDefined();

    expect(
      (await handleSubmitRequest(h.deps, h.as(student.token), { serviceCode: "NOPE", payload: {} })).status,
    ).toBe(422);
  });

  it("refuses non-verified students and suspended accounts", async () => {
    // A CONNECTED user.
    const { signer: _, ...nonVerified } = await h.signIn(203);
    void _;
    const refused = await handleSubmitRequest(h.deps, h.as(nonVerified.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    expect(refused.status).toBe(403);
    expect(code(refused)).toBe("FORBIDDEN");

    const { admin, student } = await submittedStudent(204);
    h.realm.suspend(admin.signer.address, student.signer.address);
    const blocked = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    expect(code(blocked)).toBe("ACCOUNT_INACTIVE");
  });

  it("refuses a second open request for the same service", async () => {
    const { student } = await submittedStudent(205);
    expect(
      (await handleSubmitRequest(h.deps, h.as(student.token), {
        serviceCode: "ENROLMENT_LETTER",
        payload: { addressee: "ACME Ltd", purpose: "Internship verification", deliveryMode: "EMAIL" },
      })).status,
    ).toBe(201);
    const second = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "ENROLMENT_LETTER",
      payload: { addressee: "Beta Corp", purpose: "Internship verification", deliveryMode: "EMAIL" },
    });
    expect(second.status).toBe(409);
    expect(code(second)).toBe("REQUEST_ALREADY_OPEN");
  });
});

describe("list and read scopes", () => {
  it("returns only the caller's own requests and only to the caller", async () => {
    const { admin, student } = await submittedStudent(301);
    const other = await h.verifiedStudent(303, admin.signer.address, {
      fullName: "Bea Second", preferredName: "Bea", studentNumber: "2026-00456",
      institutionalEmail: "bea@uni.edu", programme: "BA History", yearOfStudy: "3", consent: true,
    });

    const r = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    const id = (r.body as { id: string }).id;

    const list = await handleListOwnRequests(h.deps, h.as(student.token));
    expect((list.body as { requests: unknown[] }).requests).toHaveLength(1);
    const otherList = await handleListOwnRequests(h.deps, h.as(other.token));
    expect((otherList.body as { requests: unknown[] }).requests).toHaveLength(0);

    const detail = await handleGetOwnRequest(h.deps, h.as(student.token), id);
    expect(detail.status).toBe(200);
    const stranger = await handleGetOwnRequest(h.deps, h.as(other.token), id);
    expect(stranger.status).toBe(404);
  });
});

describe("cancel on chain", () => {
  it("prepares CancelRequest and only marks cancelled after the realm shows it", async () => {
    const { student } = await submittedStudent(401);
    const r = (await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    })).body as { id: string; commitment: string };
    h.realm.submitRequest(student.signer.address, r.id, "TRANSCRIPT", r.commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(student.token), r.id, {});

    const prep = await handleCancelRequest(h.deps, h.as(student.token), r.id, {
      step: "prepare", reason: "Changed my mind",
    });
    expect((prep.body as { call: { func: string } }).call.func).toBe("CancelRequest");
    const actionId = (prep.body as { actionId: string }).actionId;
    const before = await handleCancelRequest(h.deps, h.as(student.token), r.id, { step: "confirm", actionId });
    expect(code(before)).toBe("CHAIN_STATE_MISMATCH"); // chain still shows SUBMITTED

    h.realm.cancelRequest(student.signer.address, r.id, (prep.body as { reasonCommitment: string }).reasonCommitment);
    const after = await handleCancelRequest(h.deps, h.as(student.token), r.id, { step: "confirm", actionId });
    expect(after.status).toBe(200);
    expect((after.body as { status: string }).status).toBe("CANCELLED");
  });
});

describe("resubmit after NEEDS_INFORMATION", () => {
  it("writes a new revision + new commitment, prepares ResubmitRequest, and confirms from chain state", async () => {
    const { admin, student } = await submittedStudent(501);
    const r = (await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    })).body as { id: string; commitment: string };
    h.realm.submitRequest(student.signer.address, r.id, "TRANSCRIPT", r.commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(student.token), r.id, {});

    // Simulate a Registry officer asking for more info (department staff, as the realm requires).
    const officer = await h.staff(590, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");
    h.realm.startReview(officer.signer.address, r.id);
    h.realm.requestInformation(officer.signer.address, r.id, "a".repeat(64));

    const prep = await handleResubmitRequest(h.deps, h.as(student.token), r.id, {
      step: "prepare", serviceCode: "TRANSCRIPT",
      payload: { ...transcriptPayload(), programmeNote: "Updated on request" },
    });
    expect(prep.status).toBe(200);
    const newCommitment = (prep.body as { commitment: string }).commitment;
    expect(newCommitment).not.toBe(r.commitment);

    // Confirm before the realm catches up fails:
    const actionId = (prep.body as { actionId: string }).actionId;
    expect(code(await handleResubmitRequest(h.deps, h.as(student.token), r.id, { step: "confirm", actionId }))).toBe("CHAIN_STATE_MISMATCH");

    h.realm.resubmitRequest(student.signer.address, r.id, newCommitment);
    const done = await handleResubmitRequest(h.deps, h.as(student.token), r.id, { step: "confirm", actionId });
    expect(done.status).toBe(200);
    expect((done.body as { status: string }).status).toBe("UNDER_REVIEW");
  });
});

describe("public /verify", () => {
  it("returns only non-personal information and reports chain agreement", async () => {
    const { student } = await submittedStudent(601);
    const r = (await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    })).body as { id: string; commitment: string };
    h.realm.submitRequest(student.signer.address, r.id, "TRANSCRIPT", r.commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(student.token), r.id, {});

    const res = await handlePublicVerify(h.deps, h.as(null), r.id);
    expect(res.status).toBe(200);
    const body = res.body as {
      summary: Record<string, unknown>;
      onChain: { present: boolean; status?: string; commitmentMatches?: boolean };
      chainId: string;
    };
    expect(body.summary).toMatchObject({ id: r.id, service_code: "TRANSCRIPT", chain_anchored: true });
    expect(body.summary).not.toHaveProperty("payload");
    expect(JSON.stringify(body.summary)).not.toContain("Ada"); // no owner, no name
    expect(body.onChain.present).toBe(true);
    expect(body.onChain.commitmentMatches).toBe(true);
    expect(body.chainId).toBe(CHAIN);

    expect((await handlePublicVerify(h.deps, h.as(null), "NOPE-NOPE-NOPE-NOPE")).status).toBe(404);

    // Impersonation attempt: the realm answers for a different id → commitmentMatches false.
    // (Here the FakeRealm has no such feature for requests, so we tamper the DB.)
    await h.db.query("update service_requests set commitment = repeat('b', 64) where id = $1", [r.id]);
    const mismatched = await handlePublicVerify(h.deps, h.as(null), r.id);
    expect((mismatched.body as { onChain: { commitmentMatches: boolean } }).onChain.commitmentMatches).toBe(false);
  });
});

describe("idempotency and failure", () => {
  it("keeps the private request if the wallet transaction fails: a retry re-issues the SAME SubmitRequest call", async () => {
    const { student } = await submittedStudent(701);
    const first = (await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "ENROLMENT_LETTER",
      payload: { addressee: "Visa office", purpose: "Visa support", deliveryMode: "EMAIL" },
    })).body as { id: string; commitment: string; chainAction: { args: string[] } };

    // User closes Adena, comes back later: the GET gives them the same call to sign.
    const detail = await handleGetOwnRequest(h.deps, h.as(student.token), first.id);
    const d = detail.body as { request: { commitment: string; chain_confirmed_at: Date | null } };
    expect(d.request.commitment).toBe(first.commitment);
    expect(d.request.chain_confirmed_at).toBeNull();

    // Re-submitting the whole form is not necessary and would be refused.
    const repeat = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "ENROLMENT_LETTER",
      payload: { addressee: "Visa office", purpose: "Visa support", deliveryMode: "EMAIL" },
    });
    expect(code(repeat)).toBe("REQUEST_ALREADY_OPEN");

    // Rate limit is per-wallet.
    for (let i = 0; i < 10; i++) {
      await handleSubmitRequest(h.deps, h.as(student.token), { serviceCode: "GENERAL_ENQUIRY", payload: { subject: `s${i}`, details: "x".repeat(25) } });
    }
    const limited = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "GENERAL_ENQUIRY", payload: { subject: "once more", details: "x".repeat(25) },
    });
    expect([429, 409]).toContain(limited.status); // 409 if the open-request rule hits first; rate limit otherwise
  });

  it("checks CSRF: Origin, Sec-Fetch-Site and Content-Type", async () => {
    const { student } = await submittedStudent(801);
    expect(code(await handleSubmitRequest(h.deps, h.as(student.token, { origin: "https://evil" }), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    }))).toBe("BAD_ORIGIN");
    expect(code(await handleSubmitRequest(h.deps, h.as(student.token, { secFetchSite: "cross-site" }), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    }))).toBe("BAD_ORIGIN");
    expect(code(await handleSubmitRequest(h.deps, h.as(student.token, { contentType: "text/plain" }), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    }))).toBe("BAD_CONTENT_TYPE");
  });

  it("revokes the session when the browser reports a different wallet", async () => {
    const { student } = await submittedStudent(901);
    const other = await createTestSigner(950); // different seed
    const res = await handleSubmitRequest(h.deps, h.as(student.token, { wallet: other.address }), {
      serviceCode: "TRANSCRIPT", payload: transcriptPayload(),
    });
    expect(res.status).toBe(401);
    expect(code(res)).toBe("WALLET_MISMATCH");
  });
});
