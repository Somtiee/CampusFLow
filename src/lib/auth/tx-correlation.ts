import { normalizeTxHash, RealmUnavailableError, type ChainAuditEntry } from "@/lib/gno/realm-reader";
import type { AuthDeps } from "./handler-kit";

/**
 * Transaction ↔ audit-entry correlation (I1, D2; docs/TRANSACTION_INTEGRITY.md).
 *
 * A transaction hash is attached to a realm audit entry only when the NODE
 * shows that this transaction wrote that entry:
 *
 *   1. genuine hash        — 32 bytes, found on the node (`tx` / block query)
 *   2. inclusion           — in a block, at the entry's height
 *   3. success             — the deliver result has no error
 *   4. correct realm       — the CampusFlowAudit event's pkg_path is this realm
 *   5–8. request, action, signer (actor), commitment and resulting entry —
 *        the event's seq names the entry; the entry itself (read from the
 *        realm) carries subject, action, actor and commitment, which callers
 *        have already matched against what was prepared.
 *
 * The server locates the hash itself (block at entry.height). A hash the
 * browser reports is only compared with it: if it names a different
 * transaction the confirmation is refused and nothing is attached. If the
 * node can't be asked, the entry is confirmed from realm state and the hash
 * stays null (UNRECONCILED) until a later read locates it. A hash is never
 * invented and never attached to "the newest entry".
 */
export type TxCorrelation =
  | { status: "MATCHED"; hash: string }
  | { status: "UNRECONCILED"; hash: null }
  | { status: "MISMATCH"; hash: null; reason: "MALFORMED" | "DIFFERENT_TX" | "NOT_THIS_ENTRY" | "TX_FAILED" };

export async function locateEntryTx(
  deps: AuthDeps,
  entry: Pick<ChainAuditEntry, "seq" | "height"> & { hash?: string },
): Promise<string | null> {
  if (!deps.realm) return null;
  try {
    return await deps.realm.findAuditTx(entry.seq, entry.height, entry.hash || undefined);
  } catch (error) {
    if (error instanceof RealmUnavailableError) return null;
    throw error;
  }
}

export async function correlateEntryTx(
  deps: AuthDeps,
  entry: ChainAuditEntry,
  reported: string | null | undefined,
): Promise<TxCorrelation> {
  const located = await locateEntryTx(deps, entry);
  if (reported === null || reported === undefined || reported === "") {
    return located ? { status: "MATCHED", hash: located } : { status: "UNRECONCILED", hash: null };
  }
  const claimed = normalizeTxHash(reported);
  if (!claimed) return { status: "MISMATCH", hash: null, reason: "MALFORMED" };
  if (located) {
    return claimed === located
      ? { status: "MATCHED", hash: located }
      : { status: "MISMATCH", hash: null, reason: "DIFFERENT_TX" };
  }
  // The block scan found nothing (or the node couldn't answer it): ask the
  // node about the reported hash directly.
  let lookup;
  try {
    lookup = await deps.realm!.getTx(claimed);
  } catch (error) {
    if (error instanceof RealmUnavailableError) return { status: "UNRECONCILED", hash: null };
    throw error;
  }
  if (!lookup.found) return { status: "UNRECONCILED", hash: null };
  if (!lookup.ok) return { status: "MISMATCH", hash: null, reason: "TX_FAILED" };
  const proves = lookup.events.some(
    (ev) =>
      ev.seq === entry.seq && ev.hash === entry.hash && ev.subject === entry.subject &&
      ev.action === entry.action && ev.actor === entry.actor && ev.commitment === entry.commitment &&
      (entry.target === "" || ev.target === entry.target),
  );
  return proves ? { status: "MATCHED", hash: claimed } : { status: "MISMATCH", hash: null, reason: "NOT_THIS_ENTRY" };
}

/**
 * When the realm does NOT show the expected entry, a reported hash can still
 * tell the user why:
 *   - "FAILED"      the node holds that transaction as failed (nothing was written)
 *   - "CONFIRMED"   the node holds it as successful, yet the expected entry is
 *                   absent — inconsistent, so it must never be re-sent
 *   - "UNKNOWN"     the node doesn't know it: still pending, never broadcast,
 *                   or not this realm
 *   - "UNAVAILABLE" the node couldn't be asked; this is NOT proof of absence
 * Never used to confirm anything.
 */
export type ReportedTxOutcome = "FAILED" | "CONFIRMED" | "UNKNOWN" | "UNAVAILABLE";

export async function reportedTxOutcome(
  deps: AuthDeps,
  reported: string | null | undefined,
): Promise<ReportedTxOutcome> {
  const claimed = normalizeTxHash(reported);
  if (!claimed || !deps.realm) return "UNKNOWN";
  try {
    const lookup = await deps.realm.getTx(claimed);
    if (!lookup.found) return "UNKNOWN";
    return lookup.ok ? "CONFIRMED" : "FAILED";
  } catch (error) {
    if (error instanceof RealmUnavailableError) return "UNAVAILABLE";
    throw error;
  }
}

/** Maps a refused correlation to the API error the client sees. */
export const TX_MISMATCH_CODE = "TX_MISMATCH" as const;
