import { z } from "zod";
import { RealmUnavailableError, type ChainRequest } from "@/lib/gno/realm-reader";
import {
  STAFF_ACTIONS,
  type StaffActionKind,
  type StaffInboxQuery,
  type StaffRequest,
} from "@/lib/identity/store";
import { computeCommitment, generateCommitmentSalt } from "@/lib/security/commitment";
import { toHex } from "@/lib/security/encoding";
import { SERVICE_CODE_PATTERN } from "@/lib/services/catalogue";
import { REQUEST_STATUSES } from "@/lib/services/status";
import { isGnoAddress } from "@/lib/wallet/address";
import { authorize } from "./authorize";
import {
  audit,
  authenticate,
  checkMutation,
  denied,
  fail,
  rateLimited,
  type AuthDeps,
  type HandlerResult,
  type RequestContext,
} from "./handler-kit";
import type { Principal } from "./principal";
import { readFullHistory, syncRequestFromChain } from "./request-sync";
import { correlateEntryTx, reportedTxOutcome, TX_MISMATCH_CODE } from "./tx-correlation";

/**
 * Prompt 07 — staff operations.
 *
 * Every state change is a realm transaction the STAFF MEMBER signs in Adena:
 *
 *   prepare  the server re-reads the staff member's role (fresh realm read),
 *            projects the request's realm state, checks scope and the
 *            expected status exactly as requests.gno will, stores the
 *            private payload (student message, internal note, salted
 *            commitment) as a PREPARED action and returns the realm call.
 *   sign     the browser asks Adena to sign and broadcast it. Adena shows
 *            the network and the fee; CampusFlow adds none.
 *   confirm  the server re-reads GetRequest + GetRequestHistory. Only an
 *            audit entry by this actor, for this action and commitment,
 *            confirms it; the student message is released and the private
 *            projection updated at that point, never before.
 *
 * A browser-reported transaction hash is never proof and never stored as
 * reported: the server locates the transaction that wrote the confirming
 * entry on the node and refuses a hash that names any other transaction
 * (tx-correlation.ts).
 * Preparing the same action twice returns the same call (same commitment),
 * so a retry never creates a second, different transaction.
 */

export const REQUEST_ID = /^[A-Z0-9](?:[A-Z0-9]|-(?=[A-Z0-9])){7,63}$/;
const TX_HASH = /^[A-Za-z0-9+/=_-]{16,128}$/;

type Status = (typeof REQUEST_STATUSES)[number];

interface ActionSpec {
  func: string;
  /** Required realm status; null = any non-terminal status (assignment). */
  from: Status | null;
  to: Status | null;
  commitment: "none" | "required" | "optional";
  message: "none" | "required" | "optional";
}

/** requests.gno, function by function. */
export const ACTION_SPEC: Record<StaffActionKind, ActionSpec> = {
  START_REVIEW: { func: "StartReview", from: "SUBMITTED", to: "UNDER_REVIEW", commitment: "none", message: "none" },
  REQUEST_INFORMATION: {
    func: "RequestInformation", from: "UNDER_REVIEW", to: "NEEDS_INFORMATION", commitment: "required", message: "required",
  },
  APPROVE: { func: "ApproveRequest", from: "UNDER_REVIEW", to: "APPROVED", commitment: "optional", message: "optional" },
  REJECT: { func: "RejectRequest", from: "UNDER_REVIEW", to: "REJECTED", commitment: "required", message: "required" },
  MARK_READY_FOR_COLLECTION: {
    func: "MarkReadyForCollection", from: "APPROVED", to: "READY_FOR_COLLECTION", commitment: "none", message: "optional",
  },
  COMPLETE: { func: "CompleteRequest", from: "READY_FOR_COLLECTION", to: "COMPLETED", commitment: "optional", message: "optional" },
  ASSIGN: { func: "AssignRequest", from: null, to: null, commitment: "none", message: "none" },
  UNASSIGN: { func: "UnassignRequest", from: null, to: null, commitment: "none", message: "none" },
};

const STAFF_STATES = ["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const;
const isStaff = (p: Principal) => (STAFF_STATES as readonly string[]).includes(p.accessState);

/** Staff reads of private request data always re-read the role from the realm. */
async function staffPrincipal(deps: AuthDeps, ctx: RequestContext): Promise<{ principal: Principal } | { result: HandlerResult }> {
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth;
  // Fail closed, but say why: no role is granted while the realm can't be read.
  if (auth.principal.chain.status === "UNAVAILABLE") return { result: fail(503, "CHAIN_UNAVAILABLE") };
  if (!isStaff(auth.principal)) {
    await audit(deps, auth.principal, "staff:access", "staff_portal", null, { allowed: false, status: 403, code: "FORBIDDEN", reason: "not_staff" });
    return { result: fail(403, "FORBIDDEN") };
  }
  return auth;
}

async function gasPrice(deps: AuthDeps) {
  try {
    return deps.realm ? await deps.realm.getGasPrice() : null;
  } catch {
    return null; // Adena estimates the fee itself.
  }
}

// ── Allowed actions (what the workspace may offer) ──────────────────────────
export interface ActionAvailability {
  action: StaffActionKind;
  allowed: boolean;
  reason: string | null;
}

export function availableActions(p: Principal, chain: Pick<ChainRequest, "status" | "terminal" | "assignee" | "owner" | "department"> | null): ActionAvailability[] {
  return STAFF_ACTIONS.map((action) => {
    if (!chain) return { action, allowed: false, reason: "NOT_ANCHORED" };
    const decision = authorize(p, {
      type: "request:act", action, departmentCode: chain.department, owner: chain.owner, assignee: chain.assignee || null,
    });
    if (!decision.allowed) return { action, allowed: false, reason: decision.code };
    if (chain.terminal) return { action, allowed: false, reason: "TERMINAL_STATE" };
    const spec = ACTION_SPEC[action];
    if (spec.from && chain.status !== spec.from) return { action, allowed: false, reason: "INVALID_TRANSITION" };
    if (action === "UNASSIGN" && !chain.assignee) return { action, allowed: false, reason: "INVALID_TRANSITION" };
    return { action, allowed: true, reason: null };
  });
}

// ── GET /api/staff/requests ─────────────────────────────────────────────────
const inboxQuerySchema = z.object({
  q: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{0,64}$/).optional(),
  service: z.string().trim().regex(SERVICE_CODE_PATTERN).optional(),
  status: z.enum(REQUEST_STATUSES).optional(),
  department: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/).optional(),
  assignment: z.enum(["ANY", "ME", "UNASSIGNED"]).optional(),
  sort: z.enum(["submitted_desc", "submitted_asc", "updated_desc"]).optional(),
  open: z.enum(["1", "0", "true", "false"]).transform((v) => v === "1" || v === "true").optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export function parseInboxQuery(raw: Record<string, string | string[] | undefined>): StaffInboxQuery | null {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value !== undefined && value !== "") flat[k] = value;
  }
  const parsed = inboxQuerySchema.safeParse(flat);
  return parsed.success ? parsed.data : null;
}

export async function handleStaffListRequests(
  deps: AuthDeps, ctx: RequestContext, raw: Record<string, string | undefined>,
): Promise<HandlerResult> {
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const query = parseInboxQuery(raw);
  if (!query) return fail(400, "INVALID_REQUEST");
  const result = await deps.store.staffListRequests(auth.principal.address, query);
  return { status: 200, body: result };
}

// ── Workspace ───────────────────────────────────────────────────────────────
export interface StaffWorkspace {
  request: StaffRequest;
  chain: ChainRequest | null;
  chainStatus: "OK" | "UNAVAILABLE" | "UNCONFIGURED" | "NOT_FOUND";
  actions: ActionAvailability[];
  officers: { address: string; name: string | null }[] | null;
  realmPath: string | null;
  chainId: string;
}

/**
 * Loads a request for an already-authenticated staff principal, projecting
 * the realm's latest state first. Null when it's outside the actor's scope.
 */
export async function loadStaffWorkspace(deps: AuthDeps, p: Principal, id: string): Promise<StaffWorkspace | null> {
  if (!REQUEST_ID.test(id) || !isStaff(p)) return null;
  let request = await deps.store.staffGetRequest(p.address, id);
  if (!request) return null;

  let chain: ChainRequest | null = null;
  let chainStatus: StaffWorkspace["chainStatus"] = deps.realm ? "NOT_FOUND" : "UNCONFIGURED";
  if (deps.realm && request.chain_confirmed_at) {
    const sync = await syncRequestFromChain(deps, id, request.chain_updated_seq);
    if (!sync.ok) chainStatus = "UNAVAILABLE";
    else if (sync.chain) {
      chain = sync.chain;
      chainStatus = "OK";
      if (sync.chain.updatedSeq > (request.chain_updated_seq ?? 0)) {
        request = (await deps.store.staffGetRequest(p.address, id)) ?? request;
      }
    }
  }

  const isAdminOfDept = p.accessState === "DEPARTMENT_ADMIN" && p.departmentCodes.includes(request.department_code);
  return {
    request,
    chain,
    chainStatus,
    actions: availableActions(p, chain),
    officers: isAdminOfDept ? await deps.store.listDepartmentOfficers(request.department_code) : null,
    realmPath: deps.realm?.realmPath ?? null,
    chainId: deps.chainId,
  };
}

// ── GET /api/staff/requests/[id] ────────────────────────────────────────────
export async function handleStaffGetRequest(deps: AuthDeps, ctx: RequestContext, id: string): Promise<HandlerResult> {
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const workspace = await loadStaffWorkspace(deps, p, id);
  if (!workspace) {
    await audit(deps, p, "request:staff_read", "service_request", REQUEST_ID.test(id) ? id : null, {
      allowed: false, status: 404, code: "NOT_FOUND", reason: "not_in_scope",
    });
    return fail(404, "NOT_FOUND");
  }
  const decision = authorize(p, { type: "request:read", owner: workspace.request.owner_address, departmentCode: workspace.request.department_code });
  await audit(deps, p, "request:staff_read", "service_request", id, decision);
  if (!decision.allowed) return denied(decision);
  return { status: 200, body: workspace };
}

// ── POST /api/staff/requests/[id]/actions ───────────────────────────────────
const actionBody = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("prepare"),
    action: z.enum(STAFF_ACTIONS),
    message: z.string().trim().min(1).max(2000).optional(),
    note: z.string().trim().min(1).max(4000).optional(),
    officer: z.string().optional(),
  }),
  z.object({ step: z.literal("confirm"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
  z.object({ step: z.literal("abandon"), actionId: z.uuid(), reason: z.enum(["declined", "cancelled"]).optional() }),
  z.object({ step: z.literal("awaiting"), actionId: z.uuid() }),
  z.object({ step: z.literal("broadcast"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
  z.object({ step: z.literal("failed"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
]);

const MIN_EXPLANATION = 10;

export async function handleStaffAction(deps: AuthDeps, ctx: RequestContext, id: string, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  if (!REQUEST_ID.test(id)) return fail(404, "NOT_FOUND");
  const parsed = actionBody.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }
  // The role is re-read from the realm before every staff transaction step.
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const input = parsed.data;

  if (input.step === "abandon") {
    // Only an action whose wallet never signed can be truly abandoned. An
    // action in AWAITING_SIGNATURE/BROADCAST_UNKNOWN is preserved as
    // SUPERSEDED for reconciliation instead of being destructively discarded.
    const r = await deps.store.staffAbandonAction(p.address, input.actionId, input.reason);
    if (!r.ok) return fail(404, "NOT_FOUND");
    return { status: 200, body: { abandoned: true, preserved: r.preserved ?? false } };
  }
  if (input.step === "awaiting") {
    const r = await deps.store.staffMarkPhase(p.address, input.actionId, "AWAITING_SIGNATURE");
    return r.ok ? { status: 200, body: { phase: r.phase } } : fail(404, "NOT_FOUND");
  }
  if (input.step === "broadcast") {
    const r = await deps.store.staffMarkPhase(p.address, input.actionId, "BROADCAST_UNKNOWN", input.txHash ?? null);
    return r.ok ? { status: 200, body: { phase: r.phase } } : fail(404, "NOT_FOUND");
  }
  if (input.step === "failed") {
    const r = await deps.store.staffMarkPhase(p.address, input.actionId, "FAILED", input.txHash ?? null);
    return r.ok ? { status: 200, body: { phase: r.phase } } : fail(409, "NOT_FOUND");
  }
  if (input.step === "confirm") return confirmAction(deps, p, id, input.actionId, input.txHash ?? null);

  if (await rateLimited(deps, `staff:action:${p.address}`, 3600, 120)) return fail(429, "RATE_LIMITED");
  const row = await deps.store.staffGetRequest(p.address, id);
  if (!row) return fail(404, "NOT_FOUND");
  if (!row.chain_confirmed_at) return fail(409, "NOT_ANCHORED");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");

  // 1–2. Verify the expected current realm state (and project it).
  const sync = await syncRequestFromChain(deps, id, row.chain_updated_seq);
  if (!sync.ok) return fail(503, "CHAIN_UNAVAILABLE");
  const chain = sync.chain;
  if (!chain) return fail(409, "NOT_ANCHORED");

  const action = input.action;
  const decision = authorize(p, {
    type: "request:act", action, departmentCode: chain.department, owner: chain.owner, assignee: chain.assignee || null,
  });
  await audit(deps, p, `request:${action.toLowerCase()}:prepare`, "service_request", id, decision);
  if (!decision.allowed) return denied(decision);

  const spec = ACTION_SPEC[action];
  if (chain.terminal) return fail(409, "TERMINAL_STATE");
  if (spec.from && chain.status !== spec.from) return fail(409, "INVALID_TRANSITION");

  let target: string | null = null;
  if (action === "ASSIGN") {
    const officer = input.officer ?? "";
    if (!isGnoAddress(officer)) return fail(422, "INVALID_ADDRESS", { officer: "Choose an officer" });
    if (officer === chain.assignee) return fail(409, "INVALID_TRANSITION", { officer: "Already assigned to this officer" });
    if (officer === chain.owner) return fail(422, "INVALID_ASSIGNEE");
    let account;
    try {
      account = await deps.realm.getAccount(officer);
    } catch (error) {
      if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE");
      throw error;
    }
    if (!account || account.role !== "SERVICE_OFFICER" || account.department !== chain.department || account.standing !== "ACTIVE") {
      return fail(422, "INVALID_ASSIGNEE");
    }
    target = officer;
  } else if (action === "UNASSIGN" && !chain.assignee) {
    return fail(409, "INVALID_TRANSITION");
  }

  const message = input.message ?? null;
  if (spec.message === "none" && message) return fail(422, "INVALID_REQUEST", { message: "This action doesn't send a message" });
  if (spec.message === "required" && (!message || message.length < MIN_EXPLANATION)) {
    return fail(422, "INVALID_REQUEST", { message: `Explain this to the student (at least ${MIN_EXPLANATION} characters)` });
  }

  // 3. The non-sensitive commitment that goes on chain (salted; record stays private).
  let commitment: string | null = null;
  let saltHex: string | null = null;
  let record: Record<string, string | number> | null = null;
  if (spec.commitment === "required" || (spec.commitment === "optional" && message)) {
    const salt = generateCommitmentSalt();
    record = { request: id, action, revision: chain.revision, message: message ?? "" };
    commitment = await computeCommitment(`request_${action.toLowerCase()}`, record, salt);
    saltHex = toHex(salt);
  }

  const from = chain.status;
  const to = spec.to ?? chain.status;
  const prepared = await deps.store.staffPrepareAction({
    actor: p.address, id, action, from, to, target, commitment, saltHex, record,
    studentMessage: message, privateNote: input.note ?? null,
  });
  if (!prepared.ok) {
    const status = prepared.reason === "NOT_FOUND" ? 404 : prepared.reason === "SELF_ACTION" ? 403 : 409;
    return fail(status, prepared.reason);
  }
  const committed = prepared.commitment ?? "";
  const args =
    action === "ASSIGN" ? [id, target as string]
    : spec.commitment === "none" ? [id]
    : [id, committed];

  return {
    status: 200,
    body: {
      actionId: prepared.id,
      reused: prepared.reused,
      version: prepared.version,
      commitment: prepared.commitment,
      expected: { from, to },
      call: { pkgPath: deps.realm.realmPath, func: spec.func, args, caller: p.address },
      network: { chainId: deps.chainId },
      gasPrice: await gasPrice(deps),
    },
  };
}

async function confirmAction(deps: AuthDeps, p: Principal, id: string, actionId: string, tx: string | null): Promise<HandlerResult> {
  const action = await deps.store.staffGetAction(p.address, actionId);
  if (!action || action.request_id !== id) return fail(404, "NOT_FOUND");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  // Already confirmed: return the same result again (idempotent).
  if (action.state === "CONFIRMED" && action.chain_seq !== null) return confirmedResponse(deps, p, id, action);

  // The realm is always re-read for an action that may still be on chain,
  // including a SUPERSEDED / EXPIRED / FAILED / ABANDONED one whose payment
  // may have landed late. A late confirmation is reconciled to its original
  // immutable action; its message is released only when the chain shows it.
  const row = await deps.store.staffGetRequest(p.address, id);
  if (!row) return fail(404, "NOT_FOUND");
  let history;
  try { history = await readFullHistory(deps, id); }
  catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  const entry = history.find(
    (e) =>
      e.seq > (row.chain_updated_seq ?? 0) && e.actor === p.address && e.action === action.action &&
      e.commitment === (action.commitment ?? "") &&
      (action.action !== "ASSIGN" || e.target === "" || e.target === action.target),
  );
  if (entry) {
    const correlation = await correlateEntryTx(deps, entry, tx);
    if (correlation.status === "MISMATCH") {
      await audit(deps, p, `request:${action.action.toLowerCase()}:confirm`, "service_request", id, {
        allowed: false, status: 403, code: TX_MISMATCH_CODE, reason: correlation.reason,
      });
      return fail(409, TX_MISMATCH_CODE);
    }
    const verified = new Map(correlation.hash ? [[entry.seq, correlation.hash]] : []);
    const sync = await syncRequestFromChain(deps, id, row.chain_updated_seq, verified);
    if (!sync.ok) return fail(503, "CHAIN_UNAVAILABLE");
  } else {
    const outcome = await reportedTxOutcome(deps, tx);
    if (outcome === "FAILED") {
      // The node holds the transaction as failed: nothing changed on chain.
      if (!["ABANDONED", "SUPERSEDED", "EXPIRED"].includes(action.state)) {
        await deps.store.staffMarkPhase(p.address, actionId, "FAILED", tx);
      }
      return fail(409, "TX_FAILED");
    }
    if (outcome === "UNAVAILABLE") return fail(503, "CHAIN_UNAVAILABLE");
    // Still pending or never broadcast: nothing changes here. A hash that the
    // node reports as successful but which wrote no matching entry is a
    // mismatch, never a reason to re-send or to release a message.
    if (outcome === "CONFIRMED") return fail(409, TX_MISMATCH_CODE);
    if (action.state === "ABANDONED" || action.state === "SUPERSEDED" || action.state === "EXPIRED") {
      return fail(409, "ACTION_SUPERSEDED");
    }
    return fail(409, "CHAIN_STATE_MISMATCH");
  }

  const after = await deps.store.staffGetAction(p.address, actionId);
  if (!after) return fail(404, "NOT_FOUND");
  if (after.state !== "CONFIRMED" || after.chain_seq === null) return fail(409, "CHAIN_STATE_MISMATCH");
  return confirmedResponse(deps, p, id, after);
}

async function confirmedResponse(deps: AuthDeps, p: Principal, id: string, after: NonNullable<Awaited<ReturnType<typeof deps.store.staffGetAction>>>): Promise<HandlerResult> {
  const entry = await deps.realm!.getAuditEntry(after.chain_seq as number).catch(() => null);
  await audit(deps, p, `request:${after.action.toLowerCase()}:confirm`, "service_request", id, { allowed: true });
  return {
    status: 200,
    body: {
      confirmed: true,
      action: after.action,
      status: after.to,
      chainSeq: after.chain_seq,
      auditEntry: entry,
      txHash: after.chain_tx,
      txStatus: after.chain_tx ? "VERIFIED" : "UNRECONCILED",
    },
  };
}

// ── POST /api/staff/requests/[id]/notes ─────────────────────────────────────
const noteBody = z.object({ body: z.string().trim().min(1).max(4000) });

async function workScope(
  deps: AuthDeps, p: Principal, id: string, action: string,
): Promise<{ result: HandlerResult } | { row: StaffRequest }> {
  const row = REQUEST_ID.test(id) ? await deps.store.staffGetRequest(p.address, id) : null;
  if (!row) return { result: fail(404, "NOT_FOUND") };
  const decision = authorize(p, { type: "request:work", departmentCode: row.department_code, owner: row.owner_address });
  await audit(deps, p, action, "service_request", id, decision);
  if (!decision.allowed) return { result: denied(decision) };
  return { row };
}

export async function handleStaffAddNote(deps: AuthDeps, ctx: RequestContext, id: string, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const parsed = noteBody.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST", { body: "Write a note (up to 4000 characters)" });
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const scope = await workScope(deps, auth.principal, id, "request:note");
  if ("result" in scope) return scope.result;
  const r = await deps.store.staffAddNote(auth.principal.address, id, parsed.data.body);
  return r.ok ? { status: 201, body: { id: r.id } } : fail(404, "NOT_FOUND");
}

// ── POST /api/staff/requests/[id]/documents/[documentId]/review ─────────────
const reviewBody = z.object({
  status: z.enum(["ACCEPTED", "REJECTED", "NEEDS_REPLACEMENT"]),
  note: z.string().trim().min(1).max(1000).optional(),
});

export async function handleStaffReviewDocument(
  deps: AuthDeps, ctx: RequestContext, id: string, documentId: string, body: unknown,
): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  if (!z.uuid().safeParse(documentId).success) return fail(404, "NOT_FOUND");
  const parsed = reviewBody.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  if (parsed.data.status !== "ACCEPTED" && !parsed.data.note) {
    return fail(422, "INVALID_REQUEST", { note: "Say what is wrong with the document" });
  }
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const scope = await workScope(deps, auth.principal, id, "document:review");
  if ("result" in scope) return scope.result;
  const r = await deps.store.staffReviewDocument({
    actor: auth.principal.address, id, documentId, status: parsed.data.status, note: parsed.data.note ?? null,
  });
  if (!r.ok) return fail(404, r.reason === "DOCUMENT_NOT_FOUND" ? "DOCUMENT_NOT_FOUND" : "NOT_FOUND");
  return { status: 201, body: { id: r.id } };
}

// ── POST /api/staff/requests/[id]/documents/missing ─────────────────────────
const missingEvidenceBody = z.object({
  requirementCode: z.string().trim().regex(SERVICE_CODE_PATTERN),
  note: z.string().trim().min(1).max(1000),
});

/**
 * Records that a configured requirement's evidence is missing. The note is
 * staff-only; the student learns what is missing through a student-facing
 * request-information message or the document's review status.
 */
export async function handleStaffRequestMissingEvidence(
  deps: AuthDeps, ctx: RequestContext, id: string, body: unknown,
): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const parsed = missingEvidenceBody.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const scope = await workScope(deps, auth.principal, id, "document:missing");
  if ("result" in scope) return scope.result;
  const r = await deps.store.staffRequestMissingEvidence({
    actor: auth.principal.address, id, requirementCode: parsed.data.requirementCode, note: parsed.data.note,
  });
  if (!r.ok) return fail(r.reason === "NOT_FOUND" ? 404 : 422, r.reason === "NOT_FOUND" ? "NOT_FOUND" : "INVALID_REQUEST");
  return { status: 201, body: { id: r.id } };
}

// ── GET /api/staff/requests/[id]/audit ──────────────────────────────────────
export interface AuditVerification {
  commitmentMatches: boolean;
  entries: (Awaited<ReturnType<typeof readFullHistory>>[number] & { verified: boolean })[];
  allVerified: boolean;
}

/** Verifies every realm audit entry of the request (VerifyAuditChain, one entry at a time). */
export async function verifyRequestAudit(deps: AuthDeps, id: string, commitment: string): Promise<AuditVerification> {
  const realm = deps.realm!;
  const history = (await readFullHistory(deps, id)).filter((e) => e.subject === id);
  const entries = [];
  for (const e of history) entries.push({ ...e, verified: await realm.verifyAuditChain(e.seq, 1) });
  const commitmentMatches = await realm.verifyRequestCommitment(id, commitment);
  return { commitmentMatches, entries, allVerified: entries.length > 0 && entries.every((e) => e.verified) };
}

export async function handleStaffAuditVerification(deps: AuthDeps, ctx: RequestContext, id: string): Promise<HandlerResult> {
  const auth = await staffPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const row = REQUEST_ID.test(id) ? await deps.store.staffGetRequest(auth.principal.address, id) : null;
  if (!row) return fail(404, "NOT_FOUND");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  try {
    return { status: 200, body: await verifyRequestAudit(deps, id, row.commitment) };
  } catch (error) {
    if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE");
    throw error;
  }
}
