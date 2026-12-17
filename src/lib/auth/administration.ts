import { z } from "zod";
import { RealmUnavailableError, type ChainAccount } from "@/lib/gno/realm-reader";
import { computeCommitment, generateCommitmentSalt } from "@/lib/security/commitment";
import { toHex } from "@/lib/security/encoding";
import { isGnoAddress } from "@/lib/wallet/address";
import type { StaffGrantRole } from "./authorize";
import {
  audit,
  authenticate,
  checkMutation,
  denied,
  fail,
  type AuthDeps,
  type HandlerResult,
  type RequestContext,
} from "./handler-kit";
import type { Principal } from "./principal";
import { readChainAccount } from "./principal-resolver";
import { correlateEntryTx, reportedTxOutcome, TX_MISMATCH_CODE } from "./tx-correlation";

/**
 * Institutional administration (Prompt 05): the reviewer console and the
 * administration management pages.
 *
 * Every privileged write is a realm transaction the administrator signs in
 * Adena:
 *   prepare  → validates scope from fresh realm state, stores one prepared
 *              action (idempotent on retry), returns the exact realm call
 *   confirm  → re-reads the realm and the audit trail; records the off-chain
 *              change only after the realm shows the action by this actor
 *
 * The realm stays the authority for every role and configuration rule
 * (identity.gno, authz.gno, institution.gno).
 */

const TX_HASH = /^[A-Za-z0-9+/=_-]{16,128}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,31}$/;

async function gasPrice(deps: AuthDeps) {
  try { return deps.realm ? await deps.realm.getGasPrice() : null; }
  catch { return null; }
}

function realmCall(deps: AuthDeps, caller: string, func: string, args: string[]) {
  return deps.realm ? { pkgPath: deps.realm.realmPath, func, args, caller } : null;
}

async function adminPrincipal(deps: AuthDeps, ctx: RequestContext): Promise<{ principal: Principal } | { result: HandlerResult }> {
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth;
  if (auth.principal.chain.status === "UNAVAILABLE") return { result: fail(503, "CHAIN_UNAVAILABLE") };
  if (auth.principal.accessState !== "INSTITUTION_ADMIN") {
    await audit(deps, auth.principal, "admin:access", "administration", null, {
      allowed: false, status: 403, code: "FORBIDDEN", reason: "not_institution_admin",
    });
    return { result: fail(403, "FORBIDDEN") };
  }
  return auth;
}

async function chainAccount(deps: AuthDeps, address: string): Promise<{ account: ChainAccount | null } | { result: HandlerResult }> {
  if (!deps.realm) return { result: fail(503, "REALM_NOT_CONFIGURED") };
  try {
    return { account: (await readChainAccount(deps, address)).account };
  } catch (error) {
    if (error instanceof RealmUnavailableError) return { result: fail(503, "CHAIN_UNAVAILABLE") };
    throw error;
  }
}

// ── Reviewer console ────────────────────────────────────────────────────────
export async function handleListApplications(deps: AuthDeps, ctx: RequestContext, query: Record<string, string | undefined>): Promise<HandlerResult> {
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const kind = query.kind === "STUDENT" || query.kind === "STAFF" ? query.kind : null;
  if (p.accessState === "INSTITUTION_ADMIN") {
    const open = query.status !== "decided";
    const rows = await deps.store.listApplications({ kind, open, departmentCode: null, limit: 200 });
    return { status: 200, body: { applications: rows } };
  }
  if (p.accessState === "DEPARTMENT_ADMIN" && kind !== "STUDENT") {
    const dept = p.departmentCodes[0] ?? null;
    if (!dept) return { status: 403, body: { error: { code: "FORBIDDEN", message: "Your account doesn't have access to this action." } } };
    const open = query.status !== "decided";
    const rows = await deps.store.listApplications({ kind: "STAFF", open, departmentCode: dept, limit: 200 });
    return { status: 200, body: { applications: rows } };
  }
  return denied({ allowed: false, status: 403, code: "FORBIDDEN", reason: "not_reviewer" });
}

// ── Staff governance ────────────────────────────────────────────────────────
const staffActionBody = z.union([
  z.object({ step: z.literal("confirm"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
  z.object({ step: z.literal("abandon"), actionId: z.uuid() }),
  z.object({
    kind: z.literal("GRANT_ROLE"), step: z.literal("prepare"), address: z.string().trim(),
    role: z.enum(["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]),
    departmentCode: z.string().regex(CODE).nullable().optional(),
  }),
  z.object({
    kind: z.literal("REVOKE_ROLE"), step: z.literal("prepare"), address: z.string().trim(),
    reason: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("SUSPEND_ACCOUNT"), step: z.literal("prepare"), address: z.string().trim(),
    reason: z.string().trim().min(3).max(1000), mode: z.enum(["REALM", "OFFCHAIN"]).default("REALM"),
  }),
  z.object({ kind: z.literal("REACTIVATE_ACCOUNT"), step: z.literal("prepare"), address: z.string().trim() }),
]);

export async function handleAdminStaffAction(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const auth = await adminPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const parsed = staffActionBody.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  const input = parsed.data;
  if (input.step === "abandon") {
    await deps.store.adminResolveAction(p.address, input.actionId, "ABANDONED", null, null);
    return { status: 200, body: { abandoned: true } };
  }
  if (input.step === "confirm") return confirmGenericAction(deps, p, input);

  const address = input.address;
  if (!isGnoAddress(address)) return fail(422, "INVALID_ADDRESS", { address: "Enter a valid Gno address" });
  if (address === p.address) return fail(403, "SELF_ACTION");

  // Off-chain suspension is an immediate local lock: it needs no realm
  // registration and only ever removes access.
  if (input.kind === "SUSPEND_ACCOUNT" && input.mode === "OFFCHAIN") {
    const r = await deps.store.adminSetAccountLock(address, "SUSPENDED", p.address, input.reason.trim());
    if (!r.ok) return fail(409, r.reason);
    await audit(deps, p, "admin:suspend:offchain", "account", address, { allowed: true });
    return { status: 200, body: { suspended: true, mode: "OFFCHAIN" } };
  }

  const read = await chainAccount(deps, address);
  if ("result" in read) return read.result;
  const account = read.account;
  if (!account) return fail(409, "NOT_REGISTERED_ON_CHAIN");

  if (input.kind === "GRANT_ROLE") {
    const role: StaffGrantRole = input.role;
    const dept: string | null = role === "INSTITUTION_ADMIN" ? null : (input.departmentCode ?? null);
    if (role !== "INSTITUTION_ADMIN" && !dept) return fail(422, "INVALID_REQUEST", { departmentCode: "Choose a department" });
    if (account.category !== "STAFF") return fail(409, "WRONG_CATEGORY");
    if (account.verification === "REJECTED" || account.verification === "WITHDRAWN") return fail(409, "INVALID_STATE");
    // Mirrors identity.gno: GrantServiceOfficer needs role NONE;
    // GrantDepartmentAdmin accepts NONE or SERVICE_OFFICER;
    // GrantInstitutionAdmin accepts any staff role except admin.
    const roleAllowed =
      role === "SERVICE_OFFICER" ? account.role === "NONE"
      : role === "DEPARTMENT_ADMIN" ? account.role === "NONE" || account.role === "SERVICE_OFFICER"
      : account.role !== "INSTITUTION_ADMIN";
    if (!roleAllowed) return fail(409, "ROLE_IN_USE");
    if (dept && deps.realm) {
      let d; try { d = await deps.realm.getDepartment(dept); }
      catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
      if (!d) return fail(409, "UNKNOWN_DEPARTMENT");
      if (!d.active) return fail(409, "DEPARTMENT_INACTIVE");
    }
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "GRANT_ROLE", subject: address,
      params: { role, departmentCode: dept }, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    const func = role === "SERVICE_OFFICER" ? "GrantServiceOfficer" : role === "DEPARTMENT_ADMIN" ? "GrantDepartmentAdmin" : "GrantInstitutionAdmin";
    const args = role === "INSTITUTION_ADMIN" ? [address] : [address, dept as string];
    await audit(deps, p, "admin:grant_role:prepare", "account", address, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "GRANT_ROLE",
        call: realmCall(deps, p.address, func, args), gasPrice: await gasPrice(deps),
      },
    };
  }

  if (input.kind === "REVOKE_ROLE") {
    if (account.role === "NONE") return fail(409, "INVALID_ROLE_CHANGE");
    if (account.role === "INSTITUTION_ADMIN" && account.standing === "ACTIVE" && await lastActiveAdmin(deps)) return fail(409, "LAST_ADMIN");
    const reason = input.reason ?? "";
    let commitment: string | null = null;
    let saltHex: string | null = null;
    if (reason) {
      const salt = generateCommitmentSalt();
      commitment = await computeCommitment("role_revocation_reason", { address, reason }, salt);
      saltHex = toHex(salt);
    }
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "REVOKE_ROLE", subject: address,
      params: { reason }, commitment, saltHex,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:revoke_role:prepare", "account", address, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "REVOKE_ROLE", commitment: prepared.commitment,
        call: realmCall(deps, p.address, "RevokeRole", [address, commitment ?? ""]), gasPrice: await gasPrice(deps),
      },
    };
  }

  if (input.kind === "SUSPEND_ACCOUNT") {
    if (account.standing === "SUSPENDED") return fail(409, "INVALID_STATE");
    if (account.role === "INSTITUTION_ADMIN" && account.standing === "ACTIVE" && await lastActiveAdmin(deps)) return fail(409, "LAST_ADMIN");
    const reason = input.reason.trim();
    const salt = generateCommitmentSalt();
    const commitment = await computeCommitment("account_suspension_reason", { address, reason }, salt);
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "SUSPEND_ACCOUNT", subject: address,
      params: { reason }, commitment, saltHex: toHex(salt),
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:suspend:prepare", "account", address, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "SUSPEND_ACCOUNT", commitment: prepared.commitment,
        call: realmCall(deps, p.address, "SuspendAccount", [address, commitment]), gasPrice: await gasPrice(deps),
      },
    };
  }

  if (input.kind === "REACTIVATE_ACCOUNT") {
    if (account.standing !== "SUSPENDED") return fail(409, "INVALID_STATE");
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "REACTIVATE_ACCOUNT", subject: address, params: {}, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:reactivate:prepare", "account", address, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "REACTIVATE_ACCOUNT",
        call: realmCall(deps, p.address, "ReactivateAccount", [address]), gasPrice: await gasPrice(deps),
      },
    };
  }

  return fail(400, "INVALID_REQUEST");
}

async function lastActiveAdmin(deps: AuthDeps): Promise<boolean> {
  if (!deps.realm) return false;
  try {
    const stats = await deps.realm.getStats();
    if (!stats) return false;
    return stats.activeInstitutionAdmins <= 1;
  } catch {
    return false;
  }
}

async function confirmGenericAction(deps: AuthDeps, p: Principal, input: { actionId: string; txHash?: string }): Promise<HandlerResult> {
  const action = await deps.store.adminGetAction(p.address, input.actionId);
  if (!action) return fail(404, "NOT_FOUND");
  if (action.state === "CONFIRMED") return { status: 200, body: { confirmed: true, action: action.action, chainSeq: action.chain_seq, txHash: action.chain_tx } };
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const subject = action.subject;

  // The realm's own record of this account is the authority: confirm only
  // when the account is now in the state the action produces AND the last
  // identity audit entry is that action, by this actor, with this commitment.
  let account;
  try { account = await deps.realm.getAccount(subject); }
  catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  const expected = expectedActionFor(action);
  const stateOk = !account ? false : action.action === "GRANT_ROLE"
    ? account.role === action.params.role && account.department === (action.params.departmentCode ?? "")
    : action.action === "REVOKE_ROLE"
      ? account.role === "NONE" && account.roleRevoked === true
      : action.action === "SUSPEND_ACCOUNT"
        ? account.standing === "SUSPENDED"
        : action.action === "REACTIVATE_ACCOUNT"
          ? account.standing === "ACTIVE"
          : false;
  let entry: Awaited<ReturnType<typeof deps.realm.getAuditEntry>> = null;
  if (account && stateOk) {
    try { entry = await deps.realm.getAuditEntry(account.updatedSeq); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  }
  const entryOk = entry !== null && stateOk &&
    entry.subject === subject && entry.action === expected.action && entry.actor === p.address &&
    (action.action !== "SUSPEND_ACCOUNT" || entry.commitment === (action.commitment ?? "")) &&
    (action.action !== "REVOKE_ROLE" || entry.commitment === (action.commitment ?? ""));
  if (!entryOk || entry === null) {
    const outcome = await reportedTxOutcome(deps, input.txHash);
    if (outcome === "FAILED") return txFailed(deps);
    if (outcome === "UNAVAILABLE") return fail(503, "CHAIN_UNAVAILABLE");
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  const correlation = await correlateEntryTx(deps, entry, input.txHash);
  if (correlation.status === "MISMATCH") {
    await audit(deps, p, "admin:confirm", "account", subject, { allowed: false, status: 403, code: TX_MISMATCH_CODE, reason: correlation.reason });
    return fail(409, TX_MISMATCH_CODE);
  }

  // Apply the off-chain consequence only after the realm confirmed.
  let body: Record<string, unknown> = {};
  if (account) {
    await deps.store.recordChainMembership(subject, { ...account }, deps.realm.realmPath, deps.realm.chainId);
  }
  if (action.action === "SUSPEND_ACCOUNT") {
    const r = await deps.store.adminSetAccountLock(subject, "SUSPENDED", p.address, String(action.params.reason ?? ""));
    body = { accountSuspended: r.ok };
  }
  if (action.action === "REACTIVATE_ACCOUNT") {
    const r = await deps.store.adminSetAccountLock(subject, "ACTIVE", p.address, "Reactivated on chain");
    body = { accountReactivated: r.ok };
  }
  await deps.store.adminResolveAction(p.address, action.id, "CONFIRMED", entry.seq, correlation.hash);
  await audit(deps, p, `admin:${action.action.toLowerCase()}:confirm`, "account", subject, { allowed: true });
  return { status: 200, body: { confirmed: true, action: action.action, chainSeq: entry.seq, txHash: correlation.hash, ...body } };
}

function expectedActionFor(action: { action: string; params: Record<string, unknown> }): { action: string; commitment?: string | null } {
  switch (action.action) {
    case "GRANT_ROLE": {
      const role = action.params.role as string;
      return { action: role === "SERVICE_OFFICER" ? "GRANT_SERVICE_OFFICER" : role === "DEPARTMENT_ADMIN" ? "GRANT_DEPARTMENT_ADMIN" : "GRANT_INSTITUTION_ADMIN" };
    }
    case "REVOKE_ROLE": return { action: "REVOKE_ROLE" };
    case "SUSPEND_ACCOUNT": return { action: "SUSPEND_ACCOUNT" };
    case "REACTIVATE_ACCOUNT": return { action: "REACTIVATE_ACCOUNT" };
    default: return { action: action.action };
  }
}

async function txFailed(deps: AuthDeps): Promise<HandlerResult> {
  const { apiError } = await import("./api-errors");
  return { status: 409, body: { ...apiError("TX_FAILED"), gasPrice: await gasPrice(deps) } };
}

// ── WithdrawRegistration (applicant-side, on chain) ────────────────────────
export async function handleWithdrawRegistration(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const parsed = z.discriminatedUnion("step", [
    z.object({ step: z.literal("prepare") }),
    z.object({ step: z.literal("confirm"), txHash: z.string().regex(TX_HASH).optional() }),
  ]).safeParse(body ?? { step: "prepare" });
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const app = p.onboarding.open;
  if (!app || app.status === "APPROVED" || app.status === "REJECTED") return fail(409, "NOT_FOUND");
  if (parsed.data.step === "prepare") {
    if (!app.chainRegistered) return fail(409, "NOT_REGISTERED_ON_CHAIN");
    return { status: 200, body: { call: realmCall(deps, p.address, "WithdrawRegistration", []), gasPrice: await gasPrice(deps) } };
  }
  const read = await chainAccount(deps, p.address);
  if ("result" in read) return read.result;
  if (!read.account) {
    const outcome = await reportedTxOutcome(deps, parsed.data.txHash);
    if (outcome === "FAILED") return txFailed(deps);
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  if (read.account.verification !== "WITHDRAWN") {
    const outcome = await reportedTxOutcome(deps, parsed.data.txHash);
    if (outcome === "FAILED") return txFailed(deps);
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  // The realm's own entry for this withdrawal, by the caller, is the evidence.
  let entry: Awaited<ReturnType<typeof deps.realm.getAuditEntry>> = null;
  try { entry = await deps.realm.getAuditEntry(read.account.updatedSeq); }
  catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  if (!entry || entry.subject !== p.address || entry.action !== "WITHDRAW_REGISTRATION" || entry.actor !== p.address) {
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  const correlation = await correlateEntryTx(deps, entry, parsed.data.txHash);
  if (correlation.status === "MISMATCH") return fail(409, TX_MISMATCH_CODE);
  const r = await deps.store.markRegistrationWithdrawn(p.address);
  if (!r.ok) return fail(404, "NOT_FOUND");
  await audit(deps, p, "onboarding:withdraw:confirm", "application", app.id, { allowed: true });
  return { status: 200, body: { withdrawn: true } };
}

// ── Departments (CreateDepartment / SetDepartmentActive) ────────────────────
const departmentBody = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("create_prepare"),
    code: z.string().trim().toUpperCase(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).optional(),
  }),
  z.object({ step: z.literal("update"), code: z.string().trim().toUpperCase(), name: z.string().trim().min(2).max(120), description: z.string().trim().max(500).optional() }),
  z.object({ step: z.literal("active_prepare"), code: z.string().trim().toUpperCase(), active: z.boolean() }),
  z.object({ step: z.literal("confirm"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
]);

export async function handleAdminDepartments(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const auth = await adminPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const parsed = departmentBody.safeParse(body);
  if (!parsed.success) return fail(422, "INVALID_REQUEST");
  const input = parsed.data;
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");

  if (input.step === "update") {
    const r = await deps.store.adminUpdateDepartment({ code: input.code, name: input.name, description: input.description ?? null });
    if (!r.ok) return fail(404, "NOT_FOUND");
    await audit(deps, p, "admin:department:update", "department", input.code, { allowed: true });
    return { status: 200, body: { updated: true } };
  }

  if (input.step === "create_prepare") {
    if (!CODE.test(input.code)) return fail(422, "CODE_INVALID", { code: "Use 2–32 characters: A–Z, 0–9 and underscores" });
    let existing; try { existing = await deps.realm.getDepartment(input.code); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
    if (existing) return fail(409, "CODE_EXISTS");
    const record = { code: input.code, name: input.name, description: input.description ?? "" };
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "CREATE_DEPARTMENT", subject: input.code, params: record, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:department:create:prepare", "department", input.code, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "CREATE_DEPARTMENT",
        call: realmCall(deps, p.address, "CreateDepartment", [input.code]), gasPrice: await gasPrice(deps),
      },
    };
  }

  if (input.step === "active_prepare") {
    let existing; try { existing = await deps.realm.getDepartment(input.code); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
    if (!existing) return fail(409, "UNKNOWN_DEPARTMENT");
    if (existing.active === input.active) return fail(409, "INVALID_STATE");
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "SET_DEPARTMENT_ACTIVE", subject: input.code,
      params: { active: input.active }, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:department:active:prepare", "department", input.code, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "SET_DEPARTMENT_ACTIVE",
        call: realmCall(deps, p.address, "SetDepartmentActive", [input.code, input.active ? "true" : "false"]),
        gasPrice: await gasPrice(deps),
      },
    };
  }

  // confirm: the realm's department state and its last config audit entry decide.
  const action = await deps.store.adminGetAction(p.address, input.actionId);
  if (!action || !["CREATE_DEPARTMENT", "SET_DEPARTMENT_ACTIVE"].includes(action.action)) return fail(404, "NOT_FOUND");
  if (action.state === "CONFIRMED") return { status: 200, body: { confirmed: true, code: action.subject, chainSeq: action.chain_seq } };
  let dept; try { dept = await deps.realm.getDepartment(action.subject); }
  catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  const expectedActive = action.action === "CREATE_DEPARTMENT" ? true : Boolean(action.params.active);
  const expectedAction = action.action === "CREATE_DEPARTMENT" ? "CREATE_DEPARTMENT" : "SET_DEPARTMENT_ACTIVE";
  let entry = null;
  if (dept && dept.active === expectedActive) {
    try { entry = await deps.realm.getAuditEntry(dept.updatedSeq); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  }
  const entryOk = Boolean(entry && entry.subject === action.subject && entry.action === expectedAction && entry.actor === p.address);
  if (!entryOk || !entry) {
    const outcome = await reportedTxOutcome(deps, input.txHash);
    if (outcome === "FAILED") return txFailed(deps);
    if (outcome === "UNAVAILABLE") return fail(503, "CHAIN_UNAVAILABLE");
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  const correlation = await correlateEntryTx(deps, entry, input.txHash);
  if (correlation.status === "MISMATCH") return fail(409, TX_MISMATCH_CODE);
  if (action.action === "CREATE_DEPARTMENT") {
    const r = await deps.store.adminCreateDepartmentRecord({
      code: action.subject, name: String(action.params.name ?? action.subject),
      description: action.params.description ? String(action.params.description) : null,
    });
    if (!r.ok) return fail(409, r.reason === "INVALID_CODE" ? "CODE_INVALID" : "NOT_FOUND");
  } else {
    const r = await deps.store.adminSetDepartmentActive(action.subject, expectedActive);
    if (!r.ok) return fail(404, "NOT_FOUND");
  }
  await deps.store.adminResolveAction(p.address, action.id, "CONFIRMED", entry.seq, correlation.hash);
  await audit(deps, p, `admin:${action.action.toLowerCase()}:confirm`, "department", action.subject, { allowed: true });
  return { status: 200, body: { confirmed: true, code: action.subject, chainSeq: entry.seq, txHash: correlation.hash } };
}

// ── Services (CreateService / SetServiceActive + private metadata) ──────────
const REQUIREMENT = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,31}$/),
  label: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  kind: z.enum(["DOCUMENT", "FIELD", "ACKNOWLEDGEMENT"]),
  required: z.boolean(),
  purpose: z.enum(["TRANSCRIPT_SUPPORT", "CLEARANCE"]).nullable().optional(),
});

const serviceBody = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("create_prepare"),
    code: z.string().trim().toUpperCase(),
    categoryCode: z.string().trim().regex(CODE),
    departmentCode: z.string().trim().regex(CODE),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).optional(),
    processingDays: z.number().int().min(0).max(365).nullable().optional(),
    eligibility: z.string().trim().max(500).optional(),
    instructions: z.string().trim().max(2000).optional(),
    requirements: z.array(REQUIREMENT).max(30).default([]),
  }),
  z.object({
    step: z.literal("update"),
    code: z.string().trim().toUpperCase(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).optional(),
    categoryCode: z.string().trim().regex(CODE).nullable().optional(),
    processingDays: z.number().int().min(0).max(365).nullable().optional(),
    eligibility: z.string().trim().max(500).optional(),
    instructions: z.string().trim().max(2000).optional(),
  }),
  z.object({ step: z.literal("requirements"), code: z.string().trim().toUpperCase(), requirements: z.array(REQUIREMENT).max(30) }),
  z.object({ step: z.literal("active_prepare"), code: z.string().trim().toUpperCase(), active: z.boolean() }),
  z.object({ step: z.literal("confirm"), actionId: z.uuid(), txHash: z.string().regex(TX_HASH).optional() }),
]);

export async function handleAdminServices(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const auth = await adminPrincipal(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const parsed = serviceBody.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    return fail(422, "INVALID_REQUEST", fields);
  }
  const input = parsed.data;
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  const requirementRows = (rs: z.infer<typeof REQUIREMENT>[]) => rs.map((r) => ({
    code: r.code, label: r.label, description: r.description ?? null, kind: r.kind, required: r.required,
    purpose: r.kind === "DOCUMENT" ? (r.purpose ?? null) : null,
  }));

  if (input.step === "update") {
    const r = await deps.store.adminUpdateService({
      code: input.code, name: input.name, description: input.description ?? null,
      processingDays: input.processingDays ?? null, eligibility: input.eligibility ?? null,
      instructions: input.instructions ?? null, categoryCode: input.categoryCode ?? null,
    });
    if (!r.ok) return fail(404, "NOT_FOUND");
    await audit(deps, p, "admin:service:update", "service", input.code, { allowed: true });
    return { status: 200, body: { updated: true } };
  }
  if (input.step === "requirements") {
    const r = await deps.store.adminSetServiceRequirements(input.code, requirementRows(input.requirements));
    if (!r.ok) return fail(409, r.reason);
    await audit(deps, p, "admin:service:requirements", "service", input.code, { allowed: true });
    return { status: 200, body: { updated: true } };
  }
  if (input.step === "create_prepare") {
    if (!CODE.test(input.code)) return fail(422, "CODE_INVALID", { code: "Use 2–32 characters: A–Z, 0–9 and underscores" });
    let existing; try { existing = await deps.realm.getService(input.code); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
    if (existing) return fail(409, "SERVICE_EXISTS");
    let dept; try { dept = await deps.realm.getDepartment(input.departmentCode); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
    if (!dept) return fail(409, "UNKNOWN_DEPARTMENT");
    if (!dept.active) return fail(409, "DEPARTMENT_INACTIVE");
    const record = {
      categoryCode: input.categoryCode, departmentCode: input.departmentCode, name: input.name,
      description: input.description ?? "", processingDays: input.processingDays ?? null,
      eligibility: input.eligibility ?? "", instructions: input.instructions ?? "",
      requirements: requirementRows(input.requirements),
    };
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "CREATE_SERVICE", subject: input.code, params: record, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:service:create:prepare", "service", input.code, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "CREATE_SERVICE",
        call: realmCall(deps, p.address, "CreateService", [input.code, input.departmentCode]), gasPrice: await gasPrice(deps),
      },
    };
  }
  if (input.step === "active_prepare") {
    let existing; try { existing = await deps.realm.getService(input.code); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
    if (!existing) return fail(409, "UNKNOWN_SERVICE");
    if (existing.active === input.active) return fail(409, "INVALID_STATE");
    const prepared = await deps.store.adminPrepareAction({
      actor: p.address, action: "SET_SERVICE_ACTIVE", subject: input.code,
      params: { active: input.active }, commitment: null, saltHex: null,
    });
    if (!prepared.ok) return fail(409, prepared.reason);
    await audit(deps, p, "admin:service:active:prepare", "service", input.code, { allowed: true });
    return {
      status: 200,
      body: {
        actionId: prepared.id, reused: prepared.reused, kind: "SET_SERVICE_ACTIVE",
        call: realmCall(deps, p.address, "SetServiceActive", [input.code, input.active ? "true" : "false"]),
        gasPrice: await gasPrice(deps),
      },
    };
  }

  // confirm: the realm's service state and its last config audit entry decide.
  const action = await deps.store.adminGetAction(p.address, input.actionId);
  if (!action || !["CREATE_SERVICE", "SET_SERVICE_ACTIVE"].includes(action.action)) return fail(404, "NOT_FOUND");
  if (action.state === "CONFIRMED") return { status: 200, body: { confirmed: true, code: action.subject, chainSeq: action.chain_seq } };
  let svc; try { svc = await deps.realm.getService(action.subject); }
  catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  const expectedActive = action.action === "CREATE_SERVICE" ? true : Boolean(action.params.active);
  const expectedAction = action.action === "CREATE_SERVICE" ? "CREATE_SERVICE" : "SET_SERVICE_ACTIVE";
  let entry = null;
  if (svc && svc.active === expectedActive) {
    try { entry = await deps.realm.getAuditEntry(svc.updatedSeq); }
    catch (error) { if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE"); throw error; }
  }
  const entryOk = Boolean(entry && entry.subject === action.subject && entry.action === expectedAction && entry.actor === p.address);
  if (!entryOk || !entry || !svc) {
    const outcome = await reportedTxOutcome(deps, input.txHash);
    if (outcome === "FAILED") return txFailed(deps);
    if (outcome === "UNAVAILABLE") return fail(503, "CHAIN_UNAVAILABLE");
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  const correlation = await correlateEntryTx(deps, entry, input.txHash);
  if (correlation.status === "MISMATCH") return fail(409, TX_MISMATCH_CODE);
  if (action.action === "CREATE_SERVICE") {
    const reqs = (Array.isArray(action.params.requirements) ? action.params.requirements : []) as {
      code: string; label: string; description: string | null; kind: "DOCUMENT" | "FIELD" | "ACKNOWLEDGEMENT"; required: boolean; purpose: string | null;
    }[];
    const r = await deps.store.adminCreateServiceRecord({
      code: action.subject,
      categoryCode: String(action.params.categoryCode ?? ""),
      departmentCode: String(action.params.departmentCode ?? svc.department),
      name: String(action.params.name ?? action.subject),
      description: action.params.description ? String(action.params.description) : null,
      processingDays: typeof action.params.processingDays === "number" ? action.params.processingDays : null,
      eligibility: action.params.eligibility ? String(action.params.eligibility) : null,
      instructions: action.params.instructions ? String(action.params.instructions) : null,
    });
    if (!r.ok) return fail(409, r.reason === "INVALID_CODE" ? "CODE_INVALID" : r.reason === "DEPARTMENT_MISMATCH" ? "DEPARTMENT_MISMATCH" : "NOT_FOUND");
    if (reqs.length > 0) await deps.store.adminSetServiceRequirements(action.subject, reqs);
  } else {
    const r = await deps.store.adminSetServiceActive(action.subject, expectedActive);
    if (!r.ok) return fail(404, "NOT_FOUND");
  }
  await deps.store.adminResolveAction(p.address, action.id, "CONFIRMED", entry.seq, correlation.hash);
  await audit(deps, p, `admin:${action.action.toLowerCase()}:confirm`, "service", action.subject, { allowed: true });
  return { status: 200, body: { confirmed: true, code: action.subject, chainSeq: entry.seq, txHash: correlation.hash } };
}
