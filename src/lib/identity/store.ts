import { z } from "zod";
import type { AccountStatus } from "@/lib/auth/access";

/**
 * Typed access to the identity functions defined in
 * supabase/migrations/*.sql (cf_* functions).
 *
 * Every call goes through one `RpcClient` seam: Supabase's `rpc()` in the app,
 * an in-process Postgres (PGlite) in integration tests. Results are
 * validated with Zod so that schema drift fails loudly instead of silently.
 */
export type RpcClient = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export class IdentityStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityStoreError";
  }
}

const okFalse = <R extends string>(reasons: readonly [R, ...R[]]) =>
  z.object({ ok: z.literal(false), reason: z.enum(reasons) });

const roleSchema = z.enum(["STUDENT", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]);
const accountStatusSchema = z.enum(["ACTIVE", "SUSPENDED", "REVOKED"]) satisfies z.ZodType<AccountStatus>;
const kindSchema = z.enum(["STUDENT", "STAFF"]);
const requestStatusSchema = z.enum(["PENDING", "INFO_REQUESTED", "APPROVED", "REJECTED", "WITHDRAWN"]);

export const DOCUMENT_REVIEW_STATUSES = ["ACCEPTED", "REJECTED", "NEEDS_REPLACEMENT", "MISSING"] as const;
export type DocumentReviewStatus = (typeof DOCUMENT_REVIEW_STATUSES)[number];
export const missingRequirementSchema = z.object({ code: z.string(), label: z.string() });

export const storedChallengeSchema = z.object({
  nonce: z.string(),
  address: z.string(),
  chain_id: z.string(),
  domain: z.string(),
  message: z.string(),
  issued_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  consumed_at: z.coerce.date().nullable(),
});

export const membershipSchema = z.object({
  chain_access_state: z.string(),
  category: z.enum(["NONE", "STUDENT", "STAFF"]),
  verification: z.string(),
  role: z.enum(["NONE", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]),
  department_code: z.string().nullable(),
  /** Local departments row for department_code, if one exists. */
  department_id: z.string().nullable(),
  standing: z.enum(["ACTIVE", "SUSPENDED"]),
  commitment: z.string().nullable(),
  realm_path: z.string(),
  chain_id: z.string(),
  observed_at: z.coerce.date(),
});
export type Membership = z.infer<typeof membershipSchema>;

export const resolvedSessionSchema = z.object({
  session_id: z.string(),
  address: z.string(),
  chain_id: z.string(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  absolute_expires_at: z.coerce.date(),
  account_status: accountStatusSchema,
  /** Last chain read for this wallet (may be stale or absent). */
  membership: membershipSchema.nullable(),
  open_request: z
    .object({
      id: z.string(),
      kind: kindSchema,
      status: requestStatusSchema,
      created_at: z.coerce.date(),
      chain_registered_at: z.coerce.date().nullable(),
      commitment: z.string(),
      /** The reviewer's note (e.g. what information is needed) when status is INFO_REQUESTED. */
      reviewer_note: z.string().nullable().default(null),
    })
    .nullable(),
  last_decision: z
    .object({
      id: z.string(),
      kind: kindSchema,
      status: requestStatusSchema,
      decided_at: z.coerce.date().nullable(),
      reviewer_note: z.string().nullable(),
    })
    .nullable(),
});
export type ResolvedSession = z.infer<typeof resolvedSessionSchema>;

const overviewSchema = z.object({
  accounts: z.coerce.number(),
  verified_students: z.coerce.number(),
  staff: z.coerce.number(),
  pending_student_requests: z.coerce.number(),
  pending_staff_requests: z.coerce.number(),
  suspended_accounts: z.coerce.number(),
  departments: z.coerce.number(),
});
export type InstitutionOverview = z.infer<typeof overviewSchema>;

const pendingSchema = z.array(
  z.object({
    id: z.string(),
    address: z.string(),
    kind: kindSchema,
    status: requestStatusSchema,
    created_at: z.coerce.date(),
    chain_registered: z.boolean(),
  }),
);
export type PendingVerification = z.infer<typeof pendingSchema>[number];

const staffSchema = z.array(
  z.object({
    address: z.string(),
    role: roleSchema,
    department_code: z.string().nullable(),
    granted_at: z.coerce.date(),
    source: z.string(),
  }),
);
export type StaffMember = z.infer<typeof staffSchema>[number];

const departmentSchema = z.array(
  z.object({ id: z.string(), code: z.string(), name: z.string(), active: z.boolean() }),
);
export type Department = z.infer<typeof departmentSchema>[number];

async function call<T extends z.ZodType>(rpc: RpcClient, fn: string, args: Record<string, unknown>, schema: T) {
  const raw = await rpc(fn, args);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new IdentityStoreError(`Unexpected result from ${fn}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  }
  return parsed.data as z.infer<T>;
}

export function createIdentityStore(rpc: RpcClient) {
  const ok = z.object({ ok: z.literal(true) });
  return {
    issueChallenge(input: {
      nonce: string;
      address: string;
      chainId: string;
      domain: string;
      message: string;
      issuedAt: Date;
      expiresAt: Date;
      ipHash: string | null;
    }) {
      return call(
        rpc,
        "cf_issue_challenge",
        {
          p_nonce: input.nonce,
          p_address: input.address,
          p_chain_id: input.chainId,
          p_domain: input.domain,
          p_message: input.message,
          p_issued_at: input.issuedAt.toISOString(),
          p_expires_at: input.expiresAt.toISOString(),
          p_ip_hash: input.ipHash,
        },
        z.union([z.object({ ok: z.literal(true) }), okFalse(["RATE_LIMITED"])]),
      );
    },

    async getChallenge(nonce: string) {
      const raw = await rpc("cf_get_challenge", { p_nonce: nonce });
      if (raw === null || raw === undefined) return null;
      const parsed = storedChallengeSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError("Unexpected challenge shape");
      return parsed.data;
    },

    completeSignIn(input: {
      nonce: string;
      address: string;
      chainId: string;
      tokenHash: string;
      idleSeconds: number;
      absoluteSeconds: number;
      userAgentHash: string | null;
    }) {
      return call(
        rpc,
        "cf_complete_sign_in",
        {
          p_nonce: input.nonce,
          p_address: input.address,
          p_chain_id: input.chainId,
          p_token_hash: input.tokenHash,
          p_idle_seconds: input.idleSeconds,
          p_absolute_seconds: input.absoluteSeconds,
          p_user_agent_hash: input.userAgentHash,
        },
        z.union([
          z.object({ ok: z.literal(true), session_id: z.string(), new_account: z.boolean() }),
          okFalse(["CHALLENGE_CONSUMED"]),
        ]),
      );
    },

    async resolveSession(tokenHash: string, idleSeconds: number): Promise<ResolvedSession | null> {
      const raw = await rpc("cf_resolve_session", { p_token_hash: tokenHash, p_idle_seconds: idleSeconds });
      if (raw === null || raw === undefined) return null;
      const parsed = resolvedSessionSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError("Unexpected session shape");
      return parsed.data;
    },

    revokeSession(tokenHash: string, reason: string) {
      return call(rpc, "cf_revoke_session", { p_token_hash: tokenHash, p_reason: reason }, z.object({ ok: z.literal(true), revoked: z.boolean() }));
    },

    revokeAllSessions(address: string, reason: string) {
      return call(rpc, "cf_revoke_all_sessions", { p_address: address, p_reason: reason }, z.object({ ok: z.literal(true), revoked: z.coerce.number() }));
    },

    submitVerification(input: {
      address: string;
      kind: "STUDENT" | "STAFF";
      details: Record<string, unknown>;
      commitment: string;
      commitmentSaltHex: string;
    }) {
      return call(
        rpc,
        "cf_submit_verification",
        {
          p_address: input.address,
          p_kind: input.kind,
          p_details: input.details,
          p_commitment: input.commitment,
          p_commitment_salt_hex: input.commitmentSaltHex,
        },
        z.union([
          z.object({ ok: z.literal(true), id: z.string() }),
          okFalse(["ACCOUNT_INACTIVE", "ALREADY_AFFILIATED", "REQUEST_ALREADY_OPEN"]),
        ]),
      );
    },

    withdrawVerification(address: string) {
      return call(
        rpc,
        "cf_withdraw_verification",
        { p_address: address },
        z.union([z.object({ ok: z.literal(true) }), okFalse(["NOT_FOUND", "CHAIN_REGISTERED"])]),
      );
    },

    async displayName(address: string): Promise<string | null> {
      const raw = await rpc("cf_display_name", { p_address: address });
      return typeof raw === "string" && raw.length > 0 ? raw : null;
    },

    institutionOverview() {
      return call(rpc, "cf_institution_overview", {}, overviewSchema);
    },

    listPendingVerifications(kind: "STUDENT" | "STAFF" | null, limit = 20) {
      return call(rpc, "cf_list_pending_verifications", { p_kind: kind, p_limit: limit }, pendingSchema);
    },

    listStaff(limit = 100) {
      return call(rpc, "cf_list_staff", { p_limit: limit }, staffSchema);
    },

    listDepartments() {
      return call(rpc, "cf_list_departments", {}, departmentSchema);
    },

    // ── Sessions and security events ────────────────────────────────────────
    rotateSession(oldHash: string, newHash: string, idleSeconds: number) {
      return call(
        rpc,
        "cf_rotate_session",
        { p_old_hash: oldHash, p_new_hash: newHash, p_idle_seconds: idleSeconds },
        z.union([z.object({ ok: z.literal(true), session_id: z.string() }), okFalse(["UNAUTHENTICATED"])]),
      );
    },

    revokeSessionById(sessionId: string, reason: string) {
      return call(
        rpc,
        "cf_revoke_session_by_id",
        { p_session_id: sessionId, p_reason: reason },
        z.object({ ok: z.literal(true), revoked: z.boolean() }),
      );
    },

    recordAuthEvent(input: {
      type: AuthEventType;
      address: string | null;
      sessionId?: string | null;
      reason?: string | null;
      ipHash?: string | null;
      userAgentHash?: string | null;
    }) {
      return call(
        rpc,
        "cf_record_auth_event",
        {
          p_type: input.type,
          p_address: input.address,
          p_session_id: input.sessionId ?? null,
          p_reason: input.reason ?? null,
          p_ip_hash: input.ipHash ?? null,
          p_user_agent_hash: input.userAgentHash ?? null,
        },
        ok,
      );
    },

    recordAccess(input: {
      actor: string | null;
      action: string;
      resourceType: string;
      resourceId: string | null;
      outcome: "ALLOWED" | "DENIED";
      reason?: string | null;
    }) {
      return call(
        rpc,
        "cf_record_access",
        {
          p_actor: input.actor,
          p_action: input.action,
          p_resource_type: input.resourceType,
          p_resource_id: input.resourceId,
          p_outcome: input.outcome,
          p_reason: input.reason ?? null,
        },
        ok,
      );
    },

    hitRateLimit(bucket: string, windowSeconds: number, max: number) {
      return call(
        rpc,
        "cf_hit_rate_limit",
        { p_bucket: bucket, p_window_seconds: windowSeconds, p_max: max },
        z.object({ ok: z.boolean(), remaining: z.coerce.number() }),
      );
    },

    // ── Chain membership mirror ─────────────────────────────────────────────
    /** Records a chain read. `snapshot` is the realm's GetAccount JSON or null. */
    recordChainMembership(address: string, snapshot: Record<string, unknown> | null, realmPath: string, chainId: string) {
      return call(
        rpc,
        "cf_record_chain_membership",
        { p_address: address, p_snapshot: snapshot, p_realm_path: realmPath, p_chain_id: chainId },
        membershipSchema,
      );
    },

    // ── Applications ────────────────────────────────────────────────────────
    markChainRegistered(address: string, applicationId: string, tx: string | null) {
      return call(
        rpc,
        "cf_mark_chain_registered",
        { p_address: address, p_application_id: applicationId, p_tx: tx },
        z.union([ok, okFalse(["NOT_FOUND"])]),
      );
    },

    async getApplication(id: string): Promise<Application | null> {
      const raw = await rpc("cf_get_application", { p_id: id });
      if (raw === null || raw === undefined) return null;
      const parsed = applicationSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError("Unexpected application shape");
      return parsed.data;
    },

    prepareDecision(id: string, commitment: string, saltHex: string, note: string | null) {
      return call(
        rpc,
        "cf_prepare_decision",
        { p_id: id, p_commitment: commitment, p_salt_hex: saltHex, p_note: note },
        z.union([ok, okFalse(["NOT_FOUND"])]),
      );
    },

    decideApplication(input: {
      id: string;
      decision: "APPROVED" | "REJECTED" | "INFO_REQUESTED";
      reviewer: string;
      note: string | null;
      decisionCommitment: string | null;
      decisionSaltHex: string | null;
      tx: string | null;
      chainSeq: number | null;
      grantedRole: string | null;
      grantedDepartmentCode: string | null;
    }) {
      return call(
        rpc,
        "cf_decide_application",
        {
          p_id: input.id,
          p_decision: input.decision,
          p_reviewer: input.reviewer,
          p_note: input.note,
          p_decision_commitment: input.decisionCommitment,
          p_decision_salt_hex: input.decisionSaltHex,
          p_tx: input.tx,
          p_chain_seq: input.chainSeq,
          p_granted_role: input.grantedRole,
          p_granted_department_code: input.grantedDepartmentCode,
        },
        z.union([ok, okFalse(["NOT_FOUND", "INVALID_REQUEST", "ALREADY_DECIDED", "SELF_ACTION"])]),
      );
    },

    async getOwnProfile(address: string) {
      const raw = await rpc("cf_get_own_profile", { p_address: address });
      return raw === null || raw === undefined ? null : (raw as Record<string, unknown>);
    },

    // ── Documents ───────────────────────────────────────────────────────────
    registerDocument(input: {
      id: string;
      owner: string;
      purpose: DocumentPurpose;
      objectPath: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      sha256: string;
      applicationId: string | null;
      uploadedBy: string;
      serviceCode: string | null;
      requirementCode: string | null;
    }) {
      return call(
        rpc,
        "cf_register_document",
        {
          p_id: input.id,
          p_owner: input.owner,
          p_purpose: input.purpose,
          p_object_path: input.objectPath,
          p_original_name: input.originalName,
          p_mime_type: input.mimeType,
          p_size_bytes: input.sizeBytes,
          p_sha256: input.sha256,
          p_application_id: input.applicationId,
          p_uploaded_by: input.uploadedBy,
          p_service_code: input.serviceCode,
          p_requirement_code: input.requirementCode,
        },
        z.union([
          z.object({ ok: z.literal(true), id: z.string(), bucket: z.string() }),
          okFalse(["NOT_FOUND", "INVALID_REQUEST", "DUPLICATE"]),
        ]),
      );
    },

    removeDocument(owner: string, id: string) {
      return call(
        rpc,
        "cf_remove_document",
        { p_owner: owner, p_id: id },
        z.union([
          z.object({ ok: z.literal(true) }),
          okFalse(["NOT_FOUND", "DOCUMENT_COMMITTED"]),
        ]),
      );
    },

    async getDocument(id: string): Promise<StoredDocument | null> {
      const raw = await rpc("cf_get_document", { p_id: id });
      if (raw === null || raw === undefined) return null;
      const parsed = storedDocumentSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError("Unexpected document shape");
      return parsed.data;
    },

    listApplicationDocuments(applicationId: string) {
      return call(
        rpc,
        "cf_list_application_documents",
        { p_application_id: applicationId },
        z.array(
          z.object({
            id: z.string(),
            original_name: z.string(),
            mime_type: z.string(),
            size_bytes: z.coerce.number(),
            created_at: z.coerce.date(),
          }),
        ),
      );
    },

    // ── Requests (actor-scoped in SQL) ──────────────────────────────────────
    async getRequestForActor(actor: string, requestId: string) {
      const raw = await rpc("cf_get_request_for_actor", { p_actor: actor, p_request_id: requestId });
      if (raw === null || raw === undefined) return null;
      const parsed = scopedRequestSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError("Unexpected request shape");
      return parsed.data;
    },

    listRequestsForActor(actor: string, limit = 50) {
      return call(
        rpc,
        "cf_list_requests_for_actor",
        { p_actor: actor, p_limit: limit },
        z.array(
          z.object({
            id: z.string(),
            owner_address: z.string(),
            service_code: z.string(),
            department_code: z.string(),
            status: z.string(),
            created_at: z.coerce.date(),
          }),
        ),
      );
    },

    listServices() {
      return call(rpc, "cf_list_services", {}, z.array(z.record(z.string(), z.unknown())));
    },

    // ── Prompt 06 request engine ────────────────────────────────────────────
    submitRequest(input: {
      owner: string; serviceCode: string; id: string;
      commitment: string; saltHex: string; payload: unknown; documentIds: string[];
    }) {
      return call(
        rpc, "cf_submit_request",
        {
          p_owner: input.owner,
          p_service_code: input.serviceCode,
          p_id: input.id,
          p_commitment: input.commitment,
          p_salt_hex: input.saltHex,
          p_payload: input.payload,
          p_documents: input.documentIds,
        },
        z.union([
          z.object({ ok: z.literal(true), id: z.string() }),
          z.object({
            ok: z.literal(false),
            reason: z.enum([
              "ACCOUNT_INACTIVE", "UNKNOWN_SERVICE", "REQUEST_ALREADY_OPEN", "DOCUMENT_NOT_FOUND",
              "DUPLICATE", "DOCUMENT_IN_USE", "DOCUMENT_MISMATCH", "REQUIRED_DOCUMENTS_MISSING", "INVALID_REQUEST",
            ]),
            missing: z.array(missingRequirementSchema).default([]),
          }),
        ]),
      );
    },

    /** `tx` is a hash the server located on the node, or null; never a browser claim. */
    confirmRequestAnchor(input: { owner: string; id: string; tx: string | null; updatedSeq: number }) {
      return call(
        rpc, "cf_confirm_request_anchor",
        { p_owner: input.owner, p_id: input.id, p_tx: input.tx, p_updated_seq: input.updatedSeq },
        z.union([z.object({ ok: z.literal(true) }), okFalse(["NOT_FOUND", "FORBIDDEN"])]),
      );
    },

    setRequestAnchorTx(id: string, tx: string) {
      return call(rpc, "cf_set_request_anchor_tx", { p_id: id, p_tx: tx }, z.object({ ok: z.boolean() }));
    },

    // ── Owner transactions: pending until the realm shows them (D1, D3) ────
    ownerPrepareAction(input: {
      owner: string; id: string; action: OwnerActionKind; commitment: string | null; saltHex: string | null;
      payload: unknown; reason: string | null; documentIds?: string[];
    }) {
      return call(
        rpc, "cf_owner_prepare_action",
        {
          p_owner: input.owner, p_id: input.id, p_action: input.action, p_commitment: input.commitment,
          p_salt_hex: input.saltHex, p_payload: input.payload ?? null, p_reason: input.reason,
          p_documents: input.documentIds ?? [],
        },
        z.union([
          z.object({ ok: z.literal(true), id: z.string(), reused: z.boolean(), commitment: z.string().nullable() }),
          z.object({
            ok: z.literal(false),
            reason: z.enum([
              "NOT_FOUND", "NOT_ANCHORED", "NOT_RESUBMITTABLE", "NOT_CANCELLABLE", "DUPLICATE",
              "DOCUMENT_NOT_FOUND", "DOCUMENT_IN_USE", "DOCUMENT_MISMATCH", "REQUIRED_DOCUMENTS_MISSING", "INVALID_REQUEST",
            ]),
            missing: z.array(missingRequirementSchema).default([]),
          }),
        ]),
      );
    },

    async ownerGetAction(owner: string, actionId: string) {
      const raw = await rpc("cf_owner_get_action", { p_owner: owner, p_action_id: actionId });
      if (raw === null || raw === undefined) return null;
      return ownerActionSchema.parse(raw);
    },

    ownerAbandonAction(owner: string, actionId: string) {
      return call(rpc, "cf_owner_abandon_action", { p_owner: owner, p_action_id: actionId }, z.object({ ok: z.boolean() }));
    },

    requestMissingTx(id: string) {
      return call(
        rpc, "cf_request_missing_tx", { p_id: id },
        z.array(z.object({ seq: z.coerce.number().int(), height: z.coerce.number().int() })),
      );
    },

    reconcileChainTx(id: string, seq: number, tx: string) {
      return call(
        rpc, "cf_reconcile_chain_tx", { p_id: id, p_seq: seq, p_tx: tx },
        z.union([z.object({ ok: z.literal(true), updated: z.number() }), okFalse(["INVALID_TX"])]),
      );
    },

    async getOwnRequest(owner: string, id: string) {
      const raw = await rpc("cf_get_own_request", { p_owner: owner, p_id: id });
      if (raw === null || raw === undefined) return null;
      return ownRequestSchema.parse(raw);
    },

    listOwnRequests(owner: string, limit = 100) {
      return call(rpc, "cf_list_own_requests", { p_owner: owner, p_limit: limit }, ownRequestListSchema);
    },

    async publicRequestSummary(id: string) {
      const raw = await rpc("cf_public_request_summary", { p_id: id });
      if (raw === null || raw === undefined) return null;
      return publicRequestSchema.parse(raw);
    },

    // ── Prompt 07 staff operations (scope re-derived in SQL) ────────────────
    staffListRequests(actor: string, query: StaffInboxQuery) {
      return call(rpc, "cf_staff_list_requests", { p_actor: actor, p_query: query }, staffInboxSchema);
    },

    staffOverview(actor: string) {
      return call(rpc, "cf_staff_overview", { p_actor: actor }, staffOverviewSchema);
    },

    async staffGetRequest(actor: string, id: string) {
      const raw = await rpc("cf_staff_get_request", { p_actor: actor, p_id: id });
      if (raw === null || raw === undefined) return null;
      const parsed = staffRequestSchema.safeParse(raw);
      if (!parsed.success) throw new IdentityStoreError(`Unexpected staff request shape: ${parsed.error.issues[0]?.path.join(".")}`);
      return parsed.data;
    },

    staffPrepareAction(input: {
      actor: string; id: string; action: StaffActionKind; from: string; to: string; target: string | null;
      commitment: string | null; saltHex: string | null; record: unknown; studentMessage: string | null; privateNote: string | null;
    }) {
      return call(
        rpc, "cf_staff_prepare_action",
        {
          p_actor: input.actor, p_id: input.id, p_action: input.action, p_from: input.from, p_to: input.to,
          p_target: input.target, p_commitment: input.commitment, p_salt_hex: input.saltHex,
          p_record: input.record ?? null, p_student_message: input.studentMessage, p_private_note: input.privateNote,
        },
        z.union([
          z.object({
            ok: z.literal(true), id: z.string(), reused: z.boolean(), commitment: z.string().nullable(),
            version: z.coerce.number().int().default(1),
          }),
          okFalse(["NOT_FOUND", "SELF_ACTION", "NOT_ANCHORED", "INVALID_TRANSITION", "DUPLICATE"]),
        ]),
      );
    },

    staffAbandonAction(actor: string, actionId: string, reason?: "declined" | "cancelled") {
      return call(
        rpc, "cf_staff_abandon_action",
        { p_actor: actor, p_action_id: actionId, ...(reason ? { p_reason: reason } : {}) },
        z.object({ ok: z.boolean(), preserved: z.boolean().optional() }),
      );
    },

    staffMarkPhase(actor: string, actionId: string, phase: "AWAITING_SIGNATURE" | "BROADCAST_UNKNOWN" | "FAILED", reportedTx?: string | null) {
      return call(
        rpc, "cf_staff_mark_phase",
        { p_actor: actor, p_action_id: actionId, p_phase: phase, ...(reportedTx ? { p_reported_tx: reportedTx } : {}) },
        z.union([
          z.object({ ok: z.literal(true), phase: z.string() }),
          okFalse(["NOT_FOUND", "INVALID_PHASE", "NOT_ACTIVE", "INVALID_TRANSITION", "INVALID_TX"]),
        ]),
      );
    },

    async staffGetAction(actor: string, actionId: string) {
      const raw = await rpc("cf_staff_get_action", { p_actor: actor, p_action_id: actionId });
      if (raw === null || raw === undefined) return null;
      return staffActionSchema.parse(raw);
    },

    notificationsPending(limit = 50) {
      return call(
        rpc, "cf_notifications_pending", { p_limit: limit },
        z.array(z.object({
          id: z.coerce.number(), kind: z.string(), request_id: z.string(),
          recipient_address: z.string().nullable(), department_id: z.string().nullable(),
          chain_seq: count.nullable(), staff_action_id: z.string().nullable(), message_id: z.string().nullable(),
          message_body: z.string().nullable(),
          delivery_status: z.enum(["PENDING", "DELIVERED", "DELIVERING", "FAILED"]),
          delivery_attempts: z.coerce.number(), last_error: z.string().nullable(), created_at: z.coerce.date(),
        })),
      );
    },

    notificationsClaim(limit = 20, leaseSeconds = 60) {
      return call(
        rpc, "cf_notifications_claim", { p_limit: limit, p_lease_seconds: leaseSeconds },
        z.array(z.object({
          id: z.coerce.number(), kind: z.string(), request_id: z.string(),
          recipient_address: z.string().nullable(), department_id: z.string().nullable(),
          chain_seq: count.nullable(), staff_action_id: z.string().nullable(), message_id: z.string().nullable(),
          message_body: z.string().nullable(),
          delivery_status: z.string(), delivery_attempts: z.coerce.number(), created_at: z.coerce.date(),
        })),
      );
    },

    notificationMarkDelivered(eventId: number) {
      return call(
        rpc, "cf_notification_mark_delivered", { p_event_id: eventId },
        z.union([
          z.object({ ok: z.literal(true), already: z.boolean() }),
          okFalse(["NOT_FOUND"]),
        ]),
      );
    },

    notificationMarkFailed(eventId: number, error: string, retryAfterSeconds?: number) {
      return call(
        rpc, "cf_notification_mark_failed",
        { p_event_id: eventId, p_error: error, ...(retryAfterSeconds !== undefined ? { p_retry_after_seconds: retryAfterSeconds } : {}) },
        z.union([
          z.object({ ok: z.literal(true) }),
          okFalse(["NOT_FOUND", "ALREADY_DELIVERED"]),
        ]),
      );
    },

    staffApplyChain(input: {
      id: string; status: string; assignee: string; updatedSeq: number;
      entries: {
        seq: number; action: string; from: string; to: string; actor: string; commitment: string; height: number;
        target: string; tx: string | null;
      }[];
    }) {
      return call(
        rpc, "cf_staff_apply_chain",
        {
          p_id: input.id, p_status: input.status, p_assignee: input.assignee, p_updated_seq: input.updatedSeq,
          p_entries: input.entries,
        },
        z.union([
          z.object({
            ok: z.literal(true), applied: z.number(), matched: z.array(z.string()),
            owner_matched: z.array(z.string()).default([]),
          }),
          okFalse(["NOT_FOUND"]),
        ]),
      );
    },

    // ── Reviewer console ─────────────────────────────────────────────────────
    listApplications(input: { kind: "STUDENT" | "STAFF" | null; open: boolean; departmentCode: string | null; limit?: number }) {
      return call(
        rpc, "cf_list_applications",
        { p_kind: input.kind, p_open: input.open, p_department_code: input.departmentCode, p_limit: input.limit ?? 100 },
        z.array(applicationListItemSchema),
      );
    },

    applicationHistory(address: string) {
      return call(rpc, "cf_application_history", { p_address: address }, z.array(applicationHistoryItemSchema));
    },

    markRegistrationWithdrawn(address: string) {
      return call(
        rpc, "cf_mark_registration_withdrawn", { p_address: address },
        z.union([z.object({ ok: z.literal(true), updated: z.coerce.number() }), okFalse(["NOT_FOUND"])]),
      );
    },

    // ── Administration management (Prompt 05) ────────────────────────────────
    adminDepartments() {
      return call(rpc, "cf_admin_departments", {}, z.array(adminDepartmentSchema));
    },
    adminCreateDepartmentRecord(input: { code: string; name: string; description: string | null }) {
      return call(
        rpc, "cf_admin_create_department_record",
        { p_code: input.code, p_name: input.name, p_description: input.description },
        z.union([
          z.object({ ok: z.literal(true), id: z.string() }),
          okFalse(["INVALID_CODE", "INVALID_REQUEST", "NOT_FOUND"]),
        ]),
      );
    },
    adminUpdateDepartment(input: { code: string; name: string; description: string | null }) {
      return call(
        rpc, "cf_admin_update_department",
        { p_code: input.code, p_name: input.name, p_description: input.description },
        z.object({ ok: z.boolean() }),
      );
    },
    adminSetDepartmentActive(code: string, active: boolean) {
      return call(
        rpc, "cf_admin_set_department_active", { p_code: code, p_active: active },
        z.object({ ok: z.boolean() }),
      );
    },
    adminServiceCategories() {
      return call(rpc, "cf_admin_service_categories", {}, z.array(serviceCategorySchema));
    },
    adminServices() {
      return call(rpc, "cf_admin_services", {}, z.array(adminServiceSchema));
    },
    adminCreateServiceRecord(input: {
      code: string; categoryCode: string; departmentCode: string; name: string; description: string | null;
      processingDays: number | null; eligibility: string | null; instructions: string | null;
    }) {
      return call(
        rpc, "cf_admin_create_service_record",
        {
          p_code: input.code, p_category_code: input.categoryCode, p_department_code: input.departmentCode,
          p_name: input.name, p_description: input.description, p_processing_days: input.processingDays,
          p_eligibility: input.eligibility, p_instructions: input.instructions,
        },
        z.union([
          z.object({ ok: z.literal(true), id: z.string(), updated: z.boolean().default(false) }),
          okFalse(["INVALID_CODE", "INVALID_REQUEST", "NOT_FOUND", "DEPARTMENT_MISMATCH"]),
        ]),
      );
    },
    adminUpdateService(input: {
      code: string; name: string; description: string | null; processingDays: number | null;
      eligibility: string | null; instructions: string | null; categoryCode: string | null;
    }) {
      return call(
        rpc, "cf_admin_update_service",
        {
          p_code: input.code, p_name: input.name, p_description: input.description,
          p_processing_days: input.processingDays, p_eligibility: input.eligibility,
          p_instructions: input.instructions, p_category_code: input.categoryCode,
        },
        z.union([z.object({ ok: z.boolean() }), okFalse(["INVALID_REQUEST"])]),
      );
    },
    adminSetServiceActive(code: string, active: boolean) {
      return call(
        rpc, "cf_admin_set_service_active", { p_code: code, p_active: active },
        z.object({ ok: z.boolean() }),
      );
    },
    adminSetServiceRequirements(code: string, requirements: {
      code: string; label: string; description: string | null;
      kind: "DOCUMENT" | "FIELD" | "ACKNOWLEDGEMENT"; required: boolean; purpose: string | null;
    }[]) {
      return call(
        rpc, "cf_admin_set_service_requirements",
        { p_code: code, p_requirements: requirements.map((r) => ({ ...r })) },
        z.union([
          z.object({ ok: z.literal(true) }),
          okFalse(["NOT_FOUND", "INVALID_REQUEST", "DUPLICATE"]),
        ]),
      );
    },
    adminAccounts(limit = 200) {
      return call(rpc, "cf_admin_accounts", { p_limit: limit }, z.array(adminAccountSchema));
    },
    adminSetAccountLock(address: string, status: "ACTIVE" | "SUSPENDED", actor: string, reason: string | null) {
      return call(
        rpc, "cf_admin_set_account_lock",
        { p_address: address, p_status: status, p_actor: actor, p_reason: reason },
        z.union([z.object({ ok: z.literal(true) }), okFalse(["INVALID_REQUEST", "NOT_FOUND"])]),
      );
    },
    adminPrepareAction(input: { actor: string; action: string; subject: string; params: Record<string, unknown>; commitment: string | null; saltHex: string | null }) {
      return call(
        rpc, "cf_admin_prepare_action",
        { p_actor: input.actor, p_action: input.action, p_subject: input.subject, p_params: input.params, p_commitment: input.commitment, p_salt_hex: input.saltHex },
        z.union([
          z.object({ ok: z.literal(true), id: z.string(), reused: z.boolean(), commitment: z.string().nullable() }),
          okFalse(["DUPLICATE"]),
        ]),
      );
    },
    async adminGetAction(actor: string, actionId: string) {
      const raw = await rpc("cf_admin_get_action", { p_actor: actor, p_action_id: actionId });
      if (raw === null || raw === undefined) return null;
      return adminActionSchema.parse(raw);
    },
    adminResolveAction(actor: string, actionId: string, state: "CONFIRMED" | "ABANDONED" | "SUPERSEDED", seq: number | null, tx: string | null) {
      return call(
        rpc, "cf_admin_resolve_action",
        { p_actor: actor, p_action_id: actionId, p_state: state, p_seq: seq, p_tx: tx },
        z.object({ ok: z.boolean() }),
      );
    },

    staffAddNote(actor: string, id: string, body: string) {
      return call(
        rpc, "cf_staff_add_note", { p_actor: actor, p_id: id, p_body: body },
        z.union([z.object({ ok: z.literal(true), id: z.string() }), okFalse(["NOT_FOUND"])]),
      );
    },

    staffReviewDocument(input: { actor: string; id: string; documentId: string; status: DocumentReviewStatus; note: string | null }) {
      return call(
        rpc, "cf_staff_review_document",
        { p_actor: input.actor, p_id: input.id, p_document_id: input.documentId, p_status: input.status, p_note: input.note },
        z.union([z.object({ ok: z.literal(true), id: z.string() }), okFalse(["NOT_FOUND", "DOCUMENT_NOT_FOUND", "INVALID_REQUEST"])]),
      );
    },

    staffRequestMissingEvidence(input: { actor: string; id: string; requirementCode: string; note: string }) {
      return call(
        rpc, "cf_staff_request_missing_evidence",
        { p_actor: input.actor, p_id: input.id, p_requirement_code: input.requirementCode, p_note: input.note },
        z.union([z.object({ ok: z.literal(true), id: z.string() }), okFalse(["NOT_FOUND", "INVALID_REQUEST"])]),
      );
    },

    listDepartmentOfficers(departmentCode: string) {
      return call(
        rpc, "cf_list_department_officers", { p_department_code: departmentCode },
        z.array(z.object({ address: z.string(), name: z.string().nullable() })),
      );
    },

    staffNotifications(actor: string, limit = 50) {
      return call(
        rpc, "cf_staff_notifications", { p_actor: actor, p_limit: limit },
        z.array(z.object({
          id: z.coerce.number(), kind: z.string(), request_id: z.string(),
          chain_seq: z.coerce.number().nullable(), at: z.coerce.date(), personal: z.boolean().nullable(),
        })),
      );
    },
  };
}

export const ownRequestSchema = z.object({
  id: z.string(),
  status: z.string(),
  current_revision: z.number().int(),
  commitment: z.string(),
  chain_tx: z.string().nullable(),
  chain_confirmed_at: z.coerce.date().nullable(),
  chain_updated_seq: z.coerce.number().int().nullable(),
  cancelled_at: z.coerce.date().nullable(),
  cancelled_reason_commitment: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  service_code: z.string(),
  service_name: z.string(),
  department_code: z.string(),
  department_name: z.string(),
  category_code: z.string(),
  payload: z.unknown(),
  documents: z.array(z.object({
    id: z.string(), name: z.string(), mimeType: z.string(), purpose: z.string(),
    requirementCode: z.string().nullable().default(null),
    reviewStatus: z.enum(DOCUMENT_REVIEW_STATUSES).nullable().default(null),
    attachedAt: z.coerce.date(),
  })),
  activity: z.array(z.object({
    at: z.coerce.date(), action: z.string(),
    fromStatus: z.string().nullable(), toStatus: z.string().nullable(), chainTx: z.string().nullable(),
    chainSeq: z.coerce.number().nullable().optional(),
  })),
  messages: z.array(z.object({
    kind: z.string(), body: z.string(), at: z.coerce.date(), chainSeq: z.coerce.number().nullable(),
  })).default([]),
  /** The student's own transaction awaiting the realm (resubmission or cancellation). */
  pending_action: z.object({
    id: z.string(), action: z.enum(["RESUBMIT", "CANCEL"]), from: z.string(), commitment: z.string().nullable(),
    createdAt: z.coerce.date(), expiresAt: z.coerce.date(),
  }).nullable().default(null),
});
export type OwnRequest = z.infer<typeof ownRequestSchema>;

export const OWNER_ACTIONS = ["RESUBMIT", "CANCEL"] as const;
export type OwnerActionKind = (typeof OWNER_ACTIONS)[number];

export const ownerActionSchema = z.object({
  id: z.string(), request_id: z.string(), action: z.enum(OWNER_ACTIONS),
  state: z.enum(["PREPARED", "CONFIRMED", "ABANDONED", "SUPERSEDED", "EXPIRED"]),
  from: z.string(), commitment: z.string().nullable(),
  chain_seq: z.coerce.number().int().nullable(), chain_tx: z.string().nullable(),
  created_at: z.coerce.date(), expires_at: z.coerce.date(),
});
export type OwnerAction = z.infer<typeof ownerActionSchema>;

export const applicationListItemSchema = z.object({
  id: z.string(),
  kind: z.enum(["STUDENT", "STAFF"]),
  address: z.string(),
  status: z.enum(["PENDING", "INFO_REQUESTED", "APPROVED", "REJECTED", "WITHDRAWN"]),
  details: z.record(z.string(), z.unknown()),
  created_at: z.coerce.date(),
  decided_at: z.coerce.date().nullable(),
  reviewer_address: z.string().nullable(),
  chain_registered: z.boolean(),
  chain_registration_tx: z.string().nullable(),
  decision_tx: z.string().nullable(),
  chain_decision_seq: z.coerce.number().nullable(),
  granted_role: z.string().nullable(),
  granted_department_code: z.string().nullable(),
  requested_department_code: z.string().nullable(),
  document_count: z.coerce.number(),
});
export type ApplicationListItem = z.infer<typeof applicationListItemSchema>;

// ── Staff operations (Prompt 07) ─────────────────────────────────────────────
export const STAFF_ACTIONS = [
  "START_REVIEW", "REQUEST_INFORMATION", "APPROVE", "REJECT",
  "MARK_READY_FOR_COLLECTION", "COMPLETE", "ASSIGN", "UNASSIGN",
] as const;
export type StaffActionKind = (typeof STAFF_ACTIONS)[number];

export interface StaffInboxQuery {
  q?: string;
  service?: string;
  status?: string;
  department?: string;
  assignment?: "ANY" | "ME" | "UNASSIGNED";
  sort?: "submitted_desc" | "submitted_asc" | "updated_desc";
  open?: boolean;
  page?: number;
  pageSize?: number;
}

export const staffInboxItemSchema = z.object({
  id: z.string(),
  status: z.string(),
  revision: z.coerce.number(),
  service_code: z.string(),
  service_name: z.string(),
  department_code: z.string(),
  department_name: z.string(),
  assignee_address: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  due_at: z.coerce.date().nullable(),
  overdue: z.boolean(),
  pending_transaction: z.boolean(),
});
export type StaffInboxItem = z.infer<typeof staffInboxItemSchema>;

export const staffInboxSchema = z.object({
  total: z.coerce.number(),
  items: z.array(staffInboxItemSchema),
  page: z.coerce.number(),
  pageSize: z.coerce.number(),
});

const count = z.coerce.number();
export const staffOverviewSchema = z.object({
  counts: z.object({
    submitted: count, under_review: count, needs_information: count, approved: count, ready: count,
    assigned_to_me: count, overdue: count, resubmitted: count, my_pending_transactions: count, completed_7d: count,
  }),
  workload: z.array(z.object({
    code: z.string(), name: z.string(), open: count, unassigned: count,
    officers: z.array(z.object({ address: z.string(), name: z.string().nullable(), open: count })),
  })),
  recent_activity: z.array(z.object({
    request_id: z.string(), action: z.string(), from: z.string().nullable(), to: z.string().nullable(),
    actor: z.string().nullable(), chain_seq: count.nullable(), chain_tx: z.string().nullable(),
    on_chain: z.boolean(), at: z.coerce.date(),
  })),
});
export type StaffOverview = z.infer<typeof staffOverviewSchema>;

export const STAFF_ACTION_STATES = ["PREPARED", "CONFIRMED", "ABANDONED", "SUPERSEDED", "EXPIRED", "FAILED"] as const;
export const STAFF_ACTION_PHASES = [
  "PREPARED", "AWAITING_SIGNATURE", "BROADCAST_UNKNOWN", "CONFIRMED",
  "FAILED", "EXPIRED", "SUPERSEDED", "ABANDONED",
] as const;

export const staffActionSchema = z.object({
  id: z.string(), request_id: z.string(), action: z.enum(STAFF_ACTIONS),
  state: z.enum(STAFF_ACTION_STATES),
  phase: z.enum(STAFF_ACTION_PHASES).default("PREPARED"),
  version: z.coerce.number().int().default(1),
  from: z.string(), to: z.string(), target: z.string().nullable(), commitment: z.string().nullable(),
  chain_seq: count.nullable(), chain_tx: z.string().nullable(),
  reported_tx: z.string().nullable().default(null),
  supersedes: z.string().nullable().default(null),
});
export type StaffAction = z.infer<typeof staffActionSchema>;

export const staffRequestSchema = z.object({
  id: z.string(),
  status: z.string(),
  current_revision: z.coerce.number(),
  commitment: z.string(),
  chain_tx: z.string().nullable(),
  chain_confirmed_at: z.coerce.date().nullable(),
  chain_updated_seq: count.nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  owner_address: z.string(),
  assignee_address: z.string().nullable(),
  service_code: z.string(),
  service_name: z.string(),
  processing_days: count.nullable(),
  department_code: z.string(),
  department_name: z.string(),
  category_code: z.string(),
  category_name: z.string(),
  due_at: z.coerce.date().nullable(),
  student: z.object({
    full_name: z.string(), student_number: z.string().nullable(),
    programme: z.string().nullable(), year_of_study: z.string().nullable(),
  }).nullable(),
  payload: z.unknown(),
  revisions: z.array(z.object({ revision: count, commitment: z.string(), submitted_at: z.coerce.date() })),
  documents: z.array(z.object({
    id: z.string(), name: z.string(), mime_type: z.string(), size_bytes: count, purpose: z.string(),
    requirement_code: z.string().nullable().default(null),
    attached_at: z.coerce.date(),
    review: z.object({
      status: z.enum(DOCUMENT_REVIEW_STATUSES), note: z.string().nullable(), reviewer: z.string(), at: z.coerce.date(),
    }).nullable(),
  })),
  requirements: z.array(z.object({
    code: z.string(), label: z.string(), kind: z.string(), required: z.boolean(),
    document_purpose: z.string().nullable(), provided: z.boolean().nullable(),
    missing_requested: z.boolean().nullable().default(null),
  })),
  internal_notes: z.array(z.object({
    id: z.string(), author: z.string(), author_name: z.string().nullable(), body: z.string(), created_at: z.coerce.date(),
  })),
  messages: z.array(z.object({
    id: z.string(), kind: z.string(), body: z.string(), author: z.string(), chain_seq: count.nullable(), created_at: z.coerce.date(),
  })),
  activity: z.array(z.object({
    action: z.string(), from: z.string().nullable(), to: z.string().nullable(), actor: z.string().nullable(),
    chain_seq: count.nullable(), chain_tx: z.string().nullable(), chain_height: count.nullable(),
    on_chain: z.boolean(), at: z.coerce.date(),
  })),
  assignments: z.array(z.object({
    officer: z.string(), assigned_by: z.string(), assigned_at: z.coerce.date(),
    unassigned_at: z.coerce.date().nullable(), chain_tx: z.string().nullable(), active: z.boolean(),
  })),
  pending_actions: z.array(z.object({
    id: z.string(), action: z.enum(STAFF_ACTIONS), actor: z.string(), target: z.string().nullable(),
    commitment: z.string().nullable(), from: z.string(), to: z.string(), created_at: z.coerce.date(),
  })),
});
export type StaffRequest = z.infer<typeof staffRequestSchema>;

export const ownRequestListSchema = z.array(z.object({
  id: z.string(),
  status: z.string(),
  service_code: z.string(),
  service_name: z.string(),
  department_code: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  chain_anchored: z.boolean(),
  needs_action: z.boolean(),
}));
export type OwnRequestSummary = z.infer<typeof ownRequestListSchema>[number];

export const publicRequestSchema = z.object({
  id: z.string(),
  status: z.string(),
  service_code: z.string(),
  service_name: z.string(),
  department_code: z.string(),
  department_name: z.string(),
  category_code: z.string(),
  commitment: z.string(),
  revision: z.number().int(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  chain_tx: z.string().nullable(),
  chain_anchored: z.boolean(),
  chain_updated_seq: z.coerce.number().int().nullable(),
});
export type PublicRequestSummary = z.infer<typeof publicRequestSchema>;

export const AUTH_EVENT_TYPES = [
  "CHALLENGE_ISSUED",
  "SIGN_IN_SUCCEEDED",
  "SIGN_IN_FAILED",
  "RATE_LIMITED",
  "SIGNED_OUT",
  "SIGNED_OUT_EVERYWHERE",
  "SESSION_ROTATED",
  "SESSION_REVOKED",
  "WALLET_CHANGED",
  "NETWORK_CHANGED",
  "WALLET_LOCKED",
  "WALLET_DISCONNECTED",
] as const;
export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number];

export const DOCUMENT_PURPOSES = ["VERIFICATION", "TRANSCRIPT_SUPPORT", "CLEARANCE", "ADMIN_ATTACHMENT"] as const;
export type DocumentPurpose = (typeof DOCUMENT_PURPOSES)[number];

export const applicationSchema = z.object({
  id: z.string(),
  kind: kindSchema,
  address: z.string(),
  details: z.record(z.string(), z.unknown()),
  status: requestStatusSchema,
  commitment: z.string(),
  chain_registered_at: z.coerce.date().nullable(),
  /** The node-located hash that recorded the registration (null = unreconciled). */
  chain_registration_tx: z.string().nullable(),
  reviewer_address: z.string().nullable(),
  reviewer_note: z.string().nullable().default(null),
  granted_role: z.string().nullable(),
  granted_department_code: z.string().nullable(),
  decision_commitment: z.string().nullable(),
  decision_tx: z.string().nullable().default(null),
  chain_decision_seq: count.nullable().default(null),
  created_at: z.coerce.date(),
  decided_at: z.coerce.date().nullable(),
});
export type Application = z.infer<typeof applicationSchema>;

/** One previous application/decision for an applicant (reviewer console). */
export const applicationHistoryItemSchema = z.object({
  id: z.string(),
  kind: kindSchema,
  status: requestStatusSchema,
  created_at: z.coerce.date(),
  decided_at: z.coerce.date().nullable(),
  reviewer_address: z.string().nullable(),
  reviewer_note: z.string().nullable().default(null),
  granted_role: z.string().nullable().default(null),
  granted_department_code: z.string().nullable().default(null),
  decision_tx: z.string().nullable().default(null),
  chain_decision_seq: count.nullable().default(null),
  chain_registered: z.boolean().default(false),
});
export type ApplicationHistoryItem = z.infer<typeof applicationHistoryItemSchema>;

// ── Institutional administration (reviewer console, departments, services) ──
export const adminDepartmentSchema = z.object({
  id: z.string(), code: z.string(), name: z.string(), description: z.string().nullable(),
  active: z.boolean(), created_at: z.coerce.date(), updated_at: z.coerce.date(),
  officers: count, admins: count, staff: count, services: count, open_requests: count,
});
export type AdminDepartment = z.infer<typeof adminDepartmentSchema>;

export const serviceRequirementSchema = z.object({
  code: z.string(), label: z.string(), description: z.string().nullable().default(null),
  kind: z.enum(["DOCUMENT", "FIELD", "ACKNOWLEDGEMENT"]),
  required: z.boolean(), document_purpose: z.string().nullable().default(null),
  sort_order: count.default(0),
});
export type ServiceRequirement = z.infer<typeof serviceRequirementSchema>;

export const adminServiceSchema = z.object({
  id: z.string(), code: z.string(), name: z.string(), description: z.string().nullable(),
  category_code: z.string(), category_name: z.string(),
  department_id: z.string(), department_code: z.string(), department_name: z.string(),
  processing_days: count.nullable(), active: z.boolean(),
  eligibility: z.string().nullable().default(null), instructions: z.string().nullable().default(null),
  requirements: z.array(serviceRequirementSchema).default([]),
  created_at: z.coerce.date(), updated_at: z.coerce.date(),
});
export type AdminService = z.infer<typeof adminServiceSchema>;

export const serviceCategorySchema = z.object({
  id: z.string(), code: z.string(), name: z.string(), active: z.boolean(),
});
export type ServiceCategory = z.infer<typeof serviceCategorySchema>;

export const adminActionSchema = z.object({
  id: z.string(),
  action: z.string(),
  subject: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
  commitment: z.string().nullable(),
  state: z.enum(["PREPARED", "CONFIRMED", "ABANDONED", "SUPERSEDED"]),
  chain_seq: count.nullable().default(null),
  chain_tx: z.string().nullable().default(null),
});
export type AdminAction = z.infer<typeof adminActionSchema>;

export const adminAccountSchema = z.object({
  address: z.string(), name: z.string().nullable(),
  profile_kind: kindSchema.nullable().default(null),
  category: z.enum(["NONE", "STUDENT", "STAFF"]),
  role: z.enum(["NONE", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]),
  department_code: z.string().nullable(),
  standing: z.enum(["ACTIVE", "SUSPENDED"]),
  chain_access_state: z.string(),
  verification: z.string(),
  account_status: accountStatusSchema,
  chain_updated_seq: count.nullable().default(null),
  observed_at: z.coerce.date().nullable().default(null),
});
export type AdminAccount = z.infer<typeof adminAccountSchema>;

export const storedDocumentSchema = z.object({
  id: z.string(),
  owner_address: z.string(),
  purpose: z.enum(DOCUMENT_PURPOSES),
  bucket: z.string(),
  object_path: z.string(),
  original_name: z.string(),
  mime_type: z.string(),
  size_bytes: z.coerce.number(),
  sha256: z.string().default(""),
  created_at: z.coerce.date(),
  service_code: z.string().nullable().default(null),
  requirement_code: z.string().nullable().default(null),
  review_status: z.enum(DOCUMENT_REVIEW_STATUSES).nullable().default(null),
  application_kind: kindSchema.nullable(),
  application_department_code: z.string().nullable(),
  request_department_codes: z.array(z.string()),
});
export type StoredDocument = z.infer<typeof storedDocumentSchema>;

const scopedRequestSchema = z.object({
  id: z.string(),
  owner_address: z.string(),
  service_code: z.string(),
  service_name: z.string(),
  department_code: z.string(),
  status: z.string(),
  revision: z.coerce.number(),
  assignee_address: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  internal_notes: z.array(z.object({ author: z.string(), body: z.string(), created_at: z.coerce.date() })).nullable(),
});

export type IdentityStore = ReturnType<typeof createIdentityStore>;
