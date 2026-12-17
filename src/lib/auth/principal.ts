import type { Membership, ResolvedSession } from "@/lib/identity/store";
import type { GnoAddress } from "@/lib/wallet/address";
import {
  deriveAccessState,
  homePortalFor,
  portalPath,
  type AccessState,
  type AccountStatus,
  type OnboardingStatus,
  type Role,
} from "./access";

/**
 * Where the principal's roles came from:
 *   FRESH        read from the realm during this request
 *   CACHED       the mirror of a realm read younger than ROLE_CACHE_TTL_SECONDS
 *   UNAVAILABLE  the realm could not be read: no chain role (fail closed)
 *   UNCONFIGURED no realm is configured: no chain role (fail closed)
 */
export type ChainStatus = "FRESH" | "CACHED" | "UNAVAILABLE" | "UNCONFIGURED";

/**
 * The authenticated identity used for authorisation on the server.
 * Built only from a session resolved in the database plus a realm read,
 * never from request input.
 */
export interface Principal {
  sessionId: string;
  address: GnoAddress;
  chainId: string;
  accessState: AccessState;
  roles: readonly Role[];
  /** Local department ids the principal is scoped to (staff roles only). */
  departmentIds: readonly string[];
  /** Realm department codes the principal is scoped to (staff roles only). */
  departmentCodes: readonly string[];
  chain: {
    status: ChainStatus;
    observedAt: string | null;
    /** The realm's own access state, e.g. ROLE_REVOKED (null when unread). */
    realmAccessState: string | null;
  };
  onboarding: {
    open: {
      id: string;
      kind: "STUDENT" | "STAFF";
      status: string;
      createdAt: string;
      chainRegistered: boolean;
      reviewerNote?: string | null;
    } | null;
    lastDecision: { kind: "STUDENT" | "STAFF"; status: string; decidedAt: string | null; note: string | null } | null;  };
  sessionCreatedAt: string;
  sessionExpiresAt: string;
  sessionAbsoluteExpiresAt: string;
}

/** The registry role a chain membership confers, if any. */
export function roleFromMembership(m: Membership | null): Role | null {
  if (!m || m.standing !== "ACTIVE") return null;
  if (m.role !== "NONE") return m.role;
  return m.chain_access_state === "VERIFIED_STUDENT" ? "STUDENT" : null;
}

export function principalFromSession(
  s: ResolvedSession,
  membership: Membership | null,
  chainStatus: ChainStatus,
): Principal {
  const role = roleFromMembership(membership);
  // The off-chain account status can only remove access (a lock), never grant it.
  const accountStatus: AccountStatus =
    s.account_status !== "ACTIVE" ? s.account_status : membership?.standing === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
  const onboardingStatus: OnboardingStatus =
    s.open_request || membership?.chain_access_state === "PENDING_VERIFICATION"
      ? "PENDING"
      : s.last_decision?.status === "REJECTED"
        ? "REJECTED"
        : "NONE";
  const accessState = deriveAccessState({ registryRole: role, accountStatus, onboardingStatus });
  const scoped = (role === "SERVICE_OFFICER" || role === "DEPARTMENT_ADMIN") && membership?.department_code;

  return {
    sessionId: s.session_id,
    address: s.address as GnoAddress,
    chainId: s.chain_id,
    accessState,
    roles: role ? [role] : [],
    departmentIds: scoped && membership.department_id ? [membership.department_id] : [],
    departmentCodes: scoped ? [membership.department_code as string] : [],
    chain: {
      status: chainStatus,
      observedAt: membership ? membership.observed_at.toISOString() : null,
      realmAccessState: membership ? membership.chain_access_state : null,
    },
    onboarding: {
      open: s.open_request
        ? {
            id: s.open_request.id,
            kind: s.open_request.kind,
            status: s.open_request.status,
            createdAt: s.open_request.created_at.toISOString(),
            chainRegistered: s.open_request.chain_registered_at !== null,
            reviewerNote: s.open_request.reviewer_note,
          }
        : null,
      lastDecision: s.last_decision
        ? {
            kind: s.last_decision.kind,
            status: s.last_decision.status,
            decidedAt: s.last_decision.decided_at?.toISOString() ?? null,
            note: s.last_decision.reviewer_note,
          }
        : null,
    },
    sessionCreatedAt: s.created_at.toISOString(),
    sessionExpiresAt: s.expires_at.toISOString(),
    sessionAbsoluteExpiresAt: s.absolute_expires_at.toISOString(),
  };
}

/** What the browser may know about its own session (GET /api/auth/session). */
export type SessionSummary =
  | { authenticated: false }
  | {
      authenticated: true;
      address: string;
      chainId: string;
      accessState: AccessState;
      homePath: string;
      chainStatus: ChainStatus;
      onboarding: Principal["onboarding"];
      expiresAt: string;
      absoluteExpiresAt: string;
    };

export function toSessionSummary(p: Principal | null): SessionSummary {
  if (!p) return { authenticated: false };
  return {
    authenticated: true,
    address: p.address,
    chainId: p.chainId,
    accessState: p.accessState,
    homePath: portalPath(homePortalFor(p.accessState)),
    chainStatus: p.chain.status,
    onboarding: p.onboarding,
    expiresAt: p.sessionExpiresAt,
    absoluteExpiresAt: p.sessionAbsoluteExpiresAt,
  };
}
