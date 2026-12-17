import { describe, expect, it } from "vitest";
import {
  decideAnchorRecovery,
  decideRegistrationRecovery,
  recoveryStopMessage,
  recoveryWaitMessage,
  registrationResendMessage,
  submitRetryCall,
  walletFailureNeedsVerification,
} from "./recovery";

/**
 * The recovery decision table. These tests encode the rule from the defect
 * report: a retry may only re-open the wallet on AUTHORITATIVE evidence that
 * the original transaction does not exist; every uncertain state stays put.
 */

describe("confirming an already-landed submission", () => {
  it("recovers a successful transaction without offering a resend", () => {
    expect(decideAnchorRecovery({ status: "anchored" })).toEqual({ action: "reconciled" });
  });
});

describe("uncertain states never rebroadcast", () => {
  it("waits while the transaction may still be pending", () => {
    expect(decideAnchorRecovery({ status: "failed", code: "CHAIN_STATE_MISMATCH" })).toEqual({
      action: "wait", code: "CHAIN_STATE_MISMATCH",
    });
  });

  it("treats an RPC failure as unknown, not as absence", () => {
    for (const code of ["CHAIN_UNAVAILABLE", "TIMEOUT", "NETWORK", "SERVICE_UNAVAILABLE"]) {
      expect(decideAnchorRecovery({ status: "failed", code }), code).toEqual({ action: "wait", code });
    }
  });

  it("never resends when the reported transaction is a different one", () => {
    expect(decideAnchorRecovery({ status: "failed", code: "TX_MISMATCH" })).toEqual({
      action: "wait", code: "TX_MISMATCH",
    });
  });

  it("waits on unknown error codes rather than assuming nothing was submitted", () => {
    expect(decideAnchorRecovery({ status: "failed", code: "SOMETHING_NEW" })).toEqual({
      action: "wait", code: "SOMETHING_NEW",
    });
  });

  it("stops for a request that is gone or belongs to another wallet", () => {
    for (const code of ["NOT_FOUND", "UNAUTHENTICATED", "WALLET_MISMATCH"]) {
      expect(decideAnchorRecovery({ status: "failed", code }), code).toEqual({ action: "stop", code });
    }
  });
});

describe("authoritative absence", () => {
  it("allows a retry only when the realm says the request is absent", () => {
    expect(decideAnchorRecovery({ status: "failed", code: "CHAIN_REQUEST_ABSENT" })).toEqual({
      action: "resend", reason: "ABSENT",
    });
  });

  it("allows a retry when the node holds the transaction as failed", () => {
    expect(decideAnchorRecovery({ status: "failed", code: "TX_FAILED" })).toEqual({
      action: "resend", reason: "TX_FAILED",
    });
  });
});

describe("idempotency of the retry call", () => {
  const input = {
    id: "R-7K2M9QXA4B6C8D2E",
    serviceCode: "TRANSCRIPT",
    commitment: "a".repeat(64),
    realmPath: "gno.land/r/campusflow/test",
    caller: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
  };

  it("reuses the same id, service code and commitment on every attempt", () => {
    const first = submitRetryCall(input);
    const second = submitRetryCall(input);
    const third = submitRetryCall(input);
    expect(first).toEqual(second);
    expect(second).toEqual(third);
    expect(first.args).toEqual([input.id, input.serviceCode, input.commitment]);
    // No new commitment is ever derived by the retry path.
    expect(first.args[2]).toBe(input.commitment);
  });

  it("always targets SubmitRequest", () => {
    expect(submitRetryCall(input).func).toBe("SubmitRequest");
  });
});

describe("wallet outcomes", () => {
  it("does not verify a transaction the user declined", () => {
    expect(walletFailureNeedsVerification("rejected")).toBe(false);
    expect(walletFailureNeedsVerification("unsupported")).toBe(false);
    expect(walletFailureNeedsVerification("insufficient-balance")).toBe(false);
  });

  it("verifies a broadcast that errored, because it may have landed", () => {
    expect(walletFailureNeedsVerification("failed")).toBe(true);
  });
});

describe("copy", () => {
  it("has a distinct message for waiting and stopping", () => {
    expect(recoveryWaitMessage("CHAIN_UNAVAILABLE")).toMatch(/couldn't be reached/i);
    expect(recoveryWaitMessage("CHAIN_STATE_MISMATCH")).toMatch(/hasn't settled/i);
    expect(recoveryStopMessage("NOT_FOUND")).toMatch(/no longer exists/i);
  });
});

/**
 * Wallet registration (RegisterStudent / RegisterStaff). The commitment the
 * server issued is the idempotency key, so "resend" always means the SAME
 * application and the SAME call — never a freshly prepared one.
 */
describe("registration recovery", () => {
  it("records an already-landed registration without a new signature", () => {
    expect(decideRegistrationRecovery({ status: "registered" })).toEqual({ action: "reconciled" });
  });

  it("re-signs only on authoritative evidence that nothing was recorded", () => {
    expect(
      decideRegistrationRecovery({ status: "failed", code: "CHAIN_REGISTRATION_ABSENT" }),
    ).toEqual({ action: "resend", reason: "ABSENT" });
    expect(decideRegistrationRecovery({ status: "failed", code: "TX_FAILED" })).toEqual({
      action: "resend",
      reason: "TX_FAILED",
    });
  });

  it("never re-signs while the transaction may be in flight", () => {
    for (const code of ["CHAIN_STATE_MISMATCH", "CHAIN_UNAVAILABLE", "TIMEOUT", "NETWORK", "TX_MISMATCH", "SOMETHING_NEW"]) {
      expect(decideRegistrationRecovery({ status: "failed", code }), code).toEqual({ action: "wait", code });
    }
  });

  it("stops when the session or application can no longer drive the registration", () => {
    for (const code of ["UNAUTHENTICATED", "WALLET_MISMATCH", "NOT_FOUND", "REALM_NOT_CONFIGURED", "CHAIN_REGISTERED"]) {
      expect(decideRegistrationRecovery({ status: "failed", code }), code).toEqual({ action: "stop", code });
    }
  });

  it("explains that a retry reuses the same application", () => {
    expect(registrationResendMessage("ABSENT")).toMatch(/same registration/i);
    expect(registrationResendMessage("TX_FAILED")).toMatch(/same registration/i);
    expect(registrationResendMessage("ABSENT")).toMatch(/reused/i);
    expect(registrationResendMessage("ABSENT")).toMatch(/never be recorded twice/i);
  });
});
