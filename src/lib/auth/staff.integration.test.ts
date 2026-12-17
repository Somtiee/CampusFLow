import { beforeEach, describe, expect, it } from "vitest";
import { computeCommitment } from "@/lib/security/commitment";
import { createHarness, file, PDF_BYTES, type Harness } from "@/test/auth-harness";
import { RealmRejected } from "@/test/fake-realm";
import { handleGetDocument, handleUploadDocument } from "./documents";
import { handleConfirmRequestAnchor, handleGetOwnRequest, handleResubmitRequest, handleSubmitRequest } from "./requests";
import {
  handleStaffAction,
  handleStaffAddNote,
  handleStaffAuditVerification,
  handleStaffGetRequest,
  handleStaffListRequests,
  handleStaffReviewDocument,
} from "./staff";

/**
 * Prompt 07 — staff operations, end to end through the real handlers:
 * PGlite with the real migrations, real wallet signatures, and the TEST-ONLY
 * FakeRealm, which applies requests.gno's rules (handler scope, assignee,
 * transition graph). "Broadcasting" here means calling the FakeRealm with
 * exactly the call the server returned; no Onyx transaction happens.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

interface Call { pkgPath: string; func: string; args: string[]; caller: string }
interface Prepared { actionId: string; reused: boolean; call: Call; expected: { from: string; to: string } }

/** Applies a prepared call to the test realm, as Adena would broadcast it. */
function broadcast(call: Call) {
  const [id, arg] = call.args;
  const r = h.realm;
  switch (call.func) {
    case "StartReview": return r.startReview(call.caller, id);
    case "RequestInformation": return r.requestInformation(call.caller, id, arg);
    case "ApproveRequest": return r.approveRequest(call.caller, id, arg);
    case "RejectRequest": return r.rejectRequest(call.caller, id, arg);
    case "MarkReadyForCollection": return r.markReadyForCollection(call.caller, id);
    case "CompleteRequest": return r.completeRequest(call.caller, id, arg);
    case "AssignRequest": return r.assignRequest(call.caller, id, arg);
    case "UnassignRequest": return r.unassignRequest(call.caller, id);
  }
  throw new Error(`unexpected realm function ${call.func}`);
}

async function team(base: number) {
  const admin = await h.admin(base);
  const student = await h.verifiedStudent(base + 1, admin.signer.address);
  const registryAdmin = await h.staff(base + 2, admin.signer.address, "DEPARTMENT_ADMIN", "REGISTRY");
  const officerA = await h.staff(base + 3, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");
  const officerB = await h.staff(base + 4, admin.signer.address, "SERVICE_OFFICER", "REGISTRY");
  const bursary = await h.staff(base + 5, admin.signer.address, "SERVICE_OFFICER", "BURSARY");
  return { admin, student, registryAdmin, officerA, officerB, bursary };
}

/** A TRANSCRIPT request, submitted, anchored on the (test) realm and confirmed. */
async function anchoredRequest(student: { token: string; signer: { address: string } }, documentIds: string[] = []) {
  const res = await handleSubmitRequest(h.deps, h.as(student.token), {
    serviceCode: "TRANSCRIPT",
    payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", documentIds },
    documentIds,
  });
  expect(res.status).toBe(201);
  const { id, commitment } = res.body as { id: string; commitment: string };
  h.realm.submitRequest(student.signer.address, id, "TRANSCRIPT", commitment);
  expect((await handleConfirmRequestAnchor(h.deps, h.as(student.token), id, {})).status).toBe(200);
  return { id, commitment };
}

async function prepare(token: string, id: string, body: Record<string, unknown>) {
  return handleStaffAction(h.deps, h.as(token), id, { step: "prepare", ...body });
}

/** prepare → broadcast → confirm; returns the confirm result. */
async function act(token: string, id: string, body: Record<string, unknown>) {
  const p = await prepare(token, id, body);
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const prepared = p.body as Prepared;
  broadcast(prepared.call);
  const txHash = h.realm.lastTxHash(); // what Adena returns for the broadcast
  const c = await handleStaffAction(h.deps, h.as(token), id, { step: "confirm", actionId: prepared.actionId, txHash });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return { prepared, confirmed: c.body as { status: string; chainSeq: number; auditEntry: { actor: string; action: string; target?: string; subject?: string } }, txHash };
}

const dbRequest = async (id: string) =>
  (await h.db.query<{ status: string; assignee_address: string | null }>(
    "select status::text, assignee_address from service_requests where id = $1", [id])).rows[0];

describe("1. students and other non-staff are kept out of staff operations", { timeout: 90_000 }, () => {
  it("refuses a verified student and a role-less wallet on every staff endpoint", async () => {
    const t = await team(1100);
    const { id } = await anchoredRequest(t.student);
    const outsider = await h.signIn(1199);

    for (const who of [t.student, outsider]) {
      expect((await handleStaffListRequests(h.deps, h.as(who.token), {})).status).toBe(403);
      expect((await handleStaffGetRequest(h.deps, h.as(who.token), id)).status).toBe(403);
      expect((await prepare(who.token, id, { action: "START_REVIEW" })).status).toBe(403);
      expect((await handleStaffAddNote(h.deps, h.as(who.token), id, { body: "x" })).status).toBe(403);
    }
    expect((await dbRequest(id)).status).toBe("SUBMITTED");
  });
});

describe("2. unauthorized wallets cannot process requests", { timeout: 90_000 }, () => {
  it("lets an institution admin read but not decide or assign (the realm doesn't either)", async () => {
    const t = await team(1200);
    const { id } = await anchoredRequest(t.student);
    expect((await handleStaffGetRequest(h.deps, h.as(t.admin.token), id)).status).toBe(200);
    expect(code(await prepare(t.admin.token, id, { action: "START_REVIEW" }))).toBe("FORBIDDEN");
    expect(code(await prepare(t.admin.token, id, { action: "ASSIGN", officer: t.officerA.signer.address }))).toBe("FORBIDDEN");
    expect(code(await handleStaffAddNote(h.deps, h.as(t.admin.token), id, { body: "oversight" }))).toBe("FORBIDDEN");
    // And the realm agrees: an institution admin is not a request handler.
    expect(() => h.realm.startReview(t.admin.signer.address, id)).toThrow(RealmRejected);
  });
});

describe("3. department scope", { timeout: 90_000 }, () => {
  it("hides another department's requests and refuses actions on them", async () => {
    const t = await team(1300);
    const { id } = await anchoredRequest(t.student);
    expect((await handleStaffGetRequest(h.deps, h.as(t.bursary.token), id)).status).toBe(404);
    expect((await prepare(t.bursary.token, id, { action: "START_REVIEW" })).status).toBe(404);
    const inbox = await handleStaffListRequests(h.deps, h.as(t.bursary.token), {});
    expect((inbox.body as { total: number }).total).toBe(0);
    expect(() => h.realm.startReview(t.bursary.signer.address, id)).toThrow("ERR_OUT_OF_SCOPE");

    const registryInbox = await handleStaffListRequests(h.deps, h.as(t.officerA.token), {});
    expect((registryInbox.body as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([id]);
  });
});

describe("4–5. assignment", { timeout: 120_000 }, () => {
  it("records a valid assignment from the realm and then binds handling to the assignee", async () => {
    const t = await team(1400);
    const { id } = await anchoredRequest(t.student);
    const { prepared, confirmed } = await act(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.officerA.signer.address });
    expect(prepared.call).toMatchObject({ func: "AssignRequest", args: [id, t.officerA.signer.address], caller: t.registryAdmin.signer.address });
    // The realm's ASSIGN audit entry names BOTH wallets: the acting
    // administrator (actor) and the target officer (target).
    expect(confirmed.auditEntry).toMatchObject({
      action: "ASSIGN", actor: t.registryAdmin.signer.address, target: t.officerA.signer.address, subject: id,
    });
    // The projection stores the same attribution: actor and chain_target.
    const activity = await h.db.query<{ actor_address: string; chain_actor: string; chain_target: string }>(
      "select actor_address, chain_actor, chain_target from request_activity where request_id = $1 and action = 'ASSIGN'", [id]);
    expect(activity.rows).toEqual([
      { actor_address: t.registryAdmin.signer.address, chain_actor: t.registryAdmin.signer.address, chain_target: t.officerA.signer.address },
    ]);

    expect((await dbRequest(id)).assignee_address).toBe(t.officerA.signer.address);
    const assignment = await h.db.query<{ officer_address: string; assigned_by: string; unassigned_at: string | null; dept: string }>(
      `select a.officer_address, a.assigned_by, a.unassigned_at, d.code as dept from request_assignments a
         join service_requests r on r.id = a.request_id join departments d on d.id = r.department_id where a.request_id = $1`, [id]);
    expect(assignment.rows).toEqual([
      expect.objectContaining({ officer_address: t.officerA.signer.address, assigned_by: t.registryAdmin.signer.address, unassigned_at: null, dept: "REGISTRY" }),
    ]);
    const notice = await h.db.query("select 1 from notification_events where kind = 'OFFICER_ASSIGNED' and recipient_address = $1", [t.officerA.signer.address]);
    expect(notice.rows).toHaveLength(1);

    // Another officer of the same department may no longer handle it.
    expect(code(await prepare(t.officerB.token, id, { action: "START_REVIEW" }))).toBe("NOT_ASSIGNEE");
    await act(t.officerA.token, id, { action: "START_REVIEW" });
    expect((await dbRequest(id)).status).toBe("UNDER_REVIEW");

    const mine = await handleStaffListRequests(h.deps, h.as(t.officerA.token), { assignment: "ME" });
    expect((mine.body as { total: number }).total).toBe(1);
  });

  it("refuses invalid assignments", async () => {
    const t = await team(1500);
    const { id } = await anchoredRequest(t.student);
    // Service officers can't assign, not even to themselves.
    expect(code(await prepare(t.officerA.token, id, { action: "ASSIGN", officer: t.officerA.signer.address }))).toBe("FORBIDDEN");
    // Only service officers of the request's own department.
    expect(code(await prepare(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.bursary.signer.address }))).toBe("INVALID_ASSIGNEE");
    expect(code(await prepare(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.student.signer.address }))).toBe("INVALID_ASSIGNEE");
    expect(code(await prepare(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.registryAdmin.signer.address }))).toBe("INVALID_ASSIGNEE");
    expect(code(await prepare(t.registryAdmin.token, id, { action: "ASSIGN", officer: "not-an-address" }))).toBe("INVALID_ADDRESS");
    expect(code(await prepare(t.registryAdmin.token, id, { action: "UNASSIGN" }))).toBe("INVALID_TRANSITION");
    expect((await dbRequest(id)).assignee_address).toBeNull();
  });
});

describe("6–7. status transitions", { timeout: 120_000 }, () => {
  it("applies a valid transition only after the realm shows it, and refuses invalid ones", async () => {
    const t = await team(1600);
    const { id } = await anchoredRequest(t.student);

    // Invalid: the realm only allows APPROVE from UNDER_REVIEW.
    expect(code(await prepare(t.officerA.token, id, { action: "APPROVE" }))).toBe("INVALID_TRANSITION");
    expect(code(await prepare(t.officerA.token, id, { action: "COMPLETE" }))).toBe("INVALID_TRANSITION");

    const p = await prepare(t.officerA.token, id, { action: "START_REVIEW" });
    const prepared = p.body as Prepared;
    expect(prepared.call).toMatchObject({ func: "StartReview", args: [id] });
    expect(prepared.expected).toEqual({ from: "SUBMITTED", to: "UNDER_REVIEW" });
    // Prepared is not done: the private projection hasn't moved.
    expect((await dbRequest(id)).status).toBe("SUBMITTED");

    broadcast(prepared.call);
    const c = await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: prepared.actionId });
    expect(c.status).toBe(200);
    expect((await dbRequest(id)).status).toBe("UNDER_REVIEW");

    await act(t.officerA.token, id, { action: "APPROVE" });
    await act(t.officerA.token, id, { action: "MARK_READY_FOR_COLLECTION", message: "Collect from Registry desk 2." });
    await act(t.officerA.token, id, { action: "COMPLETE" });
    expect((await dbRequest(id)).status).toBe("COMPLETED");

    // Terminal: nothing reopens it.
    for (const action of ["START_REVIEW", "APPROVE", "REJECT", "REQUEST_INFORMATION"]) {
      expect(code(await prepare(t.officerA.token, id, { action, message: "Long enough explanation" }))).toBe("TERMINAL_STATE");
    }
    expect(code(await prepare(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.officerA.signer.address }))).toBe("TERMINAL_STATE");
  });
});

describe("8–11. transaction reliability", { timeout: 120_000 }, () => {
  it("returns the same call for a duplicate prepare and records the realm entry once", async () => {
    const t = await team(1700);
    const { id } = await anchoredRequest(t.student);
    const first = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;
    const second = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;
    expect(second.actionId).toBe(first.actionId);
    expect(second.reused).toBe(true);
    expect(second.call).toEqual(first.call);

    broadcast(first.call);
    // A second broadcast of the same call is refused by the realm and changes nothing.
    expect(() => broadcast(first.call)).toThrow("ERR_INVALID_TRANSITION");

    const c1 = await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: first.actionId });
    const c2 = await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: first.actionId });
    expect(c1.status).toBe(200);
    expect(c2.body).toEqual(c1.body);
    const rows = await h.db.query("select 1 from request_activity where request_id = $1 and action = 'START_REVIEW' and chain_seq is not null", [id]);
    expect(rows.rows).toHaveLength(1);
  });

  it("keeps the request unchanged when the staff member rejects the transaction in Adena", async () => {
    const t = await team(1800);
    const { id } = await anchoredRequest(t.student);
    const prepared = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;
    // Nothing was broadcast. Confirming early is "pending", never success.
    expect(code(await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: prepared.actionId }))).toBe("CHAIN_STATE_MISMATCH");
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "abandon", actionId: prepared.actionId })).status).toBe(200);
    expect(code(await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: prepared.actionId }))).toBe("ACTION_SUPERSEDED");
    expect((await dbRequest(id)).status).toBe("SUBMITTED");
    // Another officer can't abandon someone else's transaction.
    const again = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;
    expect((await handleStaffAction(h.deps, h.as(t.officerB.token), id, { step: "abandon", actionId: again.actionId })).status).toBe(404);
  });

  it("never reports success for a failed chain transaction or an unreachable chain", async () => {
    const t = await team(1900);
    const { id } = await anchoredRequest(t.student);
    const prepared = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;
    // The department admin assigns officer B on chain first; A's transaction then fails on the realm.
    h.realm.assignRequest(t.registryAdmin.signer.address, id, t.officerB.signer.address);
    expect(() => broadcast(prepared.call)).toThrow("ERR_NOT_ASSIGNEE");
    expect(code(await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: prepared.actionId }))).toBe("CHAIN_STATE_MISMATCH");
    expect((await dbRequest(id)).status).toBe("SUBMITTED");

    const b = (await prepare(t.officerB.token, id, { action: "START_REVIEW" })).body as Prepared;
    broadcast(b.call);
    h.realm.available = false;
    expect(code(await handleStaffAction(h.deps, h.as(t.officerB.token), id, { step: "confirm", actionId: b.actionId }))).toBe("CHAIN_UNAVAILABLE");
    expect((await dbRequest(id)).status).toBe("SUBMITTED");
    h.realm.available = true;
    expect((await handleStaffAction(h.deps, h.as(t.officerB.token), id, { step: "confirm", actionId: b.actionId })).status).toBe(200);
  });

  it("confirms a successful transaction from the realm's audit entry and syncs the student's view", async () => {
    const t = await team(2000);
    const { id } = await anchoredRequest(t.student);
    const { confirmed, txHash } = await act(t.officerA.token, id, { action: "START_REVIEW" });
    expect(confirmed.status).toBe("UNDER_REVIEW");
    expect(confirmed.auditEntry).toMatchObject({ action: "START_REVIEW", actor: t.officerA.signer.address, subject: id });
    const activity = await h.db.query<{ chain_tx: string; chain_actor: string; chain_seq: number }>(
      "select chain_tx, chain_actor, chain_seq from request_activity where request_id = $1 and action = 'START_REVIEW'", [id]);
    expect(activity.rows[0]).toMatchObject({ chain_tx: txHash, chain_actor: t.officerA.signer.address, chain_seq: confirmed.chainSeq });

    // A decision made elsewhere (directly on chain) still reaches the student.
    h.realm.approveRequest(t.officerA.signer.address, id, "");
    const own = await handleGetOwnRequest(h.deps, h.as(t.student.token), id);
    expect((own.body as { request: { status: string } }).request.status).toBe("APPROVED");
  });
});

describe("12–13. private documents and internal notes", { timeout: 120_000 }, () => {
  it("serves request documents only to the handling department, as short-lived links", async () => {
    const t = await team(2100);
    const up = await handleUploadDocument(h.deps, h.as(t.student.token, { contentType: "multipart/form-data; boundary=x" }), {
      purpose: "TRANSCRIPT_SUPPORT", applicationId: null, file: file(PDF_BYTES, "letter.pdf"),
    });
    expect(up.status).toBe(201);
    const docId = (up.body as { id: string }).id;
    const { id } = await anchoredRequest(t.student, [docId]);

    const ok = await handleGetDocument(h.deps, h.as(t.officerA.token), docId);
    expect(ok.status).toBe(200);
    const { url, expiresAt } = ok.body as { url: string; expiresAt: string };
    expect(url).toBeTruthy();
    expect(new Date(expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(h.deps.signedUrlTtlSeconds * 1000 + 1000);
    expect((await handleGetDocument(h.deps, h.as(t.bursary.token), docId)).status).toBe(403);

    // Document review is staff-only and requires an explanation when not accepted.
    expect(code(await handleStaffReviewDocument(h.deps, h.as(t.officerA.token), id, docId, { status: "NEEDS_REPLACEMENT" }))).toBe("INVALID_REQUEST");
    expect((await handleStaffReviewDocument(h.deps, h.as(t.officerA.token), id, docId, { status: "NEEDS_REPLACEMENT", note: "Page 2 is unreadable" })).status).toBe(201);
    expect((await handleStaffReviewDocument(h.deps, h.as(t.bursary.token), id, docId, { status: "ACCEPTED" })).status).toBe(404);
    const ws = (await handleStaffGetRequest(h.deps, h.as(t.officerA.token), id)).body as {
      request: { documents: { review: { status: string } | null }[]; requirements: { code: string; provided: boolean | null }[] };
    };
    expect(ws.request.documents[0].review?.status).toBe("NEEDS_REPLACEMENT");
    expect(ws.request.requirements.find((r) => r.code === "SUPPORTING_LETTER")?.provided).toBe(true);

    const own = JSON.stringify((await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body);
    expect(own).not.toContain("Page 2 is unreadable");
  });

  it("keeps internal notes away from the student and other departments", async () => {
    const t = await team(2200);
    const { id } = await anchoredRequest(t.student);
    const secret = "Internal: check the fee ledger before approving";
    expect((await handleStaffAddNote(h.deps, h.as(t.officerA.token), id, { body: secret })).status).toBe(201);
    expect((await handleStaffAddNote(h.deps, h.as(t.bursary.token), id, { body: "x" })).status).toBe(404);

    const staffView = JSON.stringify((await handleStaffGetRequest(h.deps, h.as(t.officerB.token), id)).body);
    expect(staffView).toContain(secret);
    const studentView = JSON.stringify((await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body);
    expect(studentView).not.toContain(secret);
    expect(studentView).not.toContain("INTERNAL_NOTE");
  });
});

describe("14–15. rejection and request for information", { timeout: 120_000 }, () => {
  it("requires an explanation, anchors only a salted commitment, and tells the student once confirmed", async () => {
    const t = await team(2310); // test keys are fill(seed % 256): avoid a 0 byte
    const { id } = await anchoredRequest(t.student);
    await act(t.officerA.token, id, { action: "START_REVIEW" });

    expect(code(await prepare(t.officerA.token, id, { action: "REJECT" }))).toBe("INVALID_REQUEST");
    expect(code(await prepare(t.officerA.token, id, { action: "REJECT", message: "No." }))).toBe("INVALID_REQUEST");

    const reason = "Your outstanding library fine must be cleared first.";
    const p = (await prepare(t.officerA.token, id, { action: "REJECT", message: reason, note: "Fine ref LIB-0042" })).body as Prepared;
    expect(p.call.func).toBe("RejectRequest");
    const commitment = p.call.args[1];
    expect(commitment).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(p.call)).not.toContain("library");

    // The stored record + salt reproduce the on-chain commitment.
    const row = (await h.db.query<{ commitment_record: Record<string, string | number>; salt: string }>(
      "select commitment_record, encode(commitment_salt, 'hex') as salt from request_staff_actions where id = $1", [p.actionId])).rows[0];
    expect(await computeCommitment("request_reject", row.commitment_record, new Uint8Array(Buffer.from(row.salt, "hex")))).toBe(commitment);

    // Before confirmation the student sees nothing.
    let own = (await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body as { request: { status: string; messages: { body: string }[] } };
    expect(own.request.messages).toEqual([]);

    broadcast(p.call);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId })).status).toBe(200);
    own = (await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body as typeof own;
    expect(own.request.status).toBe("REJECTED");
    expect(own.request.messages).toEqual([expect.objectContaining({ kind: "REJECTION", body: reason })]);
    expect(JSON.stringify(own)).not.toContain("LIB-0042");
    const history = await h.realm.getRequestHistory(id, 0, 50);
    expect(history.at(-1)).toMatchObject({ action: "REJECT", commitment });
  });

  it("asks for information, lets the student resubmit, and returns the request to review", async () => {
    const t = await team(2400);
    const { id } = await anchoredRequest(t.student);
    await act(t.officerA.token, id, { action: "START_REVIEW" });
    const ask = "Please confirm the programme name on your transcript.";
    const { prepared } = await act(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: ask });
    expect(prepared.call.func).toBe("RequestInformation");

    const own = (await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body as { request: { status: string; messages: { kind: string; body: string }[] } };
    expect(own.request.status).toBe("NEEDS_INFORMATION");
    expect(own.request.messages).toEqual([expect.objectContaining({ kind: "INFORMATION_REQUEST", body: ask })]);
    const notified = await h.db.query("select 1 from notification_events where kind = 'INFORMATION_REQUESTED' and recipient_address = $1", [t.student.signer.address]);
    expect(notified.rows).toHaveLength(1);

    // Staff can't move it while it waits on the student.
    expect(code(await prepare(t.officerA.token, id, { action: "APPROVE" }))).toBe("INVALID_TRANSITION");

    const re = await handleResubmitRequest(h.deps, h.as(t.student.token), id, {
      step: "prepare", serviceCode: "TRANSCRIPT",
      payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", programmeNote: "BSc Computer Science", documentIds: [] },
    });
    expect(re.status).toBe(200);
    h.realm.resubmitRequest(t.student.signer.address, id, (re.body as { commitment: string }).commitment);

    const ws = (await handleStaffGetRequest(h.deps, h.as(t.officerA.token), id)).body as {
      request: { status: string; activity: { action: string; on_chain: boolean }[] };
      actions: { action: string; allowed: boolean }[];
    };
    expect(ws.request.status).toBe("UNDER_REVIEW");
    expect(ws.request.activity.filter((a) => a.on_chain).map((a) => a.action)).toEqual(["START_REVIEW", "REQUEST_INFORMATION", "RESUBMIT"]);
    expect(ws.actions.find((a) => a.action === "APPROVE")?.allowed).toBe(true);
  });
});

describe("16. historical audit verification", { timeout: 120_000 }, () => {
  it("verifies every realm entry of the request and detects a tampered one", async () => {
    const t = await team(2500);
    const { id } = await anchoredRequest(t.student);
    await act(t.registryAdmin.token, id, { action: "ASSIGN", officer: t.officerA.signer.address });
    await act(t.officerA.token, id, { action: "START_REVIEW" });
    await act(t.officerA.token, id, { action: "APPROVE", message: "Approved; printing this week." });

    const v = (await handleStaffAuditVerification(h.deps, h.as(t.officerB.token), id)).body as {
      allVerified: boolean; commitmentMatches: boolean; entries: { seq: number; action: string; actor: string; verified: boolean }[];
    };
    expect(v.commitmentMatches).toBe(true);
    expect(v.allVerified).toBe(true);
    expect(v.entries.map((e) => e.action)).toEqual(["SUBMIT", "ASSIGN", "START_REVIEW", "APPROVE"]);
    expect(v.entries[1].actor).toBe(t.registryAdmin.signer.address);

    h.realm.tamperAudit(v.entries[2].seq);
    const after = (await handleStaffAuditVerification(h.deps, h.as(t.officerB.token), id)).body as typeof v;
    expect(after.allVerified).toBe(false);
    expect(after.entries[2].verified).toBe(false);
    expect((await handleStaffAuditVerification(h.deps, h.as(t.bursary.token), id)).status).toBe(404);
  });
});

describe("17. revoked staff", { timeout: 120_000 }, () => {
  it("loses access as soon as the realm revokes the role", async () => {
    const t = await team(2600);
    const { id } = await anchoredRequest(t.student);
    const pending = (await prepare(t.officerA.token, id, { action: "START_REVIEW" })).body as Prepared;

    h.realm.revokeRole(t.admin.signer.address, t.officerA.signer.address);
    expect((await handleStaffListRequests(h.deps, h.as(t.officerA.token), {})).status).toBe(403);
    expect((await handleStaffGetRequest(h.deps, h.as(t.officerA.token), id)).status).toBe(403);
    expect((await prepare(t.officerA.token, id, { action: "START_REVIEW" })).status).toBe(403);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: pending.actionId })).status).toBe(403);
    // The realm refuses the call it had been given, too.
    expect(() => broadcast(pending.call)).toThrow("ERR_UNAUTHORIZED");
    expect((await dbRequest(id)).status).toBe("SUBMITTED");
  });
});

describe("operational overview and inbox", { timeout: 120_000 }, () => {
  it("counts live data per scope and filters, sorts and paginates the inbox", async () => {
    const t = await team(2700);
    const first = await anchoredRequest(t.student);
    const enquiry = await handleSubmitRequest(h.deps, h.as(t.student.token), {
      serviceCode: "GENERAL_ENQUIRY", payload: { subject: "Exam timetable", details: "When will the resit timetable be published?" },
    });
    const e = enquiry.body as { id: string; commitment: string };
    h.realm.submitRequest(t.student.signer.address, e.id, "GENERAL_ENQUIRY", e.commitment);
    await handleConfirmRequestAnchor(h.deps, h.as(t.student.token), e.id, {});
    await act(t.registryAdmin.token, first.id, { action: "ASSIGN", officer: t.officerA.signer.address });
    await act(t.officerA.token, first.id, { action: "START_REVIEW" });

    const overview = await h.store.staffOverview(t.officerA.signer.address);
    expect(overview.counts).toMatchObject({ submitted: 1, under_review: 1, assigned_to_me: 1, my_pending_transactions: 0 });
    expect(overview.workload[0]).toMatchObject({ code: "REGISTRY", open: 2, unassigned: 1 });
    expect(overview.recent_activity.some((a) => a.on_chain && a.action === "START_REVIEW")).toBe(true);
    expect((await h.store.staffOverview(t.bursary.signer.address)).counts.submitted).toBe(0);

    const list = async (q: Record<string, string>) =>
      (await handleStaffListRequests(h.deps, h.as(t.officerB.token), q)).body as { total: number; items: { id: string }[] };
    expect((await list({ status: "UNDER_REVIEW" })).items.map((i) => i.id)).toEqual([first.id]);
    expect((await list({ service: "GENERAL_ENQUIRY" })).items.map((i) => i.id)).toEqual([e.id]);
    expect((await list({ q: first.id.slice(2, 10) })).items.map((i) => i.id)).toEqual([first.id]);
    expect((await list({ assignment: "UNASSIGNED" })).items.map((i) => i.id)).toEqual([e.id]);
    expect((await list({ sort: "submitted_asc" })).items.map((i) => i.id)).toEqual([first.id, e.id]);
    const page2 = await list({ pageSize: "1", page: "2", sort: "submitted_asc" });
    expect(page2.total).toBe(2);
    expect(page2.items.map((i) => i.id)).toEqual([e.id]);
    expect((await handleStaffListRequests(h.deps, h.as(t.officerB.token), { q: "%' or 1=1 --" })).status).toBe(400);
  });
});
