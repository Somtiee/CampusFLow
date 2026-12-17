/**
 * Function-specific gas configuration and fee construction for CampusFlow's
 * realm transactions.
 *
 * A single fixed gas limit is wrong: the measured realm calls range from
 * ~7.8M to ~13.2M gas (docs/GNO_FUNCTION_REFERENCE.md §5). Each function gets
 * its own limit, derived from its own measurement plus GAS_SAFETY_MARGIN.
 *
 * Sources of the numbers below
 * ----------------------------
 * MEASURED_GAS and MEASURED_STORAGE_BYTES are copied from
 * docs/GNO_FUNCTION_REFERENCE.md §5 "Measured gas and storage". They were
 * measured during Prompt 03 on a local gnodev node built from the Onyx code
 * line (chain/mainnet @ a3eb40f) with signed `gnokey maketx call` transactions.
 * They are LOCAL measurements, not Onyx values: re-measure on the target
 * network with `-simulate only` before relying on them there.
 *
 * Functions without a documented measurement deliberately have NO default.
 * `gasLimitFor` returns "unmeasured" and `feeFor` returns an unavailable fee,
 * so no guessed number is ever signed. An operator who has simulated one can
 * configure it explicitly through NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS, e.g.
 *   NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS={"RejectRequest":15000000}
 * (the value is the gas LIMIT, not the measured usage).
 *
 * Gas price, gas limit and total fee are kept separate:
 *   - gas limit  : how much execution the call may use (per function)
 *   - gas price  : the network's minimum price per gas unit
 *   - total fee  : gas limit × gas price, the maximum Adena may charge
 * A storage deposit is a different charge and is never folded into the fee;
 * see storageDepositFor below.
 *
 * There is no CampusFlow fee and no hardcoded universal amount. When the gas
 * price cannot be read, no transaction is built: a guessed 1 ugnot fee is
 * exactly the defect this module removes.
 */

export interface GasPrice {
  amount: number;
  denom: string;
  gas: number;
}

/** Safety margin above the measured usage for a successful call. */
export const GAS_SAFETY_MARGIN = 0.3;

/**
 * Local gnodev measurements (docs/GNO_FUNCTION_REFERENCE.md §5). These are
 * gas USED by successful signed transactions, not gas limits.
 */
export const MEASURED_GAS = {
  CreateDepartment: 7_791_892,
  CreateService: 8_950_932,
  RegisterStudent: 9_644_224,
  RegisterStaff: 10_308_993,
  VerifyStudent: 10_154_843,
  GrantServiceOfficer: 11_077_111,
  SubmitRequest: 13_195_434,
  StartReview: 10_514_627,
  ApproveRequest: 11_747_690,
  MarkReadyForCollection: 11_099_201,
  CompleteRequest: 11_171_628,
} as const;

/** Bytes added by the same measured calls (storage deposit basis, §5). */
export const MEASURED_STORAGE_BYTES = {
  CreateDepartment: 5_909,
  CreateService: 6_000,
  RegisterStudent: 8_691,
  RegisterStaff: 9_722,
  VerifyStudent: 3_696,
  GrantServiceOfficer: 3_750,
  SubmitRequest: 10_726,
  StartReview: 3_666,
  ApproveRequest: 3_698,
  MarkReadyForCollection: 3_662,
  CompleteRequest: 3_646,
} as const;

export type MeasuredFunction = keyof typeof MEASURED_GAS;

export type GasLimitOverrides = Readonly<Record<string, number>>;

export type GasLimit =
  | { known: true; gasWanted: number; source: "MEASURED" | "CONFIGURED"; measured?: number }
  | { known: false; reason: "UNMEASURED" };

let overridesCache: { raw: string | undefined; value: GasLimitOverrides } | null = null;

/**
 * Explicit gas-limit overrides for functions the realm documentation does not
 * measure yet. Read once per build/runtime from the public env var. Invalid
 * entries are ignored rather than guessed at.
 */
export function configuredGasLimits(): GasLimitOverrides {
  // Static member access so Next inlines the public value into the browser
  // bundle; a computed process.env[key] lookup is not replaced.
  const raw = process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS;
  if (overridesCache && overridesCache.raw === raw) return overridesCache.value;
  const value: Record<string, number> = {};
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [name, limit] of Object.entries(parsed as Record<string, unknown>)) {
          if (isPositiveInteger(limit)) value[name] = limit;
        }
      }
    } catch {
      // A malformed override list configures nothing.
    }
  }
  overridesCache = { raw, value };
  return value;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * The gas limit for one realm function.
 *
 * - measured: ceil(measured × (1 + GAS_SAFETY_MARGIN))
 * - unmeasured: only an explicit override counts; otherwise "unmeasured"
 * - an override below the measured usage is refused (it would be out of gas)
 */
export function gasLimitFor(func: string, overrides: GasLimitOverrides = configuredGasLimits()): GasLimit {
  const measured = (MEASURED_GAS as Record<string, number | undefined>)[func];
  const override = overrides[func];

  if (measured !== undefined) {
    if (override !== undefined && override >= measured) {
      return { known: true, gasWanted: override, source: "CONFIGURED", measured };
    }
    return {
      known: true,
      gasWanted: Math.ceil(measured * (1 + GAS_SAFETY_MARGIN)),
      source: "MEASURED",
      measured,
    };
  }

  if (override !== undefined) return { known: true, gasWanted: override, source: "CONFIGURED" };
  return { known: false, reason: "UNMEASURED" };
}

export type FeeUnavailableReason = "GAS_LIMIT_UNAVAILABLE" | "GAS_PRICE_UNAVAILABLE";

export type Fee =
  | {
      known: true;
      functionName: string;
      gasWanted: number;
      gasFee: number;
      denom: string;
      gasLimitSource: "MEASURED" | "CONFIGURED";
    }
  | { known: false; functionName: string; reason: FeeUnavailableReason };

function usableGasPrice(gasPrice: GasPrice | null | undefined): gasPrice is GasPrice {
  return Boolean(
    gasPrice &&
      Number.isFinite(gasPrice.amount) &&
      gasPrice.amount > 0 &&
      Number.isSafeInteger(gasPrice.gas) &&
      gasPrice.gas > 0 &&
      typeof gasPrice.denom === "string" &&
      gasPrice.denom.length > 0,
  );
}

/**
 * The fee for one function-specific call. Never returns a placeholder fee:
 * an unmeasured limit or an unreadable gas price yields `known: false`, and
 * callers must refuse to open the wallet.
 */
export function feeFor(
  func: string,
  gasPrice: GasPrice | null | undefined,
  overrides: GasLimitOverrides = configuredGasLimits(),
): Fee {
  const limit = gasLimitFor(func, overrides);
  if (!limit.known) return { known: false, functionName: func, reason: "GAS_LIMIT_UNAVAILABLE" };
  if (!usableGasPrice(gasPrice)) return { known: false, functionName: func, reason: "GAS_PRICE_UNAVAILABLE" };
  // Ceiling: the fee Adena is authorised to charge must never be short.
  const gasFee = Math.ceil((gasPrice.amount * limit.gasWanted) / gasPrice.gas);
  return {
    known: true,
    functionName: func,
    gasWanted: limit.gasWanted,
    gasFee,
    denom: gasPrice.denom,
    gasLimitSource: limit.source,
  };
}

export type SignableFee =
  | { ok: true; gasWanted: number; gasFee: number }
  | { ok: false; message: string };

/**
 * The single guard every wallet call goes through. `ok: false` means: do NOT
 * call wallet.doContract — there is no safe fee to sign.
 */
export function signableFee(fee: Fee): SignableFee {
  if (fee.known) return { ok: true, gasWanted: fee.gasWanted, gasFee: fee.gasFee };
  return { ok: false, message: feeUnavailableMessage(fee) };
}

/** User-facing copy for a fee that must not be signed. */
export function feeUnavailableMessage(fee: Extract<Fee, { known: false }>): string {
  if (fee.reason === "GAS_PRICE_UNAVAILABLE") {
    return "The network's gas price couldn't be read, so CampusFlow won't build a transaction with a guessed fee. Nothing was sent. Try again when the Gno network is reachable.";
  }
  return `No verified gas limit is configured for ${fee.functionName}, so CampusFlow won't guess one. Nothing was sent. An administrator must measure it (gnokey -simulate only) and set NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS.`;
}

/**
 * Reads a gas price the server attached to an error body (it does so when the
 * realm has authoritatively confirmed a request is absent). Anything malformed
 * yields null, which keeps the fee unavailable rather than guessed.
 */
export function gasPriceFromErrorBody(body: unknown): GasPrice | null {
  if (!body || typeof body !== "object") return null;
  const candidate = (body as { gasPrice?: unknown }).gasPrice;
  if (!candidate || typeof candidate !== "object") return null;
  const { amount, denom, gas } = candidate as { amount?: unknown; denom?: unknown; gas?: unknown };
  if (typeof amount !== "number" || typeof denom !== "string" || typeof gas !== "number") return null;
  const value = { amount, denom, gas };
  return usableGasPrice(value) ? value : null;
}

/**
 * Refundable storage deposit for new bytes, kept separate from the gas fee.
 * The deposit is NOT part of Fee and must never be added to gasFee. Empty
 * `max_deposit` (what CampusFlow sends) lets the chain charge its cap; this
 * helper only estimates what that deposit will be at a given storage price.
 */
export interface StorageDeposit {
  bytes: number;
  pricePerByte: number;
  denom: string;
  deposit: number;
}

export function storageDepositFor(
  func: string,
  pricePerByte: number,
  denom = "ugnot",
): StorageDeposit | null {
  const bytes = (MEASURED_STORAGE_BYTES as Record<string, number | undefined>)[func];
  if (bytes === undefined) return null;
  if (!Number.isFinite(pricePerByte) || pricePerByte <= 0) return null;
  return { bytes, pricePerByte, denom, deposit: Math.ceil(bytes * pricePerByte) };
}
