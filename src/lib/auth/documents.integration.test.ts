import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, file, PDF_BYTES, PNG_BYTES, type Harness } from "@/test/auth-harness";
import { handleDeleteDocument, handleGetDocument, handleUploadDocument } from "./documents";
import { handleConfirmRequestAnchor, handleGetOwnRequest, handleResubmitRequest, handleSubmitRequest } from "./requests";
import { handleGetApplication, handleSubmitVerification } from "./applications";
import { handleStaffAction, handleStaffGetRequest, handleStaffRequestMissingEvidence, handleStaffReviewDocument } from "./staff";

/**
 * Prompt 06 (continued) — private document management and service-specific
 * requirement enforcement, through the real handlers on PGlite with the real
 * migrations, real wallet signatures and the TEST-ONLY realm double.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

async function team(seed = 1100) {
  const admin = await h.admin(seed);
  const student = await h.verifiedStudent(seed + 1, admin.signer.address);
  const officer = await h.staff(seed + 2, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");
  const bursary = await h.staff(seed + 3, admin.signer.address, "SERVICE_OFFICER", "BURSARY");
  return { admin, student, officer, bursary };
}

async function uploadFor(
  token: string,
  args: { purpose: string; serviceCode?: string; requirementCode?: string; bytes?: Uint8Array; name?: string },
) {
  return handleUploadDocument(h.deps, h.as(token, { contentType: "multipart/form-data; boundary=x" }), {
    purpose: args.purpose,
    applicationId: null,
    serviceCode: args.serviceCode ?? null,
    requirementCode: args.requirementCode ?? null,
    file: file(args.bytes ?? PDF_BYTES, args.name ?? "evidence.pdf"),
  });
}

describe("document upload validation", () => {
  it("authenticates, checks ownership and rejects masqueraded or oversized files", async () => {
    const t = await team(1200);
    // No session.
    const anon = await uploadFor("", { purpose: "TRANSCRIPT_SUPPORT", serviceCode: "TRANSCRIPT", requirementCode: "SUPPORTING_LETTER" });
    expect(anon.status).toBe(401);

    // A wallet without the verified-student state cannot upload request evidence.
    const outsider = await h.signIn(1299);
    expect(code(await uploadFor(outsider.token, { purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE" }))).toBe("FORBIDDEN");

    // HTML renamed to .pdf is refused on its bytes, not its extension.
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(code(await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE", bytes: html, name: "receipt.pdf",
    }))).toBe("UNSUPPORTED_FILE_TYPE");

    // Oversized file.
    const big = new Uint8Array(h.deps.maxDocumentBytes + 1);
    big.set(PDF_BYTES);
    expect(code(await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE", bytes: big,
    }))).toBe("FILE_TOO_LARGE");

    // A requirement from another service / unknown requirement is refused.
    expect(code(await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "NOT_A_REQUIREMENT",
    }))).toBe("INVALID_REQUEST");

    // Valid PDF for the configured requirement is stored, hashed, and catalogue-linked.
    const ok = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE", bytes: PNG_BYTES, name: "receipt.png",
    });
    expect(ok.status).toBe(201);
    const body = ok.body as { id: string; mimeType: string; serviceCode: string; requirementCode: string; status: string };
    expect(body).toMatchObject({ mimeType: "image/png", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE", status: "UPLOADED" });
    expect(JSON.stringify(ok.body)).not.toMatch(/https?:|storage|bucket/);
  });
});

describe("service-specific required documents", () => {
  it("refuses FEE_CLEARANCE without the required payment evidence and accepts it with the configured document", async () => {
    const t = await team(1300);
    const clearancePayload = (documentIds: string[]) => ({
      departmentCode: "BURSARY", academicYear: "2025/2026", acknowledgement: true, documentIds,
    });

    // Missing required evidence.
    const missing = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE", payload: clearancePayload([]), documentIds: [],
    });
    expect(missing.status).toBe(422);
    expect(code(missing)).toBe("REQUIRED_DOCUMENTS_MISSING");
    expect((missing.body as { missing: { code: string }[] }).missing.map((m) => m.code)).toEqual(["PAYMENT_EVIDENCE"]);

    // An unlinked document with a purpose that matches the requirement is accepted.
    const up = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    expect(up.status).toBe(201);
    const docId = (up.body as { id: string }).id;

    // Evidence attached in the body must match the documentIds committed in the payload.
    const mismatch = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE", payload: clearancePayload([docId]), documentIds: [],
    });
    expect(code(mismatch)).toBe("DOCUMENT_MISMATCH");

    const ok = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE", payload: clearancePayload([docId]), documentIds: [docId],
    });
    expect(ok.status).toBe(201);
    const reqId = (ok.body as { id: string }).id;
    const attached = await h.db.query<{ document_id: string; revision: number }>(
      "select document_id, revision from request_documents where request_id = $1", [reqId]);
    expect(attached.rows).toEqual([{ document_id: docId, revision: 1 }]);
  });

  it("answers TRANSCRIPT with the configured optional requirement only (no universal rule)", async () => {
    const { student } = await team(1400);
    const ok = await handleSubmitRequest(h.deps, h.as(student.token), {
      serviceCode: "TRANSCRIPT",
      payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", documentIds: [] },
      documentIds: [],
    });
    expect(ok.status).toBe(201); // SUPPORTING_LETTER is optional in the seeded catalogue
  });
});

describe("protected viewing, removal and isolation", () => {
  it("issues short-lived signed URLs only after authorisation, and supports download mode", async () => {
    const t = await team(1500);
    const up = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    const docId = (up.body as { id: string }).id;

    const meta = await handleGetDocument(h.deps, h.as(t.student.token), docId, { meta: "1" });
    expect(meta.status).toBe(200);
    expect((meta.body as { metadata: { name: string; serviceCode: string; requirementCode: string } }).metadata).toMatchObject({
      name: "evidence.pdf", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    expect(h.memory.signed).toHaveLength(0); // metadata needs no signed URL

    const read = await handleGetDocument(h.deps, h.as(t.student.token), docId);
    expect(read.status).toBe(200);
    const body = read.body as { url: string; expiresAt: string; previewable: boolean };
    expect(body.previewable).toBe(true);
    const ttlMs = new Date(body.expiresAt).getTime() - h.deps.now().getTime();
    expect(ttlMs).toBeGreaterThan(h.deps.signedUrlTtlSeconds * 1000 - 1000);
    expect(ttlMs).toBeLessThanOrEqual(h.deps.signedUrlTtlSeconds * 1000);
    expect(h.memory.signed.at(-1)?.ttlSeconds).toBe(60);

    const dl = await handleGetDocument(h.deps, h.as(t.student.token), docId, { download: "1" });
    expect(dl.status).toBe(200);
    expect(h.memory.signed.at(-1)?.download).toBe("evidence.pdf");

    // Another student cannot read it.
    const other = await h.verifiedStudent(1599, t.admin.signer.address, {
      fullName: "Bea Other", preferredName: "Bea", studentNumber: "2026-01999",
      institutionalEmail: "bea@uni.edu", programme: "BA", yearOfStudy: "1", consent: true,
    });
    expect(code(await handleGetDocument(h.deps, h.as(other.token), docId))).toBe("FORBIDDEN");
    // A Bursary officer of the handling department...
    const pending = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE",
      payload: { departmentCode: "BURSARY", academicYear: "2025/2026", acknowledgement: true, documentIds: [docId] },
      documentIds: [docId],
    });
    expect(pending.status).toBe(201);
    const { id, commitment } = pending.body as { id: string; commitment: string };
    h.realm.submitRequest(t.student.signer.address, id, "FEE_CLEARANCE", commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(t.student.token), id, {});
    // ...can read it; a Registry officer cannot.
    expect((await handleGetDocument(h.deps, h.as(t.bursary.token), docId)).status).toBe(200);
    expect(code(await handleGetDocument(h.deps, h.as(t.officer.token), docId))).toBe("FORBIDDEN");
  });

  it("removes drafts, allows removal only while a request is open to amendment, and never committed evidence", async () => {
    const t = await team(1600);
    const up = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    const docId = (up.body as { id: string }).id;

   // Draft removal works and the storage object is removed.
    const removed = await handleDeleteDocument(h.deps, h.as(t.student.token, { method: "DELETE", wallet: t.student.signer.address }), docId);
    expect(removed.status).toBe(200);
    expect((await handleGetDocument(h.deps, h.as(t.student.token), docId)).status).toBe(404);

    // Attach a fresh document to a request and commit it.
    const up2 = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    const doc2 = (up2.body as { id: string }).id;
    const sub = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE",
      payload: { departmentCode: "BURSARY", academicYear: "2025/2026", acknowledgement: true, documentIds: [doc2] },
      documentIds: [doc2],
    });
    const { id, commitment } = sub.body as { id: string; commitment: string };
    h.realm.submitRequest(t.student.signer.address, id, "FEE_CLEARANCE", commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(t.student.token), id, {});

    // Committed: removal refused.
    expect(code(await handleDeleteDocument(h.deps, h.as(t.student.token, { method: "DELETE", wallet: t.student.signer.address }), doc2))).toBe("DOCUMENT_COMMITTED");
    // Neither can another wallet remove it.
    expect((await handleDeleteDocument(h.deps, h.as(t.bursary.token, { method: "DELETE", wallet: t.bursary.signer.address }), doc2)).status).toBe(403);
  });
});

describe("staff document review and private notes", () => {
  it("records accepted/rejected/needs-replacement reviews, missing evidence, and keeps notes away from the student", async () => {
    const t = await team(1700);
    const up = await uploadFor(t.student.token, {
      purpose: "CLEARANCE", serviceCode: "FEE_CLEARANCE", requirementCode: "PAYMENT_EVIDENCE",
    });
    const docId = (up.body as { id: string }).id;
    const sub = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "FEE_CLEARANCE",
      payload: { departmentCode: "BURSARY", academicYear: "2025/2026", acknowledgement: true, documentIds: [docId] },
      documentIds: [docId],
    });
    const { id, commitment } = sub.body as { id: string; commitment: string };
    h.realm.submitRequest(t.student.signer.address, id, "FEE_CLEARANCE", commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(t.student.token), id, {});

    // Only department staff review documents.
    expect((await handleStaffReviewDocument(h.deps, h.as(t.bursary.token), id, docId, { status: "ACCEPTED" })).status).toBe(201);
    expect((await handleStaffReviewDocument(h.deps, h.as(t.officer.token), id, docId, { status: "ACCEPTED" })).status).toBe(404);
    expect(code(await handleStaffReviewDocument(h.deps, h.as(t.bursary.token), id, docId, { status: "REJECTED" }))).toBe("INVALID_REQUEST");
    expect((await handleStaffReviewDocument(h.deps, h.as(t.bursary.token), id, docId, { status: "NEEDS_REPLACEMENT", note: "Receipt is cut off" })).status).toBe(201);

    // Missing evidence record (staff-only note).
    expect((await handleStaffRequestMissingEvidence(h.deps, h.as(t.bursary.token), id, {
      requirementCode: "PAYMENT_EVIDENCE", note: "Bank stamp missing from the receipt",
    })).status).toBe(201);
    expect((await handleStaffRequestMissingEvidence(h.deps, h.as(t.bursary.token), id, {
      requirementCode: "NO_SUCH_REQ", note: "x",
    })).status).toBe(404);
    expect((await handleStaffRequestMissingEvidence(h.deps, h.as(t.officer.token), id, {
      requirementCode: "PAYMENT_EVIDENCE", note: "x",
    })).status).toBe(404);

    // Staff see review + missing evidence state.
    const ws = (await handleStaffGetRequest(h.deps, h.as(t.bursary.token), id)).body as {
      request: { documents: { review: { status: string; note: string } | null }[]; requirements: { code: string; missing_requested: boolean | null }[] };
    };
    expect(ws.request.documents[0].review?.status).toBe("NEEDS_REPLACEMENT");
    expect(ws.request.requirements.find((r) => r.code === "PAYMENT_EVIDENCE")?.missing_requested).toBe(true);

    // The student sees status only; never the staff note.
    const own = (await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body as {
      request: { documents: { reviewStatus: string | null }[] };
    };
    expect(own.request.documents[0].reviewStatus).toBe("NEEDS_REPLACEMENT");
    const serialized = JSON.stringify(own);
    expect(serialized).not.toContain("Receipt is cut off");
    expect(serialized).not.toContain("Bank stamp");
    expect(serialized).not.toContain("internal_notes");
  });
});

describe("resubmission document commitments", () => {
  it("attaches a resubmission's new documents only once the realm confirms the resubmission", async () => {
    const t = await team(1800);
    // A TRANSCRIPT request with no optional letter initially.
    const sub = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "TRANSCRIPT",
      payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", documentIds: [] },
      documentIds: [],
    });
    const { id, commitment } = sub.body as { id: string; commitment: string };
    h.realm.submitRequest(t.student.signer.address, id, "TRANSCRIPT", commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(t.student.token), id, {});

    // Officer asks for more information.
    const prep = await handleStaffAction(h.deps, h.as(t.officer.token), id, { step: "prepare", action: "START_REVIEW" });
    expect(prep.status).toBe(200);
    const start = prep.body as { actionId: string; call: { func: string; args: string[]; caller: string } };
    h.realm.startReview(t.officer.signer.address, id);
    await handleStaffAction(h.deps, h.as(t.officer.token), id, { step: "confirm", actionId: start.actionId });

    const ask = await handleStaffAction(h.deps, h.as(t.officer.token), id, {
      step: "prepare", action: "REQUEST_INFORMATION", message: "Please add your supporting letter.",
    });
    const askBody = ask.body as { actionId: string; call: { func: string; args: string[]; caller: string } };
    h.realm.requestInformation(t.officer.signer.address, id, askBody.call.args[1]);
    await handleStaffAction(h.deps, h.as(t.officer.token), id, { step: "confirm", actionId: askBody.actionId });

    // Student uploads the supporting letter and prepares a resubmission.
    const up = await uploadFor(t.student.token, {
      purpose: "TRANSCRIPT_SUPPORT", serviceCode: "TRANSCRIPT", requirementCode: "SUPPORTING_LETTER",
    });
    const docId = (up.body as { id: string }).id;
    const resub = await handleResubmitRequest(h.deps, h.as(t.student.token), id, {
      step: "prepare",
      serviceCode: "TRANSCRIPT",
      payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", documentIds: [docId] },
      documentIds: [docId],
    });
    expect(resub.status).toBe(200);
    const newCommitment = (resub.body as { commitment: string }).commitment;

    // Not attached until the realm confirms.
    const before = await h.db.query("select 1 from request_documents where request_id = $1 and document_id = $2", [id, docId]);
    expect(before.rows).toHaveLength(0);

    h.realm.resubmitRequest(t.student.signer.address, id, newCommitment);
    const done = await handleResubmitRequest(h.deps, h.as(t.student.token), id, {
      step: "confirm", actionId: (resub.body as { actionId: string }).actionId,
    });
    expect(done.status).toBe(200);

    const after = await h.db.query<{ revision: number }>(
      "select revision from request_documents where request_id = $1 and document_id = $2", [id, docId]);
    expect(after.rows).toEqual([{ revision: 2 }]);
  });
});

describe("verification document access remains intact", () => {
  it("allows an applicant to upload verification evidence and an admin to read it", async () => {
    const admin = await h.admin(1900);
    const applicant = await h.signIn(1901);
    const sub = await handleSubmitVerification(h.deps, h.as(applicant.token), {
      kind: "STUDENT",
      details: {
        fullName: "Ada Verify", preferredName: "Ada", studentNumber: "2026-01901",
        institutionalEmail: "ada.v@uni.edu", programme: "BSc", yearOfStudy: "1", consent: true,
      },
    });
    const appId = (sub.body as { id: string }).id;
    const up = await handleUploadDocument(h.deps, h.as(applicant.token, { contentType: "multipart/form-data; boundary=x" }), {
      purpose: "VERIFICATION", applicationId: appId, serviceCode: null, requirementCode: null, file: file(PNG_BYTES, "id.png"),
    });
    expect(up.status).toBe(201);
    const docId = (up.body as { id: string }).id;
    expect((await handleGetApplication(h.deps, h.as(admin.token), appId)).status).toBe(200);
    expect((await handleGetDocument(h.deps, h.as(admin.token), docId)).status).toBe(200);
    // An unrelated wallet cannot read it.
    const other = await h.signIn(1902);
    expect((await handleGetDocument(h.deps, h.as(other.token), docId)).status).toBe(403);
  });
});
