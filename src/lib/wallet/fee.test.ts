import { afterEach, describe, expect, it } from "vitest";
import {
  configuredGasLimits,
  feeFor,
  feeUnavailableMessage,
  GAS_SAFETY_MARGIN,
  gasLimitFor,
  gasPriceFromErrorBody,
  MEASURED_GAS,
  MEASURED_STORAGE_BYTES,
  signableFee,
  storageDepositFor,
  type GasPrice,
} from "./fee";

/**
 * Gas configuration and fee construction.
 *
 * The numbers in MEASURED_GAS are local gnodev measurements documented in
 * docs/GNO_FUNCTION_REFERENCE.md §5. These tests pin the two invariants that
 * matter operationally: a measured call always gets MORE than its measured
 * usage, and an unmeasured call never gets a made-up number.
 */

const price = (amount = 1, gas = 1): GasPrice => ({ amount, denom: "ugnot", gas });
const NO_OVERRIDES = {};

const UNMEASURED = [
  "RequestInformation",
  "RejectRequest",
  "ResubmitRequest",
  "CancelRequest",
  "AssignRequest",
  "UnassignRequest",
];

describe("gas limits per function", () => {
  it("gives every measured function its own limit with the 30% safety margin", () => {
    for (const [func, measured] of Object.entries(MEASURED_GAS)) {
      const limit = gasLimitFor(func, NO_OVERRIDES);
      expect(limit.known, func).toBe(true);
      if (!limit.known) continue;
      expect(limit.source, func).toBe("MEASURED");
      expect(limit.gasWanted, func).toBe(Math.ceil(measured * (1 + GAS_SAFETY_MARGIN)));
      // Strictly above the measured usage, never the old universal 1,000,000.
      expect(limit.gasWanted, func).toBeGreaterThan(measured);
      expect(limit.gasWanted, func).toBeGreaterThan(1_000_000);
    }
  });

  it("does not use one limit for every function", () => {
    const limits = Object.keys(MEASURED_GAS).map((f) => {
      const limit = gasLimitFor(f, NO_OVERRIDES);
      return limit.known ? limit.gasWanted : 0;
    });
    expect(new Set(limits).size).toBe(limits.length);
  });

  it("never invents a limit for an unmeasured function", () => {
    for (const func of UNMEASURED) {
      expect(gasLimitFor(func, NO_OVERRIDES), func).toEqual({ known: false, reason: "UNMEASURED" });
      const fee = feeFor(func, price(), NO_OVERRIDES);
      expect(fee.known, func).toBe(false);
      if (!fee.known) expect(fee.reason, func).toBe("GAS_LIMIT_UNAVAILABLE");
    }
  });

  it("accepts an explicitly configured limit for an unmeasured function", () => {
    const overrides = { RejectRequest: 15_000_000 };
    expect(gasLimitFor("RejectRequest", overrides)).toEqual({
      known: true, gasWanted: 15_000_000, source: "CONFIGURED",
    });
  });

  it("refuses a configured limit below the measured usage", () => {
    const measured = MEASURED_GAS.SubmitRequest;
    const limit = gasLimitFor("SubmitRequest", { SubmitRequest: measured - 1 });
    expect(limit.known).toBe(true);
    if (limit.known) {
      expect(limit.source).toBe("MEASURED");
      expect(limit.gasWanted).toBeGreaterThan(measured);
    }
  });

  it("reads explicit limits from the public env configuration", () => {
    const previous = process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS;
    process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS = '{"RejectRequest":15000000,"Nope":"bad"}';
    try {
      expect(configuredGasLimits()).toEqual({ RejectRequest: 15_000_000 });
      expect(gasLimitFor("RejectRequest")).toMatchObject({ known: true, gasWanted: 15_000_000 });
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS;
      else process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS = previous;
    }
  });
});

describe("fees", () => {
  it("computes the fee from the limit and the chain's own gas price", () => {
    const fee = feeFor("SubmitRequest", price(1, 1), NO_OVERRIDES);
    expect(fee.known).toBe(true);
    if (!fee.known) return;
    expect(fee.gasWanted).toBe(gasLimitFor("SubmitRequest", NO_OVERRIDES).known
      ? Math.ceil(MEASURED_GAS.SubmitRequest * 1.3)
      : 0);
    expect(fee.gasFee).toBe(fee.gasWanted); // 1 ugnot per gas
    expect(fee.denom).toBe("ugnot");
  });

  it("ceilings a fractional gas price instead of underpaying", () => {
    // 0.5 ugnot per gas → a fee that is never below the exact product.
    const fee = feeFor("CreateDepartment", { amount: 1, denom: "ugnot", gas: 2 }, NO_OVERRIDES);
    expect(fee.known).toBe(true);
    if (fee.known) expect(fee.gasFee).toBe(Math.ceil(fee.gasWanted / 2));
  });

  it("refuses to build a transaction when the gas price is unavailable", () => {
    for (const gasPrice of [null, undefined, price(0, 1), price(1, 0), { ...price(), denom: "" }]) {
      const fee = feeFor("SubmitRequest", gasPrice as GasPrice | null | undefined, NO_OVERRIDES);
      expect(fee.known).toBe(false);
      if (!fee.known) expect(fee.reason).toBe("GAS_PRICE_UNAVAILABLE");
      const signable = signableFee(fee);
      expect(signable.ok).toBe(false);
      if (!signable.ok) expect(signable.message).toMatch(/gas price/i);
    }
  });

  it("does not fall back to a 1 ugnot fee", () => {
    const fee = feeFor("SubmitRequest", null, NO_OVERRIDES);
    expect(fee).not.toHaveProperty("gasFee");
    expect(fee).not.toHaveProperty("gasWanted");
    expect(JSON.stringify(fee)).not.toContain('"gasFee":1');
  });

  it("refuses to sign an unmeasured function even when the gas price is known", () => {
    const signable = signableFee(feeFor("RejectRequest", price(), NO_OVERRIDES));
    expect(signable.ok).toBe(false);
    if (!signable.ok) expect(signable.message).toContain("RejectRequest");
  });

  it("exposes only signable numbers when the fee is known", () => {
    const signable = signableFee(feeFor("SubmitRequest", price(2, 1), NO_OVERRIDES));
    expect(signable.ok).toBe(true);
    if (signable.ok) {
      expect(signable.gasWanted).toBeGreaterThan(0);
      expect(signable.gasFee).toBeGreaterThan(0);
    }
  });

  it("explains both kinds of unavailable fee", () => {
    expect(feeUnavailableMessage({ known: false, functionName: "RejectRequest", reason: "GAS_LIMIT_UNAVAILABLE" })).toMatch(/RejectRequest/);
    expect(feeUnavailableMessage({ known: false, functionName: "SubmitRequest", reason: "GAS_PRICE_UNAVAILABLE" })).toMatch(/gas price/i);
  });

  it("reads a gas price attached to an error body, rejecting malformed values", () => {
    expect(gasPriceFromErrorBody({ error: { code: "CHAIN_REQUEST_ABSENT" }, gasPrice: price(1, 1) })).toEqual(price(1, 1));
    expect(gasPriceFromErrorBody({ gasPrice: { amount: 0, denom: "ugnot", gas: 1 } })).toBeNull();
    expect(gasPriceFromErrorBody({ gasPrice: "1" })).toBeNull();
    expect(gasPriceFromErrorBody(null)).toBeNull();
  });
});

describe("storage deposit", () => {
  it("is never mixed into the gas fee", () => {
    const fee = feeFor("SubmitRequest", price(1, 1), NO_OVERRIDES);
    expect(fee).not.toHaveProperty("deposit");
    expect(fee).not.toHaveProperty("storage");
    expect(fee).not.toHaveProperty("bytes");
  });

  it("is computed separately from the measured bytes", () => {
    const deposit = storageDepositFor("SubmitRequest", 100);
    expect(deposit).toEqual({
      bytes: MEASURED_STORAGE_BYTES.SubmitRequest,
      pricePerByte: 100,
      denom: "ugnot",
      deposit: MEASURED_STORAGE_BYTES.SubmitRequest * 100,
    });
    // Changing the storage price never changes the gas fee.
    const fee = feeFor("SubmitRequest", price(1, 1), NO_OVERRIDES);
    const other = storageDepositFor("SubmitRequest", 500);
    expect(fee.known).toBe(true);
    expect(other?.deposit).not.toBe(deposit?.deposit);
  });

  it("returns null for unmeasured functions or an invalid storage price", () => {
    expect(storageDepositFor("RejectRequest", 100)).toBeNull();
    expect(storageDepositFor("SubmitRequest", 0)).toBeNull();
  });
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_CAMPUSFLOW_GAS_LIMITS;
});
