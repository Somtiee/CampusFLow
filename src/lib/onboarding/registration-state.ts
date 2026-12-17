import type { AccessState } from "@/lib/auth/access";

/**
 * The registration-state model for wallet-first onboarding.
 *
 * Two facts are deliberately kept apart:
 *   - REGISTRATION_CONFIRMED / PENDING_INSTITUTIONAL_VERIFICATION mean the
 *     wallet is registered on the CampusFlow realm. The applicant is NOT yet
 *     a verified student or a staff member: an authorised institutional
 *     reviewer must approve that separately.
 *   - VERIFIED means the realm itself shows the role/verification.
 *
 * The state is derived from the SERVER's session summary plus what the
 * browser is doing right now. It never grants access; it only names the step
 * the applicant is on. `deriveRegistrationState` is pure so the transitions
 * can be tested without a wallet.
 */

export const REGISTRATION_STATES = [
  "WALLET_DISCONNECTED",
  "AUTHENTICATED",
  "APPLICATION_IN_PROGRESS",
  "AWAITING_SIGNATURE",
  "REGISTRATION_PENDING",
  "REGISTRATION_CONFIRMED",
  "PENDING_INSTITUTIONAL_VERIFICATION",
  "VERIFIED",
  "REJECTED",
  "FAILED",
  "RECOVERY_REQUIRED",
] as const;
export type RegistrationState = (typeof REGISTRATION_STATES)[number];

/** A live browser activity that takes precedence over the resting server state. */
export type RegistrationActivity =
  | { kind: "submitting" }
  | { kind: "awaiting-signature" }
  | { kind: "registration-pending" }
  | { kind: "registration-confirmed" }
  | { kind: "failed" }
  | { kind: "recovery-required" };

export interface RegistrationFacts {
  /** Adena is connected to this page with an account. */
  walletConnected: boolean;
  /** The server resolved a session (the page is only rendered when it did). */
  authenticated: boolean;
  accessState: AccessState;
  /** The applicant's open application, as the server reports it. */
  open: { kind: "STUDENT" | "STAFF"; chainRegistered: boolean } | null;
  lastDecision: { status: string } | null;
  /** What the browser is doing; null when nothing is in flight. */
  activity: RegistrationActivity | null;
}

const VERIFIED_ACCESS: readonly AccessState[] = [
  "VERIFIED_STUDENT",
  "SERVICE_OFFICER",
  "DEPARTMENT_ADMIN",
  "INSTITUTION_ADMIN",
];

export function deriveRegistrationState(facts: RegistrationFacts): RegistrationState {
  // No session: there is no wallet-first identity at all.
  if (!facts.authenticated) return "WALLET_DISCONNECTED";

  // The server's verification outranks anything the browser is doing: a
  // session that became verified elsewhere must not show a stale signing step.
  if (VERIFIED_ACCESS.includes(facts.accessState)) return "VERIFIED";

  // A verified fact is not needed to sign, but a registration step is.
  if (!facts.walletConnected) return "WALLET_DISCONNECTED";

  // A live activity describes the current step exactly.
  switch (facts.activity?.kind) {
    case "submitting":
      return "APPLICATION_IN_PROGRESS";
    case "awaiting-signature":
      return "AWAITING_SIGNATURE";
    case "registration-pending":
      return "REGISTRATION_PENDING";
    case "registration-confirmed":
      return "REGISTRATION_CONFIRMED";
    case "failed":
      return "FAILED";
    case "recovery-required":
      return "RECOVERY_REQUIRED";
  }

  switch (facts.accessState) {
    case "PENDING_VERIFICATION":
      // The application is open. If its registration was confirmed the
      // applicant waits for the institution; otherwise the prepared
      // RegisterStudent/RegisterStaff call is ready to sign.
      return facts.open?.chainRegistered || facts.open === null
        ? "PENDING_INSTITUTIONAL_VERIFICATION"
        : "AWAITING_SIGNATURE";
    case "CONNECTED":
      if (facts.lastDecision?.status === "REJECTED" && !facts.open) return "REJECTED";
      return "AUTHENTICATED";
    case "SUSPENDED":
      // The onboarding page routes suspended accounts elsewhere; if this is
      // ever derived, it is a terminal, non-actionable state.
      return "FAILED";
    default:
      // The verified states were handled above; this keeps the function total
      // if another access state is added.
      return "VERIFIED";
  }
}

/** Labels for status badges (no blockchain jargon). */
export const REGISTRATION_STATE_LABELS: Readonly<Record<RegistrationState, string>> = {
  WALLET_DISCONNECTED: "Wallet not connected",
  AUTHENTICATED: "Wallet signed in",
  APPLICATION_IN_PROGRESS: "Saving details",
  AWAITING_SIGNATURE: "Ready to sign",
  REGISTRATION_PENDING: "Registration pending",
  REGISTRATION_CONFIRMED: "Registered on chain",
  PENDING_INSTITUTIONAL_VERIFICATION: "Pending institutional verification",
  VERIFIED: "Verified",
  REJECTED: "Not approved",
  FAILED: "Registration failed",
  RECOVERY_REQUIRED: "Needs a check",
};

/** True once the wallet is on the realm, whether or not the institution decided. */
export function isRegisteredOnChain(state: RegistrationState): boolean {
  return (
    state === "REGISTRATION_CONFIRMED" ||
    state === "PENDING_INSTITUTIONAL_VERIFICATION" ||
    state === "VERIFIED"
  );
}

/**
 * Institutional approval is a separate stage from on-chain registration.
 * This is what the UI must say when both are true.
 */
export function needsInstitutionalVerification(state: RegistrationState): boolean {
  return state === "REGISTRATION_CONFIRMED" || state === "PENDING_INSTITUTIONAL_VERIFICATION";
}
