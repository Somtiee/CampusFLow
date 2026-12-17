import { describe, expect, it } from "vitest";
import {
  REGISTRATION_STATE_LABELS,
  REGISTRATION_STATES,
  deriveRegistrationState,
  isRegisteredOnChain,
  needsInstitutionalVerification,
  type RegistrationFacts,
} from "./registration-state";

/**
 * The registration-state model. It is derived, never stored: the server's
 * session summary plus the browser's live stage. These tests pin the rule
 * that on-chain registration and institutional approval are different states.
 */

const base: RegistrationFacts = {
  walletConnected: true,
  authenticated: true,
  accessState: "CONNECTED",
  open: null,
  lastDecision: null,
  activity: null,
};

const facts = (overrides: Partial<RegistrationFacts>): RegistrationFacts => ({ ...base, ...overrides });

describe("wallet and session", () => {
  it("has no registration step without a session or a wallet", () => {
    expect(deriveRegistrationState(facts({ authenticated: false }))).toBe("WALLET_DISCONNECTED");
    expect(deriveRegistrationState(facts({ walletConnected: false }))).toBe("WALLET_DISCONNECTED");
  });

  it("is authenticated once a session and wallet exist but nothing is open", () => {
    expect(deriveRegistrationState(base)).toBe("AUTHENTICATED");
  });

  it("reports a rejected application", () => {
    expect(
      deriveRegistrationState(facts({ lastDecision: { status: "REJECTED" } })),
    ).toBe("REJECTED");
  });
});

describe("the registration step", () => {
  it("is in progress while the private details are being saved", () => {
    expect(deriveRegistrationState(facts({ activity: { kind: "submitting" } }))).toBe("APPLICATION_IN_PROGRESS");
  });

  it("offers the prepared call when an application is open and unregistered", () => {
    expect(
      deriveRegistrationState(facts({ accessState: "PENDING_VERIFICATION", open: { kind: "STUDENT", chainRegistered: false } })),
    ).toBe("AWAITING_SIGNATURE");
  });

  it("tracks signing and confirmation", () => {
    const open = { kind: "STUDENT" as const, chainRegistered: false };
    expect(
      deriveRegistrationState(facts({ accessState: "PENDING_VERIFICATION", open, activity: { kind: "awaiting-signature" } })),
    ).toBe("AWAITING_SIGNATURE");
    expect(
      deriveRegistrationState(facts({ accessState: "PENDING_VERIFICATION", open, activity: { kind: "registration-pending" } })),
    ).toBe("REGISTRATION_PENDING");
  });

  it("requires a check when the outcome is uncertain", () => {
    expect(
      deriveRegistrationState(facts({ activity: { kind: "recovery-required" } })),
    ).toBe("RECOVERY_REQUIRED");
    expect(deriveRegistrationState(facts({ activity: { kind: "failed" } }))).toBe("FAILED");
  });
});

describe("registration is not institutional verification", () => {
  it("stays pending institutional verification once the chain registration is confirmed", () => {
    const state = deriveRegistrationState(
      facts({ accessState: "PENDING_VERIFICATION", open: { kind: "STAFF", chainRegistered: true } }),
    );
    expect(state).toBe("PENDING_INSTITUTIONAL_VERIFICATION");
    expect(isRegisteredOnChain(state)).toBe(true);
    expect(needsInstitutionalVerification(state)).toBe(true);
  });

  it("maps a transiently confirmed registration to a pending state", () => {
    const state = deriveRegistrationState(facts({ activity: { kind: "registration-confirmed" } }));
    expect(state).toBe("REGISTRATION_CONFIRMED");
    expect(needsInstitutionalVerification(state)).toBe(true);
  });

  it("treats a chain account pending verification without a DB application as registered", () => {
    expect(deriveRegistrationState(facts({ accessState: "PENDING_VERIFICATION" }))).toBe(
      "PENDING_INSTITUTIONAL_VERIFICATION",
    );
  });
});

describe("verified access", () => {
  it("is VERIFIED only when the registry itself says so, and never shows a stale signing step", () => {
    for (const accessState of ["VERIFIED_STUDENT", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const) {
      expect(deriveRegistrationState(facts({ accessState })), accessState).toBe("VERIFIED");
      expect(
        deriveRegistrationState(facts({ accessState, activity: { kind: "awaiting-signature" } })),
        accessState,
      ).toBe("VERIFIED");
    }
    expect(isRegisteredOnChain("VERIFIED")).toBe(true);
    expect(needsInstitutionalVerification("VERIFIED")).toBe(false);
  });

  it("has a label for every state", () => {
    for (const state of REGISTRATION_STATES) {
      expect(REGISTRATION_STATE_LABELS[state]?.length ?? 0, state).toBeGreaterThan(0);
    }
  });
});
