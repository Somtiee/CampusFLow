"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { feeFor, signableFee, type Fee } from "@/lib/wallet/fee";

/**
 * The administration transaction lifecycle (Prompt 05): prepare → review →
 * sign in Adena → confirm from realm state.
 *
 * Nothing changes off-chain until the server has read the realm and shown the
 * audit entry by this wallet. A declined wallet call abandons the prepared
 * action; a broadcast error keeps it pending for a later reconciliation.
 */
export interface AdminPrepared {
  actionId: string;
  reused: boolean;
  kind: string;
  call: { pkgPath: string; func: string; args: string[]; caller: string };
  gasPrice: { amount: number; denom: string; gas: number } | null;
}

export type AdminStage =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "review"; prepared: AdminPrepared; fee: Fee; title: string }
  | { kind: "signing"; prepared: AdminPrepared; fee: Fee; title: string }
  | { kind: "confirming"; prepared: AdminPrepared; title: string }
  | { kind: "done"; title: string; message: string }
  | { kind: "failed"; message: string; pending: AdminPrepared | null; title?: string };

const WALLET_COPY: Record<string, string> = {
  rejected: "You declined the transaction in Adena. Nothing changed.",
  "insufficient-balance": "The wallet doesn't have enough testnet GNOT for the network fee. Nothing changed.",
  "network-mismatch": "Adena is on a different network. Switch networks and try again.",
};

export function useAdminAction(url: string) {
  const wallet = useWallet();
  const router = useRouter();
  const [stage, setStage] = useState<AdminStage>({ kind: "idle" });

  /** Sends a `prepare` body. Returns the prepared action or null on failure. */
  const prepare = useCallback(async (body: Record<string, unknown>, title: string): Promise<AdminPrepared | null> => {
    setStage({ kind: "preparing" });
    try {
      const prepared = await fetchJson<AdminPrepared>(url, { method: "POST", body });
      setStage({ kind: "review", prepared, fee: feeFor(prepared.call.func, prepared.gasPrice), title });
      return prepared;
    } catch (error) {
      setStage({
        kind: "failed", pending: null,
        message: error instanceof Error ? error.message : "Couldn't prepare the transaction.",
      });
      return null;
    }
  }, [url]);

  /** Sends a plain step (e.g. an off-chain update) and refreshes on success. */
  const run = useCallback(async (body: Record<string, unknown>, doneMessage: string): Promise<boolean> => {
    setStage({ kind: "preparing" });
    try {
      await fetchJson(url, { method: "POST", body });
      setStage({ kind: "done", title: "Saved", message: doneMessage });
      router.refresh();
      return true;
    } catch (error) {
      setStage({ kind: "failed", pending: null, message: error instanceof Error ? error.message : "That change couldn't be saved." });
      return false;
    }
  }, [router, url]);

  const confirm = useCallback(async (prepared: AdminPrepared, title: string, txHash: string | null) => {
    setStage({ kind: "confirming", prepared, title });
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const res = await fetchJson<{ confirmed: true; message?: string }>(url, {
          method: "POST", body: { step: "confirm", actionId: prepared.actionId, txHash: txHash ?? undefined },
        });
        setStage({ kind: "done", title, message: res.message ?? "Confirmed on the realm." });
        router.refresh();
        return;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        if (error instanceof ApiRequestError && error.code === "TX_FAILED") {
          await fetchJson(url, { method: "POST", body: { step: "abandon", actionId: prepared.actionId } }).catch(() => undefined);
          setStage({ kind: "failed", pending: null, message: "The transaction failed on chain. Nothing changed." });
          return;
        }
        setStage({
          kind: "failed", pending: prepared, title,
          message: error instanceof ApiRequestError && error.code === "TX_MISMATCH"
            ? "The transaction Adena reported isn't the one that recorded this change, so it wasn't accepted."
            : error instanceof Error ? error.message : "Couldn't verify the transaction.",
        });
        return;
      }
    }
    setStage({
      kind: "failed", pending: prepared, title,
      message: "The transaction hasn't appeared on the realm yet. Check again before sending anything else.",
    });
  }, [router, url]);

  const sign = useCallback(async () => {
    if (stage.kind !== "review") return;
    const { prepared, fee, title } = stage;
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({ kind: "failed", pending: prepared, title, message: signable.message });
      return;
    }
    setStage({ kind: "signing", prepared, fee, title });
    const outcome = await wallet.doContract({
      caller: prepared.call.caller, pkgPath: prepared.call.pkgPath, func: prepared.call.func, args: prepared.call.args,
      gasFee: signable.gasFee, gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      if (outcome.reason !== "failed") {
        await fetchJson(url, { method: "POST", body: { step: "abandon", actionId: prepared.actionId } }).catch(() => undefined);
        setStage({ kind: "failed", pending: null, message: WALLET_COPY[outcome.reason] ?? "Transaction not sent." });
        return;
      }
      setStage({
        kind: "failed", pending: prepared, title,
        message: outcome.message ? `Adena reported: ${outcome.message}` : "Adena couldn't broadcast the transaction.",
      });
      return;
    }
    await confirm(prepared, title, outcome.hash ?? null);
  }, [confirm, stage, url, wallet]);

  const recheck = useCallback(async () => {
    if (stage.kind !== "failed" || !stage.pending) return;
    await confirm(stage.pending, stage.title ?? "Confirmation", null);
  }, [confirm, stage]);

  const cancel = useCallback(async () => {
    if (stage.kind === "review") {
      await fetchJson(url, { method: "POST", body: { step: "abandon", actionId: stage.prepared.actionId, kind: "CONFIRM" } }).catch(() => undefined);
    }
    setStage({ kind: "idle" });
  }, [stage, url]);

  const reset = useCallback(() => setStage({ kind: "idle" }), []);

  return { stage, prepare, run, sign, cancel, recheck, reset };
}
