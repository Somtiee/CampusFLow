import type { DocumentPurpose, StaffActionKind, StoredDocument } from "@/lib/identity/store";
import { can } from "./access";
import type { ApiErrorCode } from "./api-errors";
import type { Principal } from "./principal";

/**
 * The central permission layer. Every server-side operation on protected
 * data asks `authorize(principal, action)` before touching the data layer.
 *
 * It combines:
 *   1. the role-level permission matrix (`can`, access.ts), and
 *   2. resource scope: ownership (students), department (service officers,
 *      department administrators) and institution (institution administrators).
 *
 * The principal's roles come from the CampusFlow realm (principal-resolver),
 * never from the request. Scope rules mirror the realm's own checks
 * (authz.gno: mustInstitutionAdmin, mustDepartmentManager, mustNotSelf), so
 * the server refuses what the chain would refuse, before anyone pays gas.
 *
 * The database re-checks scope for request reads (cf_actor_can_read_request),
 * so a bug here still can't leak another wallet's rows.
 */
export type Decision =
  | { allowed: true }
  | { allowed: false; status: 401 | 403 | 404; code: ApiErrorCode; reason: string };

export type StaffGrantRole = "SERVICE_OFFICER" | "DEPARTMENT_ADMIN" | "INSTITUTION_ADMIN";

export type Action =
  | { type: "application:submit" }
  | { type: "application:read"; kind: "STUDENT" | "STAFF"; applicant: string; requestedDepartmentCode: string | null }
  | {
      type: "application:decide";
      kind: "STUDENT" | "STAFF";
      applicant: string;
      decision: "APPROVE" | "REJECT" | "REQUEST_INFO";
      requestedDepartmentCode: string | null;
      grantRole?: StaffGrantRole | null;
      grantDepartmentCode?: string | null;
      /** Rejecting a chain-registered application needs RejectRegistration (institution admin only). */
      chainRegistered: boolean;
    }
  | { type: "document:upload"; purpose: DocumentPurpose }
  | { type: "document:read"; document: StoredDocument }
  | { type: "request:read"; owner: string; departmentCode: string }
  | { type: "request:submit" }
  /** A realm request transaction (mirrors requests.gno mustRequestHandler / mustDepartmentAdminOf). */
  | { type: "request:act"; action: StaffActionKind; departmentCode: string; owner: string; assignee: string | null }
  /** Off-chain staff work on a request: internal notes, document reviews. */
  | { type: "request:work"; departmentCode: string; owner: string };

const allow: Decision = { allowed: true };
const deny = (status: 401 | 403 | 404, code: ApiErrorCode, reason: string): Decision => ({
  allowed: false,
  status,
  code,
  reason,
});

const isStaffOf = (p: Principal, departmentCode: string | null) =>
  departmentCode !== null &&
  (p.accessState === "SERVICE_OFFICER" || p.accessState === "DEPARTMENT_ADMIN") &&
  p.departmentCodes.includes(departmentCode);

const isDepartmentAdminOf = (p: Principal, departmentCode: string | null) =>
  departmentCode !== null && p.accessState === "DEPARTMENT_ADMIN" && p.departmentCodes.includes(departmentCode);

export function authorize(p: Principal | null, action: Action): Decision {
  if (!p) return deny(401, "UNAUTHENTICATED", "no_session");
  if (p.accessState === "SUSPENDED") return deny(403, "ACCOUNT_INACTIVE", "suspended");

  switch (action.type) {
    case "application:submit":
      return can(p.accessState, "onboarding:submit") ? allow : deny(403, "FORBIDDEN", "not_onboarding");

    case "application:read": {
      if (action.applicant === p.address) return allow;
      if (p.accessState === "INSTITUTION_ADMIN") return allow;
      // A department admin may see staff applications for their own department only.
      if (action.kind === "STAFF" && isDepartmentAdminOf(p, action.requestedDepartmentCode)) return allow;
      return deny(403, "FORBIDDEN", "not_reviewer");
    }

    case "application:decide": {
      if (action.applicant === p.address) return deny(403, "SELF_ACTION", "self_review");
      if (p.accessState === "INSTITUTION_ADMIN") {
        if (action.kind === "STAFF" && action.decision === "APPROVE") {
          if (!action.grantRole) return deny(403, "INVALID_REQUEST", "missing_role");
          const needsDept = action.grantRole !== "INSTITUTION_ADMIN";
          if (needsDept !== Boolean(action.grantDepartmentCode)) return deny(403, "INVALID_REQUEST", "role_department");
        }
        return allow;
      }
      // Students are verified by institution administrators only (VerifyStudent).
      if (action.kind === "STUDENT") return deny(403, "FORBIDDEN", "student_review_institution_only");
      // Department admins: service officers of their own department only
      // (GrantServiceOfficer + mustDepartmentManager); no on-chain rejection.
      if (!isDepartmentAdminOf(p, action.requestedDepartmentCode)) return deny(403, "OUT_OF_SCOPE", "other_department");
      if (action.decision === "APPROVE") {
        if (action.grantRole !== "SERVICE_OFFICER") return deny(403, "FORBIDDEN", "role_above_reach");
        if (action.grantDepartmentCode !== action.requestedDepartmentCode) {
          return deny(403, "OUT_OF_SCOPE", "grant_other_department");
        }
        return allow;
      }
      if (action.decision === "REJECT" && action.chainRegistered) {
        return deny(403, "FORBIDDEN", "chain_reject_institution_only");
      }
      return allow;
    }

    case "document:upload":
      switch (action.purpose) {
        case "VERIFICATION":
          return p.accessState === "CONNECTED" || p.accessState === "PENDING_VERIFICATION"
            ? allow
            : deny(403, "FORBIDDEN", "not_onboarding");
        case "TRANSCRIPT_SUPPORT":
        case "CLEARANCE":
          return p.accessState === "VERIFIED_STUDENT" ? allow : deny(403, "FORBIDDEN", "students_only");
        case "ADMIN_ATTACHMENT":
          return p.accessState === "INSTITUTION_ADMIN" || p.accessState === "DEPARTMENT_ADMIN"
            ? allow
            : deny(403, "FORBIDDEN", "administrators_only");
      }
      return deny(403, "FORBIDDEN", "unknown_purpose");

    case "document:read": {
      const d = action.document;
      if (d.owner_address === p.address) return allow;
      if (d.purpose === "VERIFICATION") {
        if (p.accessState === "INSTITUTION_ADMIN") return allow;
        if (d.application_kind === "STAFF" && isDepartmentAdminOf(p, d.application_department_code)) return allow;
        return deny(403, "FORBIDDEN", "not_reviewer");
      }
      if (d.purpose === "ADMIN_ATTACHMENT") {
        return p.accessState === "INSTITUTION_ADMIN" ? allow : deny(403, "FORBIDDEN", "administrators_only");
      }
      // Request documents: staff of a department that handles a request using it.
      if (p.accessState === "INSTITUTION_ADMIN") return allow;
      if (d.request_department_codes.some((code) => isStaffOf(p, code))) return allow;
      return deny(403, "FORBIDDEN", "not_in_scope");
    }

    case "request:read": {
      if (action.owner === p.address) return can(p.accessState, "requests:read:own") ? allow : deny(403, "FORBIDDEN", "not_student");
      if (p.accessState === "INSTITUTION_ADMIN") return allow;
      if (isStaffOf(p, action.departmentCode)) return allow;
      return deny(403, "FORBIDDEN", "not_in_scope");
    }

    case "request:act": {
      if (action.action === "ASSIGN" || action.action === "UNASSIGN") {
        // AssignRequest / UnassignRequest: department administrators of the request's department only.
        if (p.accessState !== "DEPARTMENT_ADMIN") return deny(403, "FORBIDDEN", "department_admin_only");
        if (!isDepartmentAdminOf(p, action.departmentCode)) return deny(403, "OUT_OF_SCOPE", "other_department");
        return allow;
      }
      // Institution administrators are deliberately not request handlers in the realm.
      if (p.accessState !== "SERVICE_OFFICER" && p.accessState !== "DEPARTMENT_ADMIN") {
        return deny(403, "FORBIDDEN", "not_request_handler");
      }
      if (!isStaffOf(p, action.departmentCode)) return deny(403, "OUT_OF_SCOPE", "other_department");
      if (action.owner === p.address) return deny(403, "SELF_ACTION", "own_request");
      if (p.accessState === "SERVICE_OFFICER" && action.assignee && action.assignee !== p.address) {
        return deny(403, "NOT_ASSIGNEE", "assigned_elsewhere");
      }
      return can(p.accessState, "requests:transition") ? allow : deny(403, "FORBIDDEN", "no_transition_permission");
    }

    case "request:work": {
      if (p.accessState !== "SERVICE_OFFICER" && p.accessState !== "DEPARTMENT_ADMIN") {
        return deny(403, "FORBIDDEN", "not_request_handler");
      }
      if (!isStaffOf(p, action.departmentCode)) return deny(403, "OUT_OF_SCOPE", "other_department");
      if (action.owner === p.address) return deny(403, "SELF_ACTION", "own_request");
      return allow;
    }

    case "request:submit": {
      // A verified student in good standing.
      if (p.accessState !== "VERIFIED_STUDENT") return deny(403, "FORBIDDEN", "students_only");
      return can(p.accessState, "requests:create") ? allow : deny(403, "FORBIDDEN", "not_student");
    }
  }
}
