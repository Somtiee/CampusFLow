import { describe, expect, it } from "vitest";
import { FakeRealm } from "@/test/fake-realm";
import type { AuthDeps } from "./handler-kit";
import { correlateEntryTx, locateEntryTx, reportedTxOutcome } from "./tx-correlation";

/**
 * Transaction ↔ audit-entry correlation.
 *
 * The node is the authority: a hash is accepted only when the transaction's
 * own deliver result proves it wrote exactly this audit entry (sequence,
 * audit hash, subject, action, actor, commitment, target). A browser-reported
 * hash naming another transaction is refused; an unreadable or unknown hash
 * never proves failure.
 */

function depsWith(realm: FakeRealm): AuthDeps {
  return { realm } as unknown as AuthDeps;
}

function seeded() {
  const realm = new FakeRealm("onyx-1");
  // The bootstrap entry is the first audit entry, written by one transaction.
  realm.bootstrapInstitutionAdmin("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
  return realm;
}

describe("locateEntryTx", () => {
  it("finds the transaction whose event matches the entry's sequence and audit hash", async () => {
    const realm = seeded();
    const audit = (await realm.getAuditEntry(1))!;
    const hash = await locateEntryTx(depsWith(realm), { seq: audit.seq, height: audit.height, hash: audit.hash });
    expect(hash).toBe(realm.txHashOf(1));
    // A different expected audit hash is not this entry.
    expect(await locateEntryTx(depsWith(realm), { seq: 1, height: audit.height, hash: "f".repeat(64) })).toBeNull();
    // A different block height is not this entry.
    expect(await locateEntryTx(depsWith(realm), { seq: 1, height: audit.height + 1, hash: audit.hash })).toBeNull();
  });

  it("returns null when the node cannot index transactions (not proof of anything)", async () => {
    const realm = seeded();
    realm.txIndexAvailable = false;
    const audit = (await realm.getAuditEntry(1))!;
    expect(await locateEntryTx(depsWith(realm), { seq: audit.seq, height: audit.height, hash: audit.hash })).toBeNull();
  });
});

describe("correlateEntryTx", () => {
  it("accepts the node-located hash and refuses a browser-reported different hash", async () => {
    const realm = seeded();
    const entry = (await realm.getAuditEntry(1))!;
    const genuine = realm.txHashOf(1);
    const other = realm.failedTx();

    expect(await correlateEntryTx(depsWith(realm), entry, genuine)).toEqual({ status: "MATCHED", hash: genuine });
    expect(await correlateEntryTx(depsWith(realm), entry, undefined)).toEqual({ status: "MATCHED", hash: genuine });
    expect(await correlateEntryTx(depsWith(realm), entry, other)).toEqual({ status: "MISMATCH", hash: null, reason: "DIFFERENT_TX" });
    expect(await correlateEntryTx(depsWith(realm), entry, "not-a-hash")).toEqual({ status: "MISMATCH", hash: null, reason: "MALFORMED" });
  });

  it("leaves the hash unreconciled when the node index is unavailable", async () => {
    const realm = seeded();
    const entry = (await realm.getAuditEntry(1))!;
    const genuine = realm.txHashOf(1);

    realm.txIndexAvailable = false;
    expect(await correlateEntryTx(depsWith(realm), entry, undefined)).toEqual({ status: "UNRECONCILED", hash: null });
    // With the index off, getTx answers "not found" too: nothing is claimed.
    expect(await correlateEntryTx(depsWith(realm), entry, genuine)).toEqual({ status: "UNRECONCILED", hash: null });
  });

  it("refuses a hash that the node holds as failed", async () => {
    const realm = seeded();
    const entry = (await realm.getAuditEntry(1))!;
    const failed = realm.failedTx();
    // Make the block scan miss so the reported hash is checked directly.
    realm.findAuditTx = async () => null;
    expect(await correlateEntryTx(depsWith(realm), entry, failed)).toEqual({ status: "MISMATCH", hash: null, reason: "TX_FAILED" });
  });

  it("proves an entry directly from the transaction's event when the block scan missed it", async () => {
    const realm = seeded();
    const entry = (await realm.getAuditEntry(1))!;
    const genuine = realm.txHashOf(1);
    realm.findAuditTx = async () => null;
    // Only the transaction that wrote this exact entry is accepted.
    expect(await correlateEntryTx(depsWith(realm), entry, genuine)).toEqual({ status: "MATCHED", hash: genuine });
    // A successful transaction whose event is for another entry is not proof.
    realm.bootstrapInstitutionAdmin("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf6");
    const otherTx = realm.txHashOf(2);
    expect(await correlateEntryTx(depsWith(realm), entry, otherTx)).toEqual({
      status: "MISMATCH", hash: null, reason: "NOT_THIS_ENTRY",
    });
  });
});

describe("reportedTxOutcome", () => {
  it("distinguishes a failed transaction, a successful stranger, and an unknown hash", async () => {
    const realm = seeded();
    expect(await reportedTxOutcome(depsWith(realm), realm.failedTx())).toBe("FAILED");
    expect(await reportedTxOutcome(depsWith(realm), realm.txHashOf(1))).toBe("CONFIRMED");
    expect(await reportedTxOutcome(depsWith(realm), "a".repeat(64))).toBe("UNKNOWN");
    expect(await reportedTxOutcome(depsWith(realm), undefined)).toBe("UNKNOWN");
  });

  it("never turns an unreadable node into proof of failure", async () => {
    const realm = seeded();
    const hash = realm.txHashOf(1);
    realm.available = false;
    expect(await reportedTxOutcome(depsWith(realm), hash)).toBe("UNAVAILABLE");
  });
});
