import { RealmUnavailableError, type ChainAuditEntry, type ChainRequest } from "@/lib/gno/realm-reader";
import type { AuthDeps } from "./handler-kit";
import { flushOutbox } from "./notifications";
import { locateEntryTx } from "./tx-correlation";

/**
 * Projects the realm's state of one request into the private database.
 *
 * The realm is the authority for status, assignee and commitment. This reads
 * GetRequest + GetRequestHistory (never anything the browser says) and hands
 * the new audit entries to cf_staff_apply_chain, which records them as
 * on-chain activity and confirms the matching prepared staff or owner
 * transaction. Each entry carries the transaction hash the server located on
 * the node for that exact entry (tx-correlation.ts), or null. `verified` lets
 * a caller pass a hash it already proved for one sequence number.
 */
export type SyncResult =
  | { ok: true; chain: ChainRequest | null; history: ChainAuditEntry[]; matched: string[]; ownerMatched: string[] }
  | { ok: false; reason: "CHAIN_UNAVAILABLE" };

const PAGE = 50; // realm mustPage limit

export async function readFullHistory(deps: AuthDeps, id: string): Promise<ChainAuditEntry[]> {
  const out: ChainAuditEntry[] = [];
  for (let offset = 0; offset < 2000; offset += PAGE) {
    const page = await deps.realm!.getRequestHistory(id, offset, PAGE);
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

export async function syncRequestFromChain(
  deps: AuthDeps,
  id: string,
  knownSeq: number | null,
  verified: ReadonlyMap<number, string> = new Map(),
): Promise<SyncResult> {
  if (!deps.realm) return { ok: true, chain: null, history: [], matched: [], ownerMatched: [] };
  try {
    const chain = await deps.realm.getRequest(id);
    if (!chain) return { ok: true, chain: null, history: [], matched: [], ownerMatched: [] };
    const history = await readFullHistory(deps, id);
    let matched: string[] = [];
    let ownerMatched: string[] = [];
    if (chain.updatedSeq > (knownSeq ?? 0)) {
      const fresh = history.filter((e) => e.seq > (knownSeq ?? 0));
      const entries = [];
      for (const e of fresh) {
        const tx = verified.get(e.seq) ?? (await locateEntryTx(deps, e));
        entries.push({
          seq: e.seq, action: e.action, from: e.from, to: e.to, actor: e.actor,
          commitment: e.commitment, height: e.height, target: e.target, tx,
        });
      }
      const res = await deps.store.staffApplyChain({
        id, status: chain.status, assignee: chain.assignee, updatedSeq: chain.updatedSeq, entries,
      });
      if (res.ok) {
        matched = res.matched;
        ownerMatched = res.owner_matched;
        if (res.applied > 0) {
          // A projected on-chain transition (including a late confirmation of
          // a superseded action) wrote outbox rows atomically with the
          // request/message changes. Deliver them now; failures stay in the
          // outbox as FAILED for the next flush.
          await flushOutbox(deps).catch(() => undefined);
        }
      }
    }
    await reconcileMissingTx(deps, id);
    return { ok: true, chain, history, matched, ownerMatched };
  } catch (error) {
    if (error instanceof RealmUnavailableError) return { ok: false, reason: "CHAIN_UNAVAILABLE" };
    throw error;
  }
}

/**
 * Recovery path: entries projected while the node couldn't be asked have no
 * hash. Locate them now (a few per read) and fill them in once.
 */
async function reconcileMissingTx(deps: AuthDeps, id: string) {
  const missing = await deps.store.requestMissingTx(id).catch(() => []);
  for (const m of missing.slice(0, 5)) {
    const tx = await locateEntryTx(deps, { seq: m.seq, height: m.height });
    if (tx) await deps.store.reconcileChainTx(id, m.seq, tx);
  }
}
