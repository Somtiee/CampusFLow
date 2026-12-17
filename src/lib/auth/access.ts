/**
 * CampusFlow identity, access states and permission matrix.
 *
 * Two layers are deliberately kept apart:
 *
 *   1. The ROLE REGISTRY records institutional facts: which wallet holds
 *      which role, and which wallets are verified students. It knows nothing
 *      about sessions or UI. It is the CampusFlow realm on Gno (DECISIONS
 *      ADR-017); the server reads it with vm/qeval and keeps a short-lived
 *      mirror (`institutional_memberships`), never an editable copy.
 *
 *   2. The ACCESS STATE (derived by the server per request) combines those
 *      registry facts with off-chain account status (suspension, pending
 *      verification requests) into the single state that decides which
 *      portal a session may enter.
 *
 * This module is pure and shared: the UI uses it to hide what a user cannot
 * do; the server and the realm enforce the same rules independently.
 */

/** Institutional roles held in the role registry. */
export const ROLES = ["STUDENT", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const STAFF_ROLES = ["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const satisfies readonly Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Off-chain account lifecycle. REVOKED is permanent; SUSPENDED is reversible. */
export type AccountStatus = "ACTIVE" | "SUSPENDED" | "REVOKED";

/** Off-chain onboarding progress for wallets that hold no on-chain role yet. */
export type OnboardingStatus = "NONE" | "PENDING" | "REJECTED";

/** Application access states (one per session, derived server-side). */
export const ACCESS_STATES = [
  "CONNECTED",
  "PENDING_VERIFICATION",
  "VERIFIED_STUDENT",
  "SERVICE_OFFICER",
  "DEPARTMENT_ADMIN",
  "INSTITUTION_ADMIN",
  "SUSPENDED",
] as const;
export type AccessState = (typeof ACCESS_STATES)[number];

export interface AccessInputs {
  /** Highest active role found for the wallet in the role registry, if any. */
  registryRole: Role | null;
  accountStatus: AccountStatus;
  onboardingStatus: OnboardingStatus;
}

/**
 * Derive the access state. Order matters:
 *   suspension/revocation  >  registry role  >  pending onboarding  >  connected.
 * A wallet address on its own never yields more than CONNECTED.
 */
export function deriveAccessState({ registryRole, accountStatus, onboardingStatus }: AccessInputs): AccessState {
  if (accountStatus !== "ACTIVE") return "SUSPENDED";
  switch (registryRole) {
    case "INSTITUTION_ADMIN":
      return "INSTITUTION_ADMIN";
    case "DEPARTMENT_ADMIN":
      return "DEPARTMENT_ADMIN";
    case "SERVICE_OFFICER":
      return "SERVICE_OFFICER";
    case "STUDENT":
      return "VERIFIED_STUDENT";
    case null:
      return onboardingStatus === "PENDING" ? "PENDING_VERIFICATION" : "CONNECTED";
  }
}

export const PERMISSIONS = [
  // Onboarding (any authenticated wallet without a role)
  "onboarding:submit",
  "onboarding:read:own",
  // Student
  "profile:read:own",
  "profile:update:own",
  "services:browse",
  "requests:create",
  "requests:read:own",
  "requests:cancel:own",
  "requests:resubmit:own",
  "queue:ticket:own",
  "appointments:manage:own",
  "notifications:read:own",
  // Service officer
  "requests:read:assigned",
  "documents:review:assigned",
  "requests:transition",
  "queues:operate",
  "appointments:manage:department",
  // Department admin
  "department:manage",
  "department:officers:assign",
  "requests:assign",
  "department:workload:read",
  "department:performance:read",
  "verification:review",
  // Institution admin
  "institution:configure",
  "staff:grant",
  "staff:revoke",
  "services:configure",
  "departments:manage",
  "institution:operations:read",
  "analytics:read:institution",
  "audit:read",
  "accounts:suspend",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const STUDENT_PERMISSIONS: readonly Permission[] = [
  "profile:read:own",
  "profile:update:own",
  "services:browse",
  "requests:create",
  "requests:read:own",
  "requests:cancel:own",
  "requests:resubmit:own",
  "queue:ticket:own",
  "appointments:manage:own",
  "notifications:read:own",
];

const OFFICER_PERMISSIONS: readonly Permission[] = [
  "profile:read:own",
  "notifications:read:own",
  "services:browse",
  "requests:read:assigned",
  "documents:review:assigned",
  "requests:transition",
  "queues:operate",
  "appointments:manage:department",
];

const DEPARTMENT_ADMIN_PERMISSIONS: readonly Permission[] = [
  ...OFFICER_PERMISSIONS,
  "department:manage",
  "department:officers:assign",
  "requests:assign",
  "department:workload:read",
  "department:performance:read",
  "verification:review",
];

/**
 * Institution administrators verify students, reject registrations, grant and
 * revoke staff roles, configure the institution and suspend accounts. They are
 * NOT request handlers (authz.gno mustRequestHandler) and cannot assign
 * requests (mustDepartmentAdminOf is DEPARTMENT_ADMIN of that department
 * only), so the request-processing permissions of the department roles are
 * deliberately absent here. They keep read-only oversight of requests.
 */
const INSTITUTION_ADMIN_PERMISSIONS: readonly Permission[] = [
  "profile:read:own",
  "notifications:read:own",
  "services:browse",
  // Read-only, institution-wide oversight in the staff portal (request:read).
  "requests:read:assigned",
  "department:manage",
  "department:officers:assign",
  "department:workload:read",
  "department:performance:read",
  "verification:review",
  "institution:configure",
  "staff:grant",
  "staff:revoke",
  "services:configure",
  "departments:manage",
  "institution:operations:read",
  "analytics:read:institution",
  "audit:read",
  "accounts:suspend",
];

/**
 * Permission matrix. Department-scoped permissions (e.g. `requests:assign`)
 * additionally require the resource to belong to one of the actor's
 * departments; that scope check is enforced in the server data layer and the
 * realm, not here.
 */
export const PERMISSION_MATRIX: Readonly<Record<AccessState, readonly Permission[]>> = {
  CONNECTED: ["onboarding:submit", "onboarding:read:own"],
  PENDING_VERIFICATION: ["onboarding:read:own"],
  VERIFIED_STUDENT: STUDENT_PERMISSIONS,
  SERVICE_OFFICER: OFFICER_PERMISSIONS,
  DEPARTMENT_ADMIN: DEPARTMENT_ADMIN_PERMISSIONS,
  INSTITUTION_ADMIN: INSTITUTION_ADMIN_PERMISSIONS,
  SUSPENDED: [],
};

export function can(state: AccessState, permission: Permission): boolean {
  return PERMISSION_MATRIX[state].includes(permission);
}

/**
 * Who may grant which role. Nobody may grant a role to themselves, and
 * nobody may grant a role above their own reach.
 *   - INSTITUTION_ADMIN → any staff role (incl. other institution admins).
 *   - DEPARTMENT_ADMIN  → SERVICE_OFFICER, within their own department.
 *   - STUDENT is never "granted" as a staff role: it results from approving a
 *     verification request (`verification:review`).
 */
export function canGrantRole(
  actor: { address: string; state: AccessState },
  target: { address: string },
  role: StaffRole,
): boolean {
  if (actor.address === target.address) return false;
  if (actor.state === "INSTITUTION_ADMIN") return true;
  if (actor.state === "DEPARTMENT_ADMIN") return role === "SERVICE_OFFICER";
  return false;
}

/** Portal routing. */
/**
 * Department administrators work inside the staff portal, which shows their
 * department-scoped tools; there is no separate department portal.
 */
export type Portal = "onboarding" | "student" | "staff" | "admin" | "suspended";

export const PORTAL_ACCESS: Readonly<Record<Exclude<Portal, "suspended">, readonly AccessState[]>> = {
  onboarding: ["CONNECTED", "PENDING_VERIFICATION"],
  student: ["VERIFIED_STUDENT"],
  // Institution admins may open staff operations for read-only oversight;
  // the realm does not let them decide or assign requests.
  staff: ["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"],
  admin: ["INSTITUTION_ADMIN"],
};

export function homePortalFor(state: AccessState): Portal {
  switch (state) {
    case "CONNECTED":
    case "PENDING_VERIFICATION":
      return "onboarding";
    case "VERIFIED_STUDENT":
      return "student";
    case "SERVICE_OFFICER":
    case "DEPARTMENT_ADMIN":
      return "staff";
    case "INSTITUTION_ADMIN":
      return "admin";
    case "SUSPENDED":
      return "suspended";
  }
}

export function portalPath(portal: Portal): string {
  return `/${portal}`;
}

const ROLE_RANK: Record<Role, number> = {
  INSTITUTION_ADMIN: 4,
  DEPARTMENT_ADMIN: 3,
  SERVICE_OFFICER: 2,
  STUDENT: 1,
};

/** The highest-ranked role among a wallet's active roles. */
export function highestRole(roles: readonly Role[]): Role | null {
  return roles.reduce<Role | null>((best, r) => (best === null || ROLE_RANK[r] > ROLE_RANK[best] ? r : best), null);
}

export const ACCESS_STATE_LABELS: Readonly<Record<AccessState, string>> = {
  CONNECTED: "Wallet connected",
  PENDING_VERIFICATION: "Verification pending",
  VERIFIED_STUDENT: "Verified student",
  SERVICE_OFFICER: "Service officer",
  DEPARTMENT_ADMIN: "Department administrator",
  INSTITUTION_ADMIN: "Institution administrator",
  SUSPENDED: "Suspended",
};
