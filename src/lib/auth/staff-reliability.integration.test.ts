import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "@/test/auth-harness";
import { handleConfirmRequestAnchor, handleGetOwnRequest, handleSubmitRequest } from "./requests";
import { flushOutbox, inAppChannel, type OutboxEvent } from "./notifications";
import { handleStaffAction, handleStaffGetRequest } from "./staff";

/**
 * Prompt 02 regression tests — staff message immutability, action versions,
 * late transaction reconciliation and reliable notification delivery.
 * PGlite + real migrations + real signatures + FakeRealm.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;

interface Call { pkgPath: string; func: string; args: string[]; caller: string }
interface Prepared { actionId: string; reused: boolean; commitment: string | null; version?: number; call: Call; expected: { from: string; to: string } }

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
  return { admin, student, registryAdmin, officerA, officerB };
}

async function anchoredRequest(student: { token: string; signer: { address: string } }) {
  const res = await handleSubmitRequest(h.deps, h.as(student.token), {
    serviceCode: "TRANSCRIPT",
    payload: { type: "ELECTRONIC_PDF", copies: 1, deliveryMode: "PICKUP", documentIds: [] },
    documentIds: [],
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

async function startReview(token: string, id: string) {
  const p = await prepare(token, id, { action: "START_REVIEW" });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const prepared = p.body as Prepared;
  broadcast(prepared.call);
  const c = await handleStaffAction(h.deps, h.as(token), id, { step: "confirm", actionId: prepared.actionId });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return { prepared, txHash: h.realm.lastTxHash() };
}

async function ownRequest(studentToken: string, id: string) {
  return ((await handleGetOwnRequest(h.deps, h.as(studentToken), id)).body as {
    request: { messages: { body: string; kind: string }[]; status: string; activity: { action: string }[] };
  }).request;
}

describe("1–4. action versions and immutable messages", { timeout: 120_000 }, () => {
  it("reuses an identical pending action (same id, commitment and version)", async () => {
    const t = await team(3100);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const body = { action: "REQUEST_INFORMATION", message: "Please upload the missing transcript page." };
    const a = (await prepare(t.officerA.token, id, body)).body as Prepared;
    const b = (await prepare(t.officerA.token, id, body)).body as Prepared;
    expect(b.reused).toBe(true);
    expect(b.actionId).toBe(a.actionId);
    expect(b.commitment).toBe(a.commitment);
    expect(b.version).toBe(a.version);
    expect((a.version ?? 0)).toBeGreaterThan(0);
    const rows = await h.db.query("select 1 from request_staff_actions where request_id = $1 and action = 'REQUEST_INFORMATION'", [id]);
    expect(rows.rows).toHaveLength(1);
  });

  it("creates a new immutable version with a new commitment when the message is edited", async () => {
    const t = await team(3200);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const first = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: "First explanation text." })).body as Prepared;
    const second = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: "Second explanation text." })).body as Prepared;
    expect(second.reused).toBe(false);
    expect(second.actionId).not.toBe(first.actionId);
    expect(second.commitment).not.toBe(first.commitment);
    expect(second.commitment).toMatch(/^[0-9a-f]{64}$/);
    expect(second.version).toBe((first.version ?? 0) + 1);

    const rows = await h.db.query<{ id: string; state: string; version: number; student_message: string; commitment: string }>(
      "select id, state, version, student_message, commitment from request_staff_actions where request_id = $1 and action = 'REQUEST_INFORMATION' order by version", [id]);
    expect(rows.rows).toHaveLength(2);
    // Versions increment across the actor's actions on the request (START_REVIEW took the first).
    expect(rows.rows[0]).toMatchObject({
      id: first.actionId, state: "SUPERSEDED", version: first.version,
      student_message: "First explanation text.", commitment: first.commitment,
    });
    expect(rows.rows[1]).toMatchObject({
      id: second.actionId, state: "PREPARED", version: second.version,
      student_message: "Second explanation text.", commitment: second.commitment,
    });
    expect(Number(rows.rows[1].version)).toBe(Number(rows.rows[0].version) + 1);
  });

  it("releases the newly approved message and never lets the old prepared message replace it", async () => {
    const t = await team(3300);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const oldMsg = "OLD: explanation that must not be sent.";
    const newMsg = "NEW: corrected explanation for the student.";
    const oldAction = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: oldMsg })).body as Prepared;
    const newAction = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: newMsg })).body as Prepared;

    broadcast(newAction.call);
    const c = await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: newAction.actionId });
    expect(c.status).toBe(200);

    const own = await ownRequest(t.student.token, id);
    expect(own.messages.map((m) => m.body)).toEqual([newMsg]);
    const oldRow = (await h.db.query<{ student_message: string; state: string; commitment: string }>(
      "select student_message, state, commitment from request_staff_actions where id = $1", [oldAction.actionId])).rows[0];
    expect(oldRow).toMatchObject({ student_message: oldMsg, state: "SUPERSEDED", commitment: oldAction.commitment });
    expect(oldAction.commitment).not.toBe(newAction.commitment);
  });

  it("keeps a distinct commitment per edited message while leaving an unchanged one reusable", async () => {
    const t = await team(3400);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const a = (await prepare(t.officerA.token, id, { action: "APPROVE", message: "Approved note v1" })).body as Prepared;
    const b = (await prepare(t.officerA.token, id, { action: "APPROVE", message: "Approved note v1" })).body as Prepared;
    expect(b.reused).toBe(true);
    expect(b.commitment).toBe(a.commitment);
    const c = (await prepare(t.officerA.token, id, { action: "APPROVE", message: "Approved note v2" })).body as Prepared;
    expect(c.commitment).not.toBe(a.commitment);
    expect(c.actionId).not.toBe(a.actionId);
  });
});

describe("5–8. late transaction reconciliation", { timeout: 120_000 }, () => {
  it("reconciles a late transaction after the browser disconnected (broadcast-unknown)", async () => {
    const t = await team(3500);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const msg = "And here is the late explanation after disconnection.";
    const p = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: msg })).body as Prepared;
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "awaiting", actionId: p.actionId })).status).toBe(200);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "broadcast", actionId: p.actionId })).status).toBe(200);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId })).status).toBe(409);

    // The transaction lands on chain later.
    broadcast(p.call);
    const ws = await handleStaffGetRequest(h.deps, h.as(t.officerB.token), id);
    expect(ws.status).toBe(200);
    const own = await ownRequest(t.student.token, id);
    expect(own.status).toBe("NEEDS_INFORMATION");
    expect(own.messages.map((m) => m.body)).toEqual([msg]);
    const row = (await h.db.query<{ state: string; phase: string; chain_seq: number }>(
      "select state, phase, chain_seq from request_staff_actions where id = $1", [p.actionId])).rows[0];
    expect(row).toMatchObject({ state: "CONFIRMED", phase: "CONFIRMED" });
    expect(row.chain_seq).toBeGreaterThan(0);
  });

  it("recovers the original message of an action that was superseded before its transaction landed", async () => {
    const t = await team(3600);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const oldMsg = "Original committed message for the first action.";
    const newMsg = "Replacement message for the newer action.";
    const oldAction = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: oldMsg })).body as Prepared;
    const newAction = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: newMsg })).body as Prepared;

    // The old, superseded action's transaction lands late.
    broadcast(oldAction.call);
    expect((await handleStaffGetRequest(h.deps, h.as(t.officerA.token), id)).status).toBe(200);

    const own = await ownRequest(t.student.token, id);
    expect(own.messages.map((m) => m.body)).toEqual([oldMsg]);
    const oldRow = (await h.db.query<{ state: string; student_message: string }>(
      "select state, student_message from request_staff_actions where id = $1", [oldAction.actionId])).rows[0];
    expect(oldRow).toMatchObject({ state: "CONFIRMED", student_message: oldMsg });
    const newer = (await h.db.query<{ state: string }>(
      "select state from request_staff_actions where id = $1", [newAction.actionId])).rows[0];
    expect(newer.state).not.toBe("CONFIRMED");
  });

  it("rejects a wrong transaction hash and keeps the action unconfirmed", async () => {
    const t = await team(3700);
    const { id } = await anchoredRequest(t.student);
    const start = await startReview(t.officerA.token, id);
    const msg = "This message should not be released by a bogus hash.";
    const p = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: msg })).body as Prepared;
    broadcast(p.call);
    // The START_REVIEW transaction hash is a real transaction, but not the one that wrote this entry.
    const wrongHash = start.txHash;
    const c = await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId, txHash: wrongHash });
    expect(c.status).toBe(409);
    expect(code(c)).toBe("TX_MISMATCH");

    // The browser-reported hash is never stored. A later read reconciles from
    // the realm itself: the action confirms with the genuine located hash,
    // and the genuine message is released.
    const own = await ownRequest(t.student.token, id);
    expect(own.messages.map((m) => m.body)).toEqual([msg]);
    const row = (await h.db.query<{ state: string; chain_tx: string }>(
      "select state, chain_tx from request_staff_actions where id = $1", [p.actionId])).rows[0];
    expect(row.state).toBe("CONFIRMED");
    expect(row.chain_tx).not.toBe(wrongHash);
    expect(row.chain_tx).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("9–10. notification outbox reliability", { timeout: 120_000 }, () => {
  it("does not deliver a duplicate notification on duplicate projections", async () => {
    const t = await team(3800);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const msg = "Information request note.";
    const p = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: msg })).body as Prepared;
    broadcast(p.call);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId })).status).toBe(200);
    expect((await handleStaffGetRequest(h.deps, h.as(t.officerA.token), id)).status).toBe(200);
    expect((await handleStaffGetRequest(h.deps, h.as(t.officerB.token), id)).status).toBe(200);
    const events = await h.db.query<{ id: number; staff_action_id: string; message_id: string }>(
      "select id, staff_action_id, message_id from notification_events where request_id = $1 and kind = 'INFORMATION_REQUESTED'", [id]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].staff_action_id).toBe(p.actionId);
    expect(events.rows[0].message_id).not.toBeNull();
    const body = await h.db.query<{ body: string }>("select body from request_messages where id = $1", [events.rows[0].message_id]);
    expect(body.rows[0].body).toBe(msg);
    // The row was delivered on confirmation; repeated marks are idempotent and
    // do not increment the delivery counter.
    const before = (await h.db.query<{ delivery_attempts: number; delivered_at: string }>(
      "select delivery_attempts, delivered_at from notification_events where id = $1", [events.rows[0].id])).rows[0];
    const again = await h.store.notificationMarkDelivered(Number(events.rows[0].id));
    expect(again).toMatchObject({ ok: true, already: true });
    const after = (await h.db.query<{ delivery_attempts: number; delivered_at: string }>(
      "select delivery_attempts, delivered_at from notification_events where id = $1", [events.rows[0].id])).rows[0];
    expect(after.delivery_attempts).toBe(before.delivery_attempts);
    expect(String(after.delivered_at)).toBe(String(before.delivered_at));
  });

  it("retries a failed notification until it succeeds", async () => {
    const t = await team(3900);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const p = (await prepare(t.officerA.token, id, { action: "REQUEST_INFORMATION", message: "Retry me message." })).body as Prepared;
    broadcast(p.call);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId })).status).toBe(200);

    // Isolate the retry scenario: nothing else pending.
    await h.db.query("update notification_events set delivered_at = now(), delivery_status = 'DELIVERED' where delivered_at is null");
    const inserted = await h.db.query<{ id: number }>(
      `insert into notification_events (kind, request_id, recipient_address, chain_seq, idempotency_key, delivery_status)
       values ('STATUS_CHANGED', $1, $2, 999, 'retry-test-key', 'PENDING') returning id`,
      [id, t.student.signer.address]);
    const eventId = Number(inserted.rows[0].id);

    let attempts = 0;
    const flaky = {
      async deliver(event: OutboxEvent) {
        attempts += 1;
        if (attempts === 1) throw new Error("channel unavailable");
        expect(event.message_body).toBeNull();
      },
    };
    const r1 = await flushOutbox(h.deps, flaky, { limit: 1 });
    expect(r1.failed).toBe(1);
    expect(r1.failedIds).toEqual([eventId]);
    const failedRow = (await h.db.query<{ delivery_status: string; delivery_attempts: number; last_error: string }>(
      "select delivery_status, delivery_attempts, last_error from notification_events where id = $1", [eventId])).rows[0];
    expect(failedRow).toMatchObject({ delivery_status: "FAILED", delivery_attempts: 1 });
    expect(failedRow.last_error).toContain("channel unavailable");

    await h.db.query("update notification_events set next_attempt_at = now() - interval '1 second' where id = $1", [eventId]);
    const r2 = await flushOutbox(h.deps, inAppChannel, { limit: 1 });
    expect(r2.delivered).toBe(1);
    expect(r2.deliveredIds).toEqual([eventId]);
    const deliveredRow = (await h.db.query<{ delivery_status: string; delivered_at: string | null }>(
      "select delivery_status, delivered_at from notification_events where id = $1", [eventId])).rows[0];
    expect(deliveredRow.delivery_status).toBe("DELIVERED");
    expect(deliveredRow.delivered_at).not.toBeNull();
  });
});

describe("11–12. isolation and privacy", { timeout: 120_000 }, () => {
  it("keeps concurrent staff actions isolated per actor and per request", async () => {
    const t = await team(4000);
    const first = await anchoredRequest(t.student);
    await startReview(t.officerA.token, first.id);
    const a = (await prepare(t.officerA.token, first.id, { action: "REQUEST_INFORMATION", message: "A's message to the student." })).body as Prepared;

    const student2 = await h.verifiedStudent(4005, t.admin.signer.address);
    const second = await anchoredRequest(student2);
    const b = (await prepare(t.officerB.token, second.id, { action: "START_REVIEW" })).body as Prepared;
    expect(a.actionId).not.toBe(b.actionId);

    broadcast(b.call);
    expect((await handleStaffAction(h.deps, h.as(t.officerB.token), second.id, { step: "confirm", actionId: b.actionId })).status).toBe(200);
    const aRow = (await h.db.query<{ state: string; student_message: string }>(
      "select state, student_message from request_staff_actions where id = $1", [a.actionId])).rows[0];
    expect(aRow).toMatchObject({ state: "PREPARED", student_message: "A's message to the student." });
    const own = await ownRequest(t.student.token, first.id);
    expect(own.messages).toEqual([]);
  });

  it("never exposes private staff notes as student messages or notifications", async () => {
    const t = await team(4100);
    const { id } = await anchoredRequest(t.student);
    await startReview(t.officerA.token, id);
    const secretNote = "PRIVATE: check ledger ref 998877 before deciding";
    const p = (await prepare(t.officerA.token, id, {
      action: "REQUEST_INFORMATION", message: "Public message for the student.", note: secretNote,
    })).body as Prepared;
    broadcast(p.call);
    expect((await handleStaffAction(h.deps, h.as(t.officerA.token), id, { step: "confirm", actionId: p.actionId })).status).toBe(200);

    const own = JSON.stringify((await handleGetOwnRequest(h.deps, h.as(t.student.token), id)).body);
    expect(own).toContain("Public message for the student.");
    expect(own).not.toContain(secretNote);
    const evt = await h.db.query<{ message_id: string | null; staff_action_id: string | null }>(
      "select message_id, staff_action_id from notification_events where request_id = $1 and kind = 'INFORMATION_REQUESTED'", [id]);
    expect(evt.rows).toHaveLength(1);
    expect(evt.rows[0].message_id).not.toBeNull();
    expect(evt.rows[0].staff_action_id).toBe(p.actionId);
    const msg = await h.db.query<{ body: string }>("select body from request_messages where id = $1", [evt.rows[0].message_id]);
    expect(msg.rows[0].body).toBe("Public message for the student.");
  });
});
