import { z } from "zod";
import { RealmUnavailableError, type ChainAccount } from "@/lib/gno/realm-reader";
import type { Application } from "@/lib/identity/store";
import { emailDomainAllowed, verificationSubmissionSchema } from "@/lib/onboarding/schemas";
import { computeCommitment, generateCommitmentSalt } from "@/lib/security/commitment";
import { toHex } from "@/lib/security/encoding";
import { authorize, type StaffGrantRole } from "./authorize";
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
import { readChainAccount } from "./principal-resolver";
import { correlateEntryTx, reportedTxOutcome, TX_MISMATCH_CODE } from "./tx-correlation";

/**
 * Student verification and staff access applications
 * (docs/AUTH_DATA_ARCHITECTURE.md §6–7).
 *
 * Private details live only in Supabase. The chain receives a salted
 * commitment (RegisterStudent / RegisterStaff, signed by the applicant) and,
 * at decision time, a realm call signed by the administrator in Adena
 * (VerifyStudent, RejectRegistration, Grant*). The server never signs or
 * broadcasts: it describes the call, then confirms the outcome by reading the
 * realm itself. The off-chain record changes only after the realm state (and
 * the realm's own audit entry naming the actor) shows the decision. The
 * stored transaction hash is the one the server located on the node for that
 * entry; a browser-reported hash naming another transaction is refused.
 */

/** A realm call for the browser to sign with Adena (`/vm.m_call`). */
export interface RealmCall {
  pkgPath: string;
  func: string;
  args: string[];
  /** The address that must sign it (the session's wallet). */
  caller: string;
}

const TX_HASH = /^[A-Za-z0-9+/=_-]{16,128}$/;

function realmCall(deps: AuthDeps, p: Principal, func: string, args: string[]): RealmCall | null {
  return deps.realm ? { pkgPath: deps.realm.realmPath, func, args, caller: p.address } : null;
}

async function gasPrice(deps: AuthDeps) {
  try {
    return deps.realm ? await deps.realm.getGasPrice() : null;
  } catch {
    return null; // Adena estimates fees itself; a missing hint isn't fatal.
  }
}

/** Reads an account from the realm; maps an unreadable realm to 503. */
async function chainAccount(
  deps: AuthDeps,
  address: string,
): Promise<{ account: ChainAccount | null } | { result: HandlerResult }> {
  if (!deps.realm) return { result: fail(503, "REALM_NOT_CONFIGURED") };
  try {
    return { account: (await readChainAccount(deps, address)).account };
  } catch (error) {
    if (error instanceof RealmUnavailableError) return { result: fail(503, "CHAIN_UNAVAILABLE") };
    throw error;
  }
}

const registeredWith = (account: ChainAccount | null, app: Pick<Application, "kind" | "commitment">) =>
  account !== null &&
  account.category === app.kind &&
  account.verification === "PENDING_VERIFICATION" &&
  account.commitment === app.commitment;

// ── POST /api/onboarding/verification ────────────────────────────────────────
export async function handleSubmitVerification(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const decision = authorize(p, { type: "application:submit" });
  if (!decision.allowed) {
    if (p.accessState === "PENDING_VERIFICATION") return fail(409, "REQUEST_ALREADY_OPEN");
    if (p.accessState === "SUSPENDED") return fail(403, "ACCOUNT_INACTIVE");
    return fail(409, "ALREADY_AFFILIATED");
  }
  if (await rateLimited(deps, `submit:${p.address}`, 3600, 10)) return fail(429, "RATE_LIMITED");

  const parsed = verificationSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.filter((x) => x !== "details").join(".");
      if (key && !fields[key]) fields[key] = issue.message;
    }
    return fail(422, "INVALID_REQUEST", fields);
  }
  const { kind, details } = parsed.data;
  if (!emailDomainAllowed(details.institutionalEmail, deps.institutionEmailDomains)) {
    return fail(422, "EMAIL_DOMAIN_NOT_ALLOWED", { institutionalEmail: "Use your institutional email address" });
  }

  const salt = generateCommitmentSalt();
  const record = JSON.parse(JSON.stringify({ address: p.address, kind, details }));
  const commitment = await computeCommitment("verification_request", record, salt);

  const result = await deps.store.submitVerification({
    address: p.address,
    kind,
    details: record.details,
    commitment,
    commitmentSaltHex: toHex(salt),
  });
  if (!result.ok) return fail(result.reason === "ACCOUNT_INACTIVE" ? 403 : 409, result.reason);

  return {
    status: 201,
    body: {
      id: result.id,
      kind,
      status: "PENDING",
      commitment,
      chainAction: realmCall(deps, p, kind === "STUDENT" ? "RegisterStudent" : "RegisterStaff", [commitment]),
    },
  };
}

// ── GET /api/onboarding/verification ─────────────────────────────────────────
export async function handleGetOwnApplication(deps: AuthDeps, ctx: RequestContext): Promise<HandlerResult> {
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  const open = p.onboarding.open;
  if (!open) return { status: 200, body: { open: null, lastDecision: p.onboarding.lastDecision } };

  const app = await deps.store.getApplication(open.id);
  if (!app || app.address !== p.address) return fail(404, "NOT_FOUND");
  return {
    status: 200,
    body: {
      open: {
        id: app.id,
        kind: app.kind,
        status: app.status,
        createdAt: app.created_at.toISOString(),
        commitment: app.commitment,
        chainRegistered: app.chain_registered_at !== null,
        chainAction:
          app.chain_registered_at === null
            ? realmCall(deps, p, app.kind === "STUDENT" ? "RegisterStudent" : "RegisterStaff", [app.commitment])
            : null,
        documents: await deps.store.listApplicationDocuments(app.id),
      },
      lastDecision: p.onboarding.lastDecision,
    },
  };
}

// ── DELETE /api/onboarding/verification ──────────────────────────────────────
export async function handleWithdrawVerification(deps: AuthDeps, ctx: RequestContext): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx, "bodyless");
  if (bad) return bad;
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  if (!auth.principal.onboarding.open) return fail(409, "INVALID_REQUEST");
  const r = await deps.store.withdrawVerification(auth.principal.address);
  if (!r.ok) return fail(409, r.reason === "CHAIN_REGISTERED" ? "CHAIN_REGISTERED" : "INVALID_REQUEST");
  return { status: 200, body: { withdrawn: true } };
}

// ── POST /api/onboarding/verification/registration ───────────────────────────
const registrationBody = z.object({ txHash: z.string().regex(TX_HASH).optional() });

/**
 * Confirms that the applicant registered on chain with exactly the
 * commitment the server issued. Reads the realm; trusts nothing else.
 */
export async function handleConfirmRegistration(deps: AuthDeps, ctx: RequestContext, body: unknown): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  const parsed = registrationBody.safeParse(body ?? {});
  if (!parsed.success) return fail(400, "INVALID_REQUEST");
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  if (!p.onboarding.open) return fail(409, "INVALID_REQUEST");

  const app = await deps.store.getApplication(p.onboarding.open.id);
  if (!app || app.address !== p.address) return fail(404, "NOT_FOUND");

  const read = await chainAccount(deps, p.address);
  if ("result" in read) return read.result;
  if (!registeredWith(read.account, app)) {
    const outcome = await reportedTxOutcome(deps, parsed.data.txHash);
    return fail(409, outcome === "FAILED" ? "TX_FAILED" : "CHAIN_STATE_MISMATCH");
  }
  let verified: boolean;
  let entry;
  try {
    verified = await deps.realm!.verifyAccountCommitment(p.address, app.commitment);
    entry = await deps.realm!.getAuditEntry(read.account!.updatedSeq);
  } catch (error) {
    if (error instanceof RealmUnavailableError) return fail(503, "CHAIN_UNAVAILABLE");
    throw error;
  }
  if (!verified) return fail(409, "CHAIN_STATE_MISMATCH");
  // The realm's own registration entry: by this wallet, with this commitment.
  const registerAction = app.kind === "STUDENT" ? "REGISTER_STUDENT" : "REGISTER_STAFF";
  if (!entry || entry.action !== registerAction || entry.actor !== p.address || entry.subject !== p.address || entry.commitment !== app.commitment) {
    return fail(409, "CHAIN_STATE_MISMATCH");
  }
  const tx = await correlateEntryTx(deps, entry, parsed.data.txHash);
  if (tx.status === "MISMATCH") return fail(409, TX_MISMATCH_CODE);

  await deps.store.markChainRegistered(p.address, app.id, tx.hash);
  return { status: 200, body: { chainRegistered: true, txHash: tx.hash, txStatus: tx.hash ? "VERIFIED" : "UNRECONCILED" } };
}

// ── GET /api/admin/applications/{id} ─────────────────────────────────────────
const requestedDepartment = (app: Application): string | null =>
  app.kind === "STAFF" && typeof app.details.requestedDepartmentCode === "string" ? app.details.requestedDepartmentCode : null;

export async function handleGetApplication(deps: AuthDeps, ctx: RequestContext, id: string): Promise<HandlerResult> {
  if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND");
  // Reading someone else's private details: roles straight from the realm.
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const app = await deps.store.getApplication(id);
  if (!app) return fail(404, "NOT_FOUND");
  const decision = authorize(p, {
    type: "application:read",
    kind: app.kind,
    applicant: app.address,
    requestedDepartmentCode: requestedDepartment(app),
  });
  await audit(deps, p, "application:read", "application", app.id, decision);
  if (!decision.allowed) return denied(decision);

  return {
    status: 200,
    body: {
      id: app.id,
      kind: app.kind,
      address: app.address,
      status: app.status,
      details: app.details,
      chainRegistered: app.chain_registered_at !== null,
      createdAt: app.created_at.toISOString(),
      documents: await deps.store.listApplicationDocuments(app.id),
    },
  };
}

// ── POST /api/admin/applications/{id}/decision ───────────────────────────────
const grantRole = z.enum(["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]);
const deptCode = z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/);
const decisionBody = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("prepare"),
    decision: z.enum(["APPROVE", "REJECT", "REQUEST_INFO"]),
    note: z.string().trim().max(1000).optional(),
    grantRole: grantRole.optional(),
    grantDepartmentCode: deptCode.optional(),
  }),
  z.object({
    step: z.literal("confirm"),
    decision: z.enum(["APPROVE", "REJECT"]),
    // Optional: Adena may not return one. When given it must name the transaction that wrote the decision.
    txHash: z.string().regex(TX_HASH).optional(),
    grantRole: grantRole.optional(),
    grantDepartmentCode: deptCode.optional(),
  }),
]);

const GRANT_FUNC: Record<StaffGrantRole, { func: string; action: string }> = {
  SERVICE_OFFICER: { func: "GrantServiceOfficer", action: "GRANT_SERVICE_OFFICER" },
  DEPARTMENT_ADMIN: { func: "GrantDepartmentAdmin", action: "GRANT_DEPARTMENT_ADMIN" },
  INSTITUTION_ADMIN: { func: "GrantInstitutionAdmin", action: "GRANT_INSTITUTION_ADMIN" },
};

export async function handleDecideApplication(
  deps: AuthDeps,
  ctx: RequestContext,
  id: string,
  body: unknown,
): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx);
  if (bad) return bad;
  if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND");
  const parsed = decisionBody.safeParse(body);
  if (!parsed.success) return fail(400, "INVALID_REQUEST");
  const input = parsed.data;

  // Never trust a role the browser claims: re-read the reviewer from the realm.
  const auth = await authenticate(deps, ctx, { fresh: true });
  if ("result" in auth) return auth.result;
  const p = auth.principal;

  const app = await deps.store.getApplication(id);
  if (!app) return fail(404, "NOT_FOUND");
  if (app.status !== "PENDING" && app.status !== "INFO_REQUESTED") return fail(409, "ALREADY_DECIDED");

  // The applicant's chain state decides whether the decision must go on chain.
  let applicantAccount: ChainAccount | null = null;
  if (deps.realm) {
    const read = await chainAccount(deps, app.address);
    if ("result" in read) return read.result;
    applicantAccount = read.account;
  }
  const chainRegistered = registeredWith(applicantAccount, app);
  if (chainRegistered && app.chain_registered_at === null) {
    await deps.store.markChainRegistered(app.address, app.id, null);
  }
  // Registered on chain now, or earlier (the chain may already show the decision).
  const onChain = chainRegistered || app.chain_registered_at !== null;

  const role = input.grantRole ?? null;
  const grantDept = role === "INSTITUTION_ADMIN" ? null : (input.grantDepartmentCode ?? null);
  const decision = authorize(p, {
    type: "application:decide",
    kind: app.kind,
    applicant: app.address,
    decision: input.decision,
    requestedDepartmentCode: requestedDepartment(app),
    grantRole: role,
    grantDepartmentCode: grantDept,
    chainRegistered: onChain,
  });
  await audit(deps, p, `application:${input.decision.toLowerCase()}:${input.step}`, "application", app.id, decision);
  if (!decision.allowed) return denied(decision);

  // Off-chain-only decisions.
  if (input.step === "prepare" && (input.decision === "REQUEST_INFO" || (input.decision === "REJECT" && !onChain))) {
    const r = await deps.store.decideApplication({
      id: app.id,
      decision: input.decision === "REQUEST_INFO" ? "INFO_REQUESTED" : "REJECTED",
      reviewer: p.address,
      note: input.note ?? null,
      decisionCommitment: null,
      decisionSaltHex: null,
      tx: null,
      chainSeq: null,
      grantedRole: null,
      grantedDepartmentCode: null,
    });
    if (!r.ok) return fail(409, r.reason === "SELF_ACTION" ? "SELF_ACTION" : "ALREADY_DECIDED");
    return { status: 200, body: { status: input.decision === "REQUEST_INFO" ? "INFO_REQUESTED" : "REJECTED", onChain: false } };
  }

  // Everything else is decided on chain.
  if (!deps.realm) return fail(503, "REALM_NOT_CONFIGURED");
  if (!chainRegistered && input.step === "prepare") return fail(409, "NOT_REGISTERED_ON_CHAIN");

  if (input.step === "prepare") {
    let call: RealmCall | null;
    if (input.decision === "APPROVE") {
      call =
        app.kind === "STUDENT"
          ? realmCall(deps, p, "VerifyStudent", [app.address])
          : realmCall(deps, p, GRANT_FUNC[role as StaffGrantRole].func, grantDept ? [app.address, grantDept] : [app.address]);
    } else {
      const salt = generateCommitmentSalt();
      const reasonCommitment = await computeCommitment(
        "rejection_reason",
        { application: app.id, note: input.note ?? "" },
        salt,
      );
      const r = await deps.store.prepareDecision(app.id, reasonCommitment, toHex(salt), input.note ?? null);
      if (!r.ok) return fail(409, "ALREADY_DECIDED");
      call = realmCall(deps, p, "RejectRegistration", [app.address, reasonCommitment]);
    }
    return { status: 200, body: { step: "sign", call, gasPrice: await gasPrice(deps) } };
  }

  // confirm: the realm must show the decision, recorded by the realm's own audit trail.
  const account = applicantAccount;
  if (!account) return fail(409, "CHAIN_STATE_MISMATCH");
  const entry = await deps.realm.getAuditEntry(account.updatedSeq).catch(() => null);
  if (!entry || entry.subject !== app.address) {
    // The realm shows no decision: the application stays pending.
    const outcome = await reportedTxOutcome(deps, input.txHash);
    return fail(409, outcome === "FAILED" ? "TX_FAILED" : "CHAIN_STATE_MISMATCH");
  }

  let expected: boolean;
  if (input.decision === "REJECT") {
    expected =
      account.verification === "REJECTED" &&
      entry.action === "REJECT_REGISTRATION" &&
      app.decision_commitment !== null &&
      entry.commitment === app.decision_commitment;
  } else if (app.kind === "STUDENT") {
    expected = account.accessState === "VERIFIED_STUDENT" && entry.action === "VERIFY_STUDENT";
  } else {
    expected =
      role !== null &&
      account.standing === "ACTIVE" &&
      account.role === role &&
      account.department === (grantDept ?? "") &&
      entry.action === GRANT_FUNC[role].action;
  }
  if (!expected) {
    const outcome = await reportedTxOutcome(deps, input.txHash);
    return fail(409, outcome === "FAILED" ? "TX_FAILED" : "CHAIN_STATE_MISMATCH");
  }
  const tx = await correlateEntryTx(deps, entry, input.txHash);
  if (tx.status === "MISMATCH") {
    await audit(deps, p, `application:${input.decision.toLowerCase()}:confirm`, "application", app.id, {
      allowed: false, status: 403, code: TX_MISMATCH_CODE, reason: tx.reason,
    });
    return fail(409, TX_MISMATCH_CODE);
  }

  const r = await deps.store.decideApplication({
    id: app.id,
    decision: input.decision === "APPROVE" ? "APPROVED" : "REJECTED",
    // The reviewer of record is whoever the realm says acted.
    reviewer: entry.actor,
    note: null,
    decisionCommitment: null,
    decisionSaltHex: null,
    tx: tx.hash,
    chainSeq: entry.seq,
    grantedRole: app.kind === "STAFF" && input.decision === "APPROVE" ? role : null,
    grantedDepartmentCode: app.kind === "STAFF" && input.decision === "APPROVE" ? grantDept : null,
  });
  if (!r.ok) return fail(409, r.reason === "SELF_ACTION" ? "SELF_ACTION" : "ALREADY_DECIDED");
  return {
    status: 200,
    body: {
      status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", onChain: true, chainSeq: entry.seq, actor: entry.actor,
      txHash: tx.hash, txStatus: tx.hash ? "VERIFIED" : "UNRECONCILED",
    },
  };
}
