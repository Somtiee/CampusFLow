/**
 * Error codes returned by CampusFlow auth/onboarding APIs, with copy the UI
 * can show. Shared by server (responses) and client (presentation).
 */
export const API_ERRORS = {
  BAD_ORIGIN: "This request didn't come from CampusFlow. Reload the page and try again.",
  INVALID_REQUEST: "The request was incomplete or malformed.",
  INVALID_ADDRESS: "That isn't a valid Gno address.",
  WRONG_CHAIN: "Your wallet is on a different network. Switch networks and try again.",
  RATE_LIMITED: "Too many attempts. Wait a few minutes and try again.",
  CHALLENGE_NOT_FOUND: "This sign-in request has expired. Start again.",
  CHALLENGE_EXPIRED: "This sign-in request has expired. Start again.",
  CHALLENGE_CONSUMED: "This sign-in request was already used. Start again.",
  DOMAIN_MISMATCH: "This sign-in request was issued for a different site.",
  CHAIN_MISMATCH: "This sign-in request was issued for a different network.",
  INVALID_SIGNATURE: "The wallet signature couldn't be verified.",
  MALFORMED_PROOF: "The wallet returned an unexpected response.",
  UNAUTHENTICATED: "Your session has ended. Sign in again.",
  FORBIDDEN: "Your account doesn't have access to this action.",
  ACCOUNT_INACTIVE: "This account is suspended.",
  ALREADY_AFFILIATED: "This wallet already has institutional access.",
  REQUEST_ALREADY_OPEN: "You already have a verification request under review.",
  EMAIL_DOMAIN_NOT_ALLOWED: "Use your institutional email address.",
  SERVICE_UNAVAILABLE: "CampusFlow's identity service isn't available right now.",
  NOT_CONFIGURED: "CampusFlow's identity service hasn't been configured on this server yet.",
  BAD_CONTENT_TYPE: "The request was sent in an unexpected format.",
  WALLET_MISMATCH: "Your wallet account changed. Sign in again with the account you want to use.",
  NOT_FOUND: "That record doesn't exist or isn't available to you.",
  SELF_ACTION: "You can't review or approve your own application.",
  OUT_OF_SCOPE: "That belongs to another department.",
  ALREADY_DECIDED: "This application has already been decided.",
  CHAIN_REGISTERED: "This application is registered on-chain. Withdraw it from your wallet first.",
  REALM_NOT_CONFIGURED: "CampusFlow's on-chain registry isn't configured on this server yet.",
  CHAIN_UNAVAILABLE: "The Gno network couldn't be reached. Try again shortly.",
  CHAIN_STATE_MISMATCH: "The on-chain record doesn't match yet. Wait for the transaction to confirm and try again.",
  CHAIN_REQUEST_ABSENT: "The realm doesn't hold this request yet. It can be registered safely; the same id and commitment are reused.",
  CHAIN_REGISTRATION_ABSENT: "The realm holds no registration for this wallet. It can be registered safely; the same application and commitment are reused.",
  NOT_REGISTERED_ON_CHAIN: "This application hasn't been registered on-chain yet.",
  FILE_TOO_LARGE: "That file is too large.",
  UNSUPPORTED_FILE_TYPE: "Upload a PDF, JPEG, PNG or WebP file.",
  NOT_CANCELLABLE: "This request can no longer be cancelled.",
  NOT_RESUBMITTABLE: "This request isn't open to resubmission.",
  DUPLICATE: "That request already exists.",
  UNKNOWN_SERVICE: "That service isn't available.",
  DOCUMENT_NOT_FOUND: "One of the documents you attached isn't available.",
  DOCUMENT_IN_USE: "That document is already attached to another request.",
  DOCUMENT_MISMATCH: "That document isn't evidence for this service's configured requirements.",
  DOCUMENT_COMMITTED: "This document is part of a confirmed request and can no longer be removed.",
  REQUIRED_DOCUMENTS_MISSING: "Upload the documents this service requires before submitting.",
  NOT_ASSIGNEE: "This request is assigned to another officer.",
  INVALID_TRANSITION: "That action isn't available for this request's current status.",
  TERMINAL_STATE: "This request is closed and can't change any more.",
  NOT_ANCHORED: "This request hasn't been registered on-chain yet, so it can't be processed.",
  ACTION_SUPERSEDED: "The request changed on-chain before your transaction was confirmed. Review its new status.",
  INVALID_ASSIGNEE: "That wallet isn't an active service officer of this request's department.",
  TX_MISMATCH: "That transaction isn't the one that recorded this change on the realm, so it wasn't accepted.",
  TX_FAILED: "The transaction failed on chain. Nothing changed.",
  WALLET_HEADER_REQUIRED: "This request didn't say which wallet is connected. Reload the page and try again.",
  // Administration management (Prompt 05)
  WRONG_CATEGORY: "That account registered through a different pathway and can't hold this role.",
  INVALID_STATE: "That account isn't in a state where this action is allowed.",
  ROLE_IN_USE: "That account already holds a role. Revoke it before granting another.",
  UNKNOWN_DEPARTMENT: "That department doesn't exist on the realm yet.",
  DEPARTMENT_INACTIVE: "That department is inactive.",
  INVALID_ROLE_CHANGE: "That role change isn't allowed from the account's current role.",
  LAST_ADMIN: "You can't remove the last active institution administrator. Add another administrator first.",
  CODE_EXISTS: "That code already exists. Choose a different code.",
  CODE_INVALID: "Use 2–32 characters: A–Z, 0–9 and underscores, starting with a letter.",
  SERVICE_EXISTS: "A service with that code already exists.",
  DEPARTMENT_MISMATCH: "That service code already belongs to another department.",
} as const;

export type ApiErrorCode = keyof typeof API_ERRORS;

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; fields?: Record<string, string> };
}

export function apiError(code: ApiErrorCode, fields?: Record<string, string>): ApiErrorBody {
  return { error: { code, message: API_ERRORS[code], ...(fields ? { fields } : {}) } };
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as ApiErrorBody).error?.code === "string"
  );
}
