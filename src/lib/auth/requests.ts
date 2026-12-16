import { z } from "zod";
import { canonicalJson, computeCommitment, generateCommitmentSalt } from "@/lib/security/commitment";
import { randomBytes, toHex } from "@/lib/security/encoding";
import {
  REQUEST_SERVICE_CODES,
  servicePayloadSchemas,
  type RequestServiceCode,
} from "@/lib/services/catalogue";
import { RealmUnavailableError, type ChainRequest } from "@/lib/gno/realm-reader";
import type { OwnerActionKind } from "@/lib/identity/store";
import { authorize } from "./authorize";
import { readFullHistory, syncRequestFromChain } from "./request-sync";
import { correlateEntryTx, locateEntryTx, reportedTxOutcome, TX_MISMATCH_CODE } from "./tx-correlation";
import { audit, authenticate, checkMutation, denied, fail, rateLimited } from "./handler-kit";
import type { AuthDeps, HandlerResult, RequestContext } from "./handler-kit";
import type { Principal } from "./principal";

/**
 * Prompt 06 — the on-chain student request engine.
 *
 *   1. The portal POSTs the validated payload here.
 *   2. The server generates the opaque id and 32-byte salt, canonicalises
 *      the payload and computes commitment = SHA-256 of a domain-separated
 *      prefix, the salt, and the canonical JSON (src/lib/security/commitment).
 *   3. The private payload is stored off-chain; only the id + commitment
 *      leave the server. The response carries the realm call Adena must
 *      sign (SubmitRequest(id, serviceCode, commitment)).
 *   4. The student signs it in Adena, then POSTs the tx hash back. The
 *      server REREADS the realm (GetRequest + VerifyRequestCommitment) and
 *      only then marks the request anchored. A tx hash from the browser is
 *      never proof: realm state is.
 *
 * Because step 2 saved the request before the chain write, interrupted
 * submissions are safe: the server detects a pending-anchor request and
 * re-issues the SAME SubmitRequest call (same id and commitment), which is
 * naturally idempotent on the realm (requests.Has(id) rejects duplicates).
 */

export interface RealmCall {
  pkgPath: string;
  func: string;
  args: string[];
  caller: string;
}

const TX_HASH = /^[A-Za-z0-9+/=_-]{16,128}$/;
const COMMITMENT_KIND = "service_request";

/** New request id: 22 chars, starts with a letter, only A-Z/0-9/'-'. */
function newRequestId(): string {
  const chars = "ABCDEFGHIJKLMNPQRSTUVWXYZ23456789"; // Crockford-ish; starts with a letter
  const bytes = randomBytes(20);
  let out = "R-";
  for (let i = 0; i < 20; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function realmCall(deps: AuthDeps, caller: string, func: string, args: string[]): RealmCall | null {
  return deps.realm ? { pkgPath: deps.realm.realmPath, func, args, caller } : null;
}

async function gasPrice(deps: AuthDeps) {
  try { return deps.realm ? await deps.realm.getGasPrice() : null; }
  catch { return null; }
}

const submitBodySchema = z.object({
  serviceCode: z.enum(REQUEST_SERVICE_CODES),
  payload: z.unknown(),
  documentIds: z.array(z.string().uuid()).max(5).default([]),
});

// ── POST /api/requests ──────────────────────────────────────────────────────
export async function handleSubmitRequest(
  deps: AuthDeps, ctx: RequestContext, body: unknown,
): Promise<HandlerResult> {
  const check = checkMutation(deps, ctx, "json");
  if (check) return check;
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const decision = authorize(p, { type: "request:submit" });
  if (!decision.allowed) {
    await audit(deps, p, "request:submit", "service_request", null, decision);
    return denied(decision);
  }

  const parsed = submitBodySchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }
  const code = parsed.data.serviceCode as RequestServiceCode;
  const schema = servicePayloadSchemas[code];
  const payloadParsed = schema.safeParse(parsed.data.payload);
  if (!payloadParsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of payloadParsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }

  if (await rateLimited(deps, `request:submit:${p.address}`, 3600, 10)) return fail(429, "RATE_LIMITED");

  const salt = generateCommitmentSalt();
  const saltHex = toHex(salt);
  // Canonicalise once so the DB payload matches the commitment input.
  const canonical = JSON.parse(canonicalJson(payloadParsed.data as never)) as unknown;
  const commitment = await computeCommitment(COMMITMENT_KIND, payloadParsed.data as never, salt);
  const id = newRequestId();

  const result = await deps.store.submitRequest({
    owner: p.address, serviceCode: code, id, commitment, saltHex,
    payload: canonical,
    documentIds: parsed.data.documentIds,
  });
  if (!result.ok) {
    const status = result.reason === "ACCOUNT_INACTIVE" ? 403 : result.reason === "REQUEST_ALREADY_OPEN" ? 409 : 400;
    return fail(status, result.reason === "DOCUMENT_NOT_FOUND" ? "NOT_FOUND" : result.reason);
  }

  await audit(deps, p, "request:submit", "service_request", id, { allowed: true });
  return {
    status: 201,
    body: {
      id, commitment, status: "SUBMITTED", chainRegistered: false,
      chainAction: realmCall(deps, p.address, "SubmitRequest", [id, code, commitment]),
      gasPrice: await gasPrice(deps),
    },
  };
}

// ── POST /api/requests/[id]/confirm  — re-reads realm; never trusts txHash ─
const confirmBodySchema = z.object({ txHash: z.string().regex(TX_HASH).optional() });

export async function handleConfirmRequestAnchor(
  deps: AuthDeps, ctx: RequestContext, id: string, body: unknown,
): Promise<HandlerResult> {
  const check = checkMutation(deps, ctx, "json");
  if (check) return check;
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const parsed = confirmBodySchema.safeParse(body ?? {});
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");

  const existing = await deps.store.getOwnRequest(p.address, id);
  if (!existing) return fail(404, "NOT_FOUND");
  if (existing.chain_confirmed_at) {
    return { status: 200, body: { chainAnchored: true, txHash: existing.chain_tx, txStatus: existing.chain_tx ? "VERIFIED" : "UNRECONCILED" } };
  }

  let chain;
  let entry;
  try {
    chain = await deps.realm.getRequest(id);
    entry = chain ? await deps.realm.getAuditEntry(chain.createdSeq) : null;
  } catch (e) { if (e instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw e; }
  if (!chain || !entry) {
    // Not on the realm. If Adena reported a hash, the node may say it failed.
    const outcome = await reportedTxOutcome(deps, parsed.data.txHash);
    return fail(409, outcome === "FAILED" ? "TX_FAILED" : "CHAIN_STATE_MISMATCH");
  }
  if (chain.owner !== p.address) return fail(409, "CHAIN_STATE_MISMATCH");
  if (chain.commitment !== existing.commitment) return fail(409, "CHAIN_STATE_MISMATCH");
  // The realm's own SUBMIT entry: by this wallet, for this id and commitment.
  if (entry.action !== "SUBMIT" || entry.subject !== id || entry.actor !== p.address || entry.commitment !== existing.commitment) {
    return fail(409, "CHAIN_STATE_MISMATCH");
  }

  let verified = false;
  try { verified = await deps.realm.verifyRequestCommitment(id, existing.commitment); }
  catch (e) { if (e instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw e; }
  if (!verified) return fail(409, "CHAIN_STATE_MISMATCH");

  // The hash is the one the node shows wrote this entry, or null — never the browser's claim.
  const tx = await correlateEntryTx(deps, entry, parsed.data.txHash);
  if (tx.status === "MISMATCH") {
    await audit(deps, p, "request:anchor", "service_request", id, { allowed: false, status: 403, code: TX_MISMATCH_CODE, reason: tx.reason });
    return fail(409, TX_MISMATCH_CODE);
  }
  const res = await deps.store.confirmRequestAnchor({ owner: p.address, id, tx: tx.hash, updatedSeq: chain.updatedSeq });
  if (!res.ok) return fail(res.reason === "NOT_FOUND" ? 404 : 403, res.reason);
  await audit(deps, p, "request:anchor", "service_request", id, { allowed: true });
  return {
    status: 200,
    body: { chainAnchored: true, chainUpdatedSeq: chain.updatedSeq, txHash: tx.hash, txStatus: tx.hash ? "VERIFIED" : "UNRECONCILED" },
  };
}

// ── Owner transactions (resubmission, cancellation) ────────────────────────
// prepare  → validate, ONE salt, ONE commitment, stored as a PREPARED owner
//            action; the request itself is not touched.
// confirm  → the realm must show the owner's audit entry with exactly that
//            commitment; only then cf_staff_apply_chain applies it (once).
// abandon  → the student closed Adena without signing.
const ownerStep = z.discriminatedUnion("step", [
  z.object({ step: z.literal("confirm"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
  z.object({ step: z.literal("abandon"), actionId: z.uuid() }),
]);

async function confirmOwnerAction(
  deps: AuthDeps, p: Principal, id: string, kind: OwnerActionKind, actionId: string, reported: string | undefined,
): Promise<HandlerResult> {
  const action = await deps.store.ownerGetAction(p.address, actionId);
  if (!action || action.request_id !== id || action.action !== kind) return fail(404, "NOT_FOUND");
  const done = (a: NonNullable<typeof action>, status: string | null) => ({
    status: 200,
    body: {
      confirmed: true, action: a.action, status, chainSeq: a.chain_seq,
      txHash: a.chain_tx, txStatus: a.chain_tx ? "VERIFIED" : "UNRECONCILED",
    },
  });
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const row = await deps.store.getOwnRequest(p.address, id);
  if (!row) return fail(404, "NOT_FOUND");
  if (action.state === "CONFIRMED") return done(action, row.status); // idempotent

  let history;
  try { history = await readFullHistory(deps, id); }
  catch (e) { if (e instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw e; }
  const entry = history.find((e) => e.action === kind && e.actor === p.address && e.commitment === (action.commitment ?? ""));
  if (!entry) {
    // Nothing on the realm: the confirmed request is untouched. Say whether
    // the node holds the reported transaction as failed.
    const outcome = await reportedTxOutcome(deps, reported);
    return fail(409, outcome === "FAILED" ? "TX_FAILED" : "CHAIN_STATE_MISMATCH");
  }
  const tx = await correlateEntryTx(deps, entry, reported);
  if (tx.status === "MISMATCH") {
    await audit(deps, p, `request:${kind.toLowerCase()}:confirm`, "service_request", id, { allowed: false, status: 403, code: TX_MISMATCH_CODE, reason: tx.reason });
    return fail(409, TX_MISMATCH_CODE);
  }
  const sync = await syncRequestFromChain(deps, id, row.chain_updated_seq, new Map(tx.hash ? [[entry.seq, tx.hash]] : []));
  if (!sync.ok) return fail(503, "CHAIN_UNAVAILABLE");
  const after = await deps.store.ownerGetAction(p.address, actionId);
  if (!after || after.state !== "CONFIRMED") return fail(409, "CHAIN_STATE_MISMATCH");
  await audit(deps, p, `request:${kind.toLowerCase()}:confirm`, "service_request", id, { allowed: true });
  return done(after, sync.chain?.status ?? null);
}

/** Re-reads the request on the realm (projecting it) before an owner transaction is prepared. */
async function currentChain(
  deps: AuthDeps, id: string, knownSeq: number | null,
): Promise<{ result: HandlerResult } | { chain: ChainRequest }> {
  const sync = await syncRequestFromChain(deps, id, knownSeq);
  if (!sync.ok) return { result: fail(503, "CHAIN_UNAVAILABLE") };
  if (!sync.chain) return { result: fail(409, "NOT_ANCHORED") };
  return { chain: sync.chain };
}

// ── POST /api/requests/[id]/cancel ──────────────────────────────────────────
const cancelBodySchema = z.union([
  z.object({ step: z.literal("prepare"), reason: z.string().trim().min(1).max(500).optional() }),
  ownerStep,
]);

const CANCELLABLE = ["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION"];

export async function handleCancelRequest(
  deps: AuthDeps, ctx: RequestContext, id: string, body: unknown,
): Promise<HandlerResult> {
  const check = checkMutation(deps, ctx, "json");
  if (check) return check;
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const parsed = cancelBodySchema.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  const input = parsed.data;
  if (input.step === "abandon") {
    const r = await deps.store.ownerAbandonAction(p.address, input.actionId);
    return r.ok ? { status: 200, body: { abandoned: true } } : fail(404, "NOT_FOUND");
  }
  if (input.step === "confirm") return confirmOwnerAction(deps, p, id, "CANCEL", input.actionId, input.txHash);

  const existing = await deps.store.getOwnRequest(p.address, id);
  if (!existing) return fail(404, "NOT_FOUND");
  if (!existing.chain_confirmed_at) return fail(409, "NOT_ANCHORED");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const current = await currentChain(deps, id, existing.chain_updated_seq);
  if ("result" in current) return current.result;
  // The realm's rule (CancelRequest): owner only, before a decision.
  if (current.chain.owner !== p.address) return fail(404, "NOT_FOUND");
  if (!CANCELLABLE.includes(current.chain.status)) return fail(409, "NOT_CANCELLABLE");

  // One salt, one commitment, kept with the private reason. Confirmation
  // matches the realm entry against exactly this value.
  let commitment: string | null = null;
  let saltHex: string | null = null;
  if (input.reason) {
    const salt = generateCommitmentSalt();
    commitment = await computeCommitment("request_cancel_reason", { request: id, text: input.reason }, salt);
    saltHex = toHex(salt);
  }
  const prepared = await deps.store.ownerPrepareAction({
    owner: p.address, id, action: "CANCEL", commitment, saltHex, payload: null, reason: input.reason ?? null,
  });
  if (!prepared.ok) return fail(prepared.reason === "NOT_FOUND" ? 404 : 409, prepared.reason);
  const committed = prepared.commitment ?? "";
  await audit(deps, p, "request:cancel:prepare", "service_request", id, { allowed: true });
  return {
    status: 200,
    body: {
      actionId: prepared.id,
      reused: prepared.reused,
      reasonCommitment: prepared.commitment,
      call: realmCall(deps, p.address, "CancelRequest", [id, committed]),
      gasPrice: await gasPrice(deps),
    },
  };
}

// ── POST /api/requests/[id]/resubmit (NEEDS_INFORMATION → UNDER_REVIEW) ────
const resubmitBodySchema = z.union([
  z.object({
    step: z.literal("prepare"),
    // Accepted for compatibility; the request's own service decides the schema.
    serviceCode: z.enum(REQUEST_SERVICE_CODES).optional(),
    payload: z.unknown(),
  }),
  ownerStep,
]);

export async function handleResubmitRequest(
  deps: AuthDeps, ctx: RequestContext, id: string, body: unknown,
): Promise<HandlerResult> {
  const check = checkMutation(deps, ctx, "json");
  if (check) return check;
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const parsed = resubmitBodySchema.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  const input = parsed.data;
  if (input.step === "abandon") {
    const r = await deps.store.ownerAbandonAction(p.address, input.actionId);
    return r.ok ? { status: 200, body: { abandoned: true } } : fail(404, "NOT_FOUND");
  }
  if (input.step === "confirm") return confirmOwnerAction(deps, p, id, "RESUBMIT", input.actionId, input.txHash);

  const existing = await deps.store.getOwnRequest(p.address, id);
  if (!existing) return fail(404, "NOT_FOUND");
  if (!existing.chain_confirmed_at) return fail(409, "NOT_ANCHORED");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const code = existing.service_code as RequestServiceCode;
  const schema = servicePayloadSchemas[code];
  if (!schema) return fail(422, "INVALID_REQUEST");
  if (input.serviceCode && input.serviceCode !== code) return fail(422, "INVALID_REQUEST", { serviceCode: "Doesn't match this request" });
  const payloadParsed = schema.safeParse(input.payload);
  if (!payloadParsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of payloadParsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }

  const current = await currentChain(deps, id, existing.chain_updated_seq);
  if ("result" in current) return current.result;
  if (current.chain.owner !== p.address) return fail(404, "NOT_FOUND");
  if (current.chain.status !== "NEEDS_INFORMATION") return fail(409, "NOT_RESUBMITTABLE");

  // New revision: fresh salt and commitment, held as PENDING. The confirmed
  // status, commitment and previous revision stay exactly as they are.
  const salt = generateCommitmentSalt();
  const commitment = await computeCommitment(COMMITMENT_KIND, payloadParsed.data as never, salt);
  const canonical = JSON.parse(canonicalJson(payloadParsed.data as never)) as unknown;
  const prepared = await deps.store.ownerPrepareAction({
    owner: p.address, id, action: "RESUBMIT", commitment, saltHex: toHex(salt), payload: canonical, reason: null,
  });
  if (!prepared.ok) return fail(prepared.reason === "NOT_FOUND" ? 404 : 409, prepared.reason);
  const committed = prepared.commitment ?? commitment;
  await audit(deps, p, "request:resubmit:prepare", "service_request", id, { allowed: true });
  return {
    status: 200,
    body: {
      actionId: prepared.id,
      reused: prepared.reused,
      commitment: committed,
      call: realmCall(deps, p.address, "ResubmitRequest", [id, committed]),
      gasPrice: await gasPrice(deps),
    },
  };
}

/** Fills the anchoring hash once the node shows which transaction wrote the SUBMIT entry. */
export async function reconcileAnchorTx(deps: AuthDeps, id: string, createdSeq: number): Promise<void> {
  if (!deps.realm) return;
  const entry = await deps.realm.getAuditEntry(createdSeq).catch(() => null);
  if (!entry || entry.action !== "SUBMIT" || entry.subject !== id) return;
  const tx = await locateEntryTx(deps, entry);
  if (tx) await deps.store.setRequestAnchorTx(id, tx);
}

// ── GET /api/requests/[id]  — owner view, includes chain history ──────────
export async function handleGetOwnRequest(
  deps: AuthDeps, ctx: RequestContext, id: string,
): Promise<HandlerResult> {
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  let existing = await deps.store.getOwnRequest(auth.principal.address, id);
  if (!existing) return fail(404, "NOT_FOUND");

  let chain = null;
  let chainHistory: unknown[] = [];
  if (deps.realm && existing.chain_confirmed_at) {
    // Staff decisions land on the realm; project them before answering.
    const sync = await syncRequestFromChain(deps, id, existing.chain_updated_seq);
    if (sync.ok) {
      chain = sync.chain;
      chainHistory = sync.history;
      if (chain && chain.updatedSeq > (existing.chain_updated_seq ?? 0)) {
        existing = (await deps.store.getOwnRequest(auth.principal.address, id)) ?? existing;
      }
      if (chain && !existing.chain_tx) await reconcileAnchorTx(deps, id, chain.createdSeq);
    }
  }
  await audit(deps, auth.principal, "request:read", "service_request", id, { allowed: true });
  return { status: 200, body: { request: existing, chain, chainHistory } };
}

// ── GET /api/requests  — owner list ────────────────────────────────────────
export async function handleListOwnRequests(
  deps: AuthDeps, ctx: RequestContext,
): Promise<HandlerResult> {
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const list = await deps.store.listOwnRequests(auth.principal.address, 200);
  return { status: 200, body: { requests: list } };
}

// ── GET /api/verify/[reference]  — public, no PII ──────────────────────────
export async function handlePublicVerify(
  deps: AuthDeps, _ctx: RequestContext, reference: string,
): Promise<HandlerResult> {
  if (!/^[A-Z0-9](?:[A-Z0-9]|-(?=[A-Z0-9])){7,63}$/.test(reference)) return fail(404, "NOT_FOUND");
  const summary = await deps.store.publicRequestSummary(reference);
  if (!summary) return fail(404, "NOT_FOUND");

  let onChain: null | {
    present: boolean;
    status?: string;
    commitmentMatches?: boolean;
    revision?: number;
    createdSeq?: number;
    updatedSeq?: number;
  } = null;
  if (deps.realm) {
    try {
      const r = await deps.realm.getRequest(reference);
      if (!r) onChain = { present: false };
      else {
        const matches = await deps.realm.verifyRequestCommitment(reference, summary.commitment);
        onChain = {
          present: true, status: r.status, commitmentMatches: matches,
          revision: r.revision, createdSeq: r.createdSeq, updatedSeq: r.updatedSeq,
        };
      }
    } catch (e) {
      if (!(e instanceof RealmUnavailableError)) throw e;
      onChain = null;
    }
  }
  return { status: 200, body: { summary, onChain, chainId: deps.chainId, realmPath: deps.realm?.realmPath ?? null } };
}

// Convenience type for Principal (no cross-file re-export elsewhere).
export type { Principal };
