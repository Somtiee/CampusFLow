"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { feeFor, signableFee, type Fee } from "@/lib/wallet/fee";

/**
 * A student's own realm transaction on a request (ResubmitRequest,
 * CancelRequest), as the user sees it:
 *
 *   preparing   the server validates, creates ONE salted commitment and keeps
 *               the revision / reason as a PENDING owner action; the request
 *               itself does not change
 *   review      the call and fee are shown; nothing is sent yet
 *   signing     Adena is open
 *   confirming  broadcast; the server waits for the realm's own audit entry
 *               (labelled pending — not a success)
 *   confirmed   the realm shows it; only now does the request change
 *   failed      nothing changed (declined, failed on chain, or not seen yet)
 */
export interface OwnerPrepared {
  actionId: string;
  reused: boolean;
  call: { pkgPath: string; func: string; args: string[]; caller: string } | null;
  gasPrice: { amount: number; denom: string; gas: number } | null;
}

export type OwnerStage =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "review"; prepared: OwnerPrepared; fee: Fee }
  | { kind: "signing"; prepared: OwnerPrepared }
  | { kind: "confirming"; prepared: OwnerPrepared }
  | { kind: "confirmed"; status: string | null; txHash: string | null }
  | { kind: "failed"; message: string; pending: OwnerPrepared | null; fields?: Record<string, string> };

const WALLET_COPY: Record<string, string> = {
  rejected: "You declined the transaction in Adena. Nothing changed.",
  "insufficient-balance": "The wallet doesn't have enough GNOT for the network fee. Nothing changed.",
  "network-mismatch": "Adena is on a different network. Switch networks and try again.",
  unsupported: "This version of Adena can't send transactions. Update Adena.",
};

export function useOwnerAction(url: string) {
  const wallet = useWallet();
  const router = useRouter();
  const [stage, setStage] = useState<OwnerStage>({ kind: "idle" });

  const abandon = useCallback(
    (actionId: string) => fetchJson(url, { method: "POST", body: { step: "abandon", actionId } }).catch(() => undefined),
    [url],
  );

  const confirm = useCallback(async (prepared: OwnerPrepared, txHash: string | null) => {
    setStage({ kind: "confirming", prepared });
    for (let attempt = 0; attempt < 7; attempt++) {
      try {
        const res = await fetchJson<{ status: string | null; txHash: string | null }>(url, {
          method: "POST", body: { step: "confirm", actionId: prepared.actionId, txHash: txHash ?? undefined },
        });
        setStage({ kind: "confirmed", status: res.status, txHash: res.txHash });
        router.refresh();
        return;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        if (error instanceof ApiRequestError && error.code === "TX_FAILED") {
          await abandon(prepared.actionId);
          setStage({ kind: "failed", pending: null, message: "The transaction failed on chain. Nothing changed; you can try again." });
          return;
        }
        if (error instanceof ApiRequestError && error.code === "TX_MISMATCH") {
          setStage({
            kind: "failed", pending: prepared,
            message: "The transaction Adena reported isn't the one that recorded this change, so it wasn't accepted. Check again to read the realm directly.",
          });
          return;
        }
        // Anything else (a network error, a 5xx, an unexpected code) means
        // the confirmation may or may not have reached the realm. Keep the
        // pending action so "Check again" reconciles; never discard it.
        setStage({ kind: "failed", pending: prepared, message: error instanceof Error ? error.message : "Couldn't verify the transaction." });
        return;
      }
    }
    setStage({
      kind: "failed", pending: prepared,
      message: "The transaction hasn't appeared on the realm yet. It may still be processing. Check again before sending anything else.",
    });
  }, [abandon, router, url]);

  const prepare = useCallback(async (body: Record<string, unknown>) => {
    setStage({ kind: "preparing" });
    try {
      const prepared = await fetchJson<OwnerPrepared>(url, { method: "POST", body: { step: "prepare", ...body } });
      setStage({ kind: "review", prepared, fee: feeFor(prepared.call?.func ?? "", prepared.gasPrice) });
    } catch (error) {
      setStage({
        kind: "failed", pending: null,
        message: error instanceof Error ? error.message : "Couldn't prepare the transaction.",
        fields: error instanceof ApiRequestError ? error.fields : undefined,
      });
    }
  }, [url]);

  const sign = useCallback(async () => {
    if (stage.kind !== "review" || !stage.prepared.call) return;
    const { prepared, fee } = stage;
    // No safe fee (unreadable gas price or unmeasured function): never open
    // the wallet with a guessed number. The prepared action stays pending.
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({ kind: "failed", pending: prepared, message: signable.message });
      return;
    }
    setStage({ kind: "signing", prepared });
    const outcome = await wallet.doContract({
      ...prepared.call!,
      gasFee: signable.gasFee,
      gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      if (outcome.reason !== "failed") {
        // Definitely not broadcast: release the pending action.
        await abandon(prepared.actionId);
        setStage({ kind: "failed", pending: null, message: WALLET_COPY[outcome.reason] ?? "Transaction not sent." });
        return;
      }
      setStage({
        kind: "failed", pending: prepared,
        message: outcome.message ? `Adena reported: ${outcome.message}` : "Adena couldn't broadcast the transaction.",
      });
      return;
    }
    await confirm(prepared, outcome.hash);
  }, [abandon, confirm, stage, wallet]);

  const cancel = useCallback(async () => {
    if (stage.kind === "review") await abandon(stage.prepared.actionId);
    setStage({ kind: "idle" });
  }, [abandon, stage]);

  const recheck = useCallback(async () => {
    if (stage.kind === "failed" && stage.pending) await confirm(stage.pending, null);
  }, [confirm, stage]);

  /** A transaction prepared earlier (reload, another tab): ask the realm first. */
  const resume = useCallback(
    (actionId: string) => confirm({ actionId, reused: true, call: null, gasPrice: null }, null),
    [confirm],
  );

  const discard = useCallback(async (actionId: string) => {
    await abandon(actionId);
    setStage({ kind: "idle" });
    router.refresh();
  }, [abandon, router]);

  return { stage, prepare, sign, cancel, recheck, resume, discard };
}
