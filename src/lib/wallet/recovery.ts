/**
 * Recovery decisions for an interrupted request submission.
 *
 * The rule: realm state decides, never a transient error. A retry first asks
 * the server to reconcile against the realm; only an AUTHORITATIVE "the
 * request is absent" or "the node holds the transaction as failed" allows a
 * new wallet prompt. Everything uncertain (RPC down, timeout, mismatch,
 * different transaction) keeps the pending state and asks for a later check,
 * so a transaction that may already have landed is never sent twice.
 *
 * The retry call is built from the SAME request id and commitment the server
 * issued. Nothing here creates a commitment or a salt: idempotency comes from
 * re-using the original values.
 */

export interface SubmitCall {
  pkgPath: string;
  func: "SubmitRequest";
  args: [string, string, string];
  caller: string;
}

/**
 * The exact SubmitRequest call a retry may sign. Same id, same service code,
 * same commitment — a duplicate would be rejected by the realm
 * (ERR_DUPLICATE_REQUEST / ERR_DUPLICATE_COMMITMENT), never recorded twice.
 */
export function submitRetryCall(input: {
  id: string;
  serviceCode: string;
  commitment: string;
  realmPath: string;
  caller: string;
}): SubmitCall {
  return {
    pkgPath: input.realmPath,
    func: "SubmitRequest",
    args: [input.id, input.serviceCode, input.commitment],
    caller: input.caller,
  };
}

/** What the server could tell about the confirmation attempt. */
export type RecoveryOutcome =
  | { status: "anchored" }
  | { status: "failed"; code: string };

export type RecoveryDecision =
  /** The realm already holds the request: store nothing new, send nothing. */
  | { action: "reconciled" }
  /** Authoritative evidence the original transaction never landed. */
  | { action: "resend"; reason: "ABSENT" | "TX_FAILED" }
  /** State is uncertain or still settling: preserve pending, never rebroadcast. */
  | { action: "wait"; code: string }
  /** The request cannot be recovered or retried (gone, other wallet, …). */
  | { action: "stop"; code: string };

const WAIT_CODES = new Set([
  "CHAIN_STATE_MISMATCH",
  "CHAIN_UNAVAILABLE",
  "TX_MISMATCH",
  "TX_PENDING",
  "NETWORK",
  "TIMEOUT",
  "SERVICE_UNAVAILABLE",
]);

const STOP_CODES = new Set([
  "NOT_FOUND",
  "UNAUTHENTICATED",
  "WALLET_MISMATCH",
  "WALLET_HEADER_REQUIRED",
  "REALM_NOT_CONFIGURED",
  "ACTION_SUPERSEDED",
  "NOT_ANCHORED",
]);

/**
 * Decides whether a failed confirmation may be retried.
 *
 * Only two codes prove the original transaction does not exist on the realm:
 *   - CHAIN_REQUEST_ABSENT: the realm answered, and it has no request with
 *     this id (reported by the server only after a successful realm read).
 *   - TX_FAILED: the node holds the reported transaction as failed.
 * Every other error, including any unknown code, is "wait".
 */
export function decideAnchorRecovery(outcome: RecoveryOutcome): RecoveryDecision {
  if (outcome.status === "anchored") return { action: "reconciled" };
  const { code } = outcome;
  if (code === "CHAIN_REQUEST_ABSENT") return { action: "resend", reason: "ABSENT" };
  if (code === "TX_FAILED") return { action: "resend", reason: "TX_FAILED" };
  if (STOP_CODES.has(code)) return { action: "stop", code };
  if (WAIT_CODES.has(code)) return { action: "wait", code };
  // Unknown errors are never evidence that nothing was submitted.
  return { action: "wait", code };
}

/**
 * Whether a wallet failure may have broadcast the transaction anyway.
 * Adena's "failed" is a transport/broadcast error after submission may have
 * happened; every other reason is definitive and needs no realm check.
 */
export function walletFailureNeedsVerification(reason: string): boolean {
  return reason === "failed";
}

/** Copy for a recovery that could not establish a safe state. */
export function recoveryWaitMessage(code: string): string {
  switch (code) {
    case "CHAIN_UNAVAILABLE":
    case "TIMEOUT":
    case "NETWORK":
      return "The Gno network couldn't be reached, so CampusFlow can't prove the transaction didn't land. Nothing was sent. Check again in a moment.";
    case "CHAIN_STATE_MISMATCH":
      return "The chain hasn't settled this request yet. It may still be processing, so nothing new was sent. Check again shortly.";
    case "TX_MISMATCH":
      return "The transaction Adena reported isn't the one that recorded this request. Nothing new was sent. Check again before retrying.";
    default:
      return "CampusFlow couldn't verify the on-chain state, so it didn't send anything new. Check again shortly.";
  }
}

// ── Wallet registration (RegisterStudent / RegisterStaff) ───────────────────
/**
 * Recovery for an interrupted registration. The registration has no separate
 * pending-action id: its idempotency key is the application's commitment,
 * which the server issues once and re-issues unchanged on resume. A retry
 * therefore re-signs exactly the call the server described — never a newly
 * built one.
 */
export type RegistrationRecoveryDecision =
  /** The realm already holds the registration: record it, send nothing. */
  | { action: "reconciled" }
  /** The realm (or node) proves the original transaction never landed. */
  | { action: "resend"; reason: "ABSENT" | "TX_FAILED" }
  /** Uncertain or still settling: never re-open the wallet. */
  | { action: "wait"; code: string }
  /** Cannot be recovered from this session (gone, other wallet, …). */
  | { action: "stop"; code: string };

const REGISTRATION_STOP_CODES = new Set([
  ...STOP_CODES,
  "CHAIN_REGISTERED", // already registered off-chain; reload to see the confirmed state
]);

/**
 * Only two answers prove a second signature cannot duplicate the first:
 *   - CHAIN_REGISTRATION_ABSENT: the realm answered after a successful read,
 *     has no account for this wallet, and no transaction hash was reported.
 *     (The server never sends this when a hash was reported, because that
 *     transaction may still be in flight.)
 *   - TX_FAILED: the node holds the reported transaction as failed.
 */
export function decideRegistrationRecovery(
  outcome: { status: "registered" } | { status: "failed"; code: string },
): RegistrationRecoveryDecision {
  if (outcome.status === "registered") return { action: "reconciled" };
  const { code } = outcome;
  if (code === "CHAIN_REGISTRATION_ABSENT") return { action: "resend", reason: "ABSENT" };
  if (code === "TX_FAILED") return { action: "resend", reason: "TX_FAILED" };
  if (REGISTRATION_STOP_CODES.has(code)) return { action: "stop", code };
  return { action: "wait", code };
}

/** Copy for a registration that may safely be signed again. */
export function registrationResendMessage(reason: "ABSENT" | "TX_FAILED"): string {
  return reason === "ABSENT"
    ? "The realm holds no registration for this wallet, so nothing was recorded. You can sign the same registration again — the application and commitment are reused, so it can never be recorded twice."
    : "The registration transaction failed on chain, so nothing was written. You can sign the same registration again with the same application and commitment.";
}

/** Copy for a request that can no longer be retried from this page. */
export function recoveryStopMessage(code: string): string {
  switch (code) {
    case "NOT_FOUND":
      return "This request no longer exists. Reload your requests list.";
    case "UNAUTHENTICATED":
    case "WALLET_MISMATCH":
    case "WALLET_HEADER_REQUIRED":
      return "Your session or wallet changed. Sign in again to recover this request.";
    case "REALM_NOT_CONFIGURED":
      return "The CampusFlow realm isn't configured on this server. Contact an administrator.";
    case "ACTION_SUPERSEDED":
      return "The request changed on-chain before this transaction confirmed. Open it to review its current state.";
    default:
      return "This request can't be recovered from here.";
  }
}
