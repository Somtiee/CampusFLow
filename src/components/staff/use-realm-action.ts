"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import type { StaffActionKind } from "@/lib/identity/store";
import { feeFor, signableFee, type Fee } from "@/lib/wallet/fee";

export { feeFor, type Fee };

/**
 * The staff transaction lifecycle, as the user sees it:
 *
 *   preparing   server checks scope + the realm's current status, stores the
 *               private payload, returns the exact realm call
 *   review      the call, network and fee are shown; nothing is sent yet
 *   signing     Adena is open; the staff member approves or declines
 *   confirming  broadcast; the server reads the realm until the audit entry
 *               appears (labelled pending: NOT a success)
 *   confirmed   the realm shows the change; the page reloads its projection
 *   failed      nothing changed on chain, or it couldn't be verified yet
 */
export interface PreparedCall {
  actionId: string;
  reused: boolean;
  expected: { from: string; to: string };
  call: { pkgPath: string; func: string; args: string[]; caller: string };
  network: { chainId: string };
  gasPrice: { amount: number; denom: string; gas: number } | null;
}

export type ActionStage =
  | { kind: "idle" }
  | { kind: "preparing"; action: StaffActionKind }
  | { kind: "review"; action: StaffActionKind; prepared: PreparedCall; fee: Fee }
  | { kind: "signing"; action: StaffActionKind; prepared: PreparedCall; fee: Fee }
  | { kind: "confirming"; action: StaffActionKind; prepared: PreparedCall; txHash: string | null }
  | { kind: "confirmed"; action: StaffActionKind; chainSeq: number; status: string }
  | {
      kind: "failed"; action: StaffActionKind; message: string;
      /** Set when a broadcast may have happened: offer "check again", never a re-sign. */
      pending: PreparedCall | null;
      fields?: Record<string, string>;
    };

const WALLET_COPY: Record<string, string> = {
  rejected: "You declined the transaction in Adena. Nothing was recorded.",
  "insufficient-balance": "The wallet doesn't have enough testnet GNOT for the network fee.",
  "network-mismatch": "Adena is on a different network. Switch networks and try again.",
  unsupported: "This version of Adena can't send transactions. Update Adena.",
};

export function useRealmAction(requestId: string) {
  const wallet = useWallet();
  const router = useRouter();
  const [stage, setStage] = useState<ActionStage>({ kind: "idle" });
  const url = `/api/staff/requests/${requestId}/actions`;

  const confirm = useCallback(async (action: StaffActionKind, prepared: PreparedCall, txHash: string | null) => {
    setStage({ kind: "confirming", action, prepared, txHash });
    // A broadcast can take a few blocks to appear on the realm.
    for (let attempt = 0; attempt < 7; attempt++) {
      try {
        const res = await fetchJson<{ confirmed: true; status: string; chainSeq: number }>(url, {
          method: "POST", body: { step: "confirm", actionId: prepared.actionId, txHash: txHash ?? undefined },
        });
        setStage({ kind: "confirmed", action, chainSeq: res.chainSeq, status: res.status });
        router.refresh();
        return;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        if (error instanceof ApiRequestError && error.code === "TX_FAILED") {
          // The node holds the transaction as failed: nothing changed on chain.
          await fetchJson(url, { method: "POST", body: { step: "abandon", actionId: prepared.actionId } }).catch(() => undefined);
          setStage({ kind: "failed", action, pending: null, message: "The transaction failed on chain. Nothing was recorded." });
          router.refresh();
          return;
        }
        if (error instanceof ApiRequestError && error.code === "TX_MISMATCH") {
          setStage({
            kind: "failed", action, pending: prepared,
            message: "The transaction Adena reported isn't the one that recorded this action, so it wasn't accepted. Check again to read the realm directly.",
          });
          return;
        }
        // Anything else (a network error, a 5xx, an unexpected code) means
        // the confirmation may or may not have reached the realm. Keep the
        // pending action so "Check the realm again" reconciles; never discard it.
        setStage({
          kind: "failed", action, pending: prepared,
          message: error instanceof Error ? error.message : "Couldn't verify the transaction.",
        });
        router.refresh();
        return;
      }
    }
    setStage({
      kind: "failed", action, pending: prepared,
      message: "The transaction hasn't appeared on the realm yet. It may still be processing, or it may have failed on chain. Check again before doing anything else.",
    });
  }, [router, url]);

  const prepare = useCallback(async (action: StaffActionKind, input: { message?: string; note?: string; officer?: string } = {}) => {
    setStage({ kind: "preparing", action });
    try {
      const prepared = await fetchJson<PreparedCall>(url, { method: "POST", body: { step: "prepare", action, ...input } });
      setStage({ kind: "review", action, prepared, fee: feeFor(prepared.call.func, prepared.gasPrice) });
    } catch (error) {
      setStage({
        kind: "failed", action, pending: null,
        message: error instanceof Error ? error.message : "Couldn't prepare the transaction.",
        fields: error instanceof ApiRequestError ? error.fields : undefined,
      });
    }
  }, [url]);

  const step = useCallback((body: Record<string, unknown>) =>
    fetchJson(url, { method: "POST", body }).catch(() => undefined), [url]);

  const sign = useCallback(async () => {
    if (stage.kind !== "review") return;
    const { action, prepared, fee } = stage;
    // No safe fee (unreadable gas price or unmeasured function): do not open
    // Adena with a guessed value. The prepared action remains pending.
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({ kind: "failed", action, pending: prepared, message: signable.message });
      return;
    }
    // Record that the wallet is about to be asked. From this point on the
    // action is NEVER destructively discarded: a late confirmation is
    // reconciled to its original immutable message.
    await step({ step: "awaiting", actionId: prepared.actionId });
    setStage({ kind: "signing", action, prepared, fee });
    const outcome = await wallet.doContract({
      caller: prepared.call.caller, pkgPath: prepared.call.pkgPath, func: prepared.call.func, args: prepared.call.args,
      gasFee: signable.gasFee, gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      if (outcome.reason !== "failed") {
        // Definitely not broadcast (e.g. the user declined in Adena): abandon.
        await step({ step: "abandon", actionId: prepared.actionId, reason: "declined" });
        setStage({ kind: "failed", action, pending: null, message: WALLET_COPY[outcome.reason] ?? "Transaction not sent." });
        return;
      }
      // "failed" can mean the broadcast errored after submission: mark
      // broadcast-unknown and let the realm decide on a later check.
      await step({ step: "broadcast", actionId: prepared.actionId });
      setStage({
        kind: "failed", action, pending: prepared,
        message: outcome.message ? `Adena reported: ${outcome.message}` : "Adena couldn't broadcast the transaction.",
      });
      return;
    }
    await step({ step: "broadcast", actionId: prepared.actionId, ...(outcome.hash ? { txHash: outcome.hash } : {}) });
    await confirm(action, prepared, outcome.hash);
  }, [stage, wallet, step, confirm]);

  const cancel = useCallback(async () => {
    if (stage.kind === "review") {
      await step({ step: "abandon", actionId: stage.prepared.actionId, reason: "cancelled" });
    }
    setStage({ kind: "idle" });
  }, [stage, step]);

  const discard = useCallback(async (actionId: string) => {
    // The server preserves an action whose transaction may already exist;
    // only one that was never signed is actually abandoned.
    await step({ step: "abandon", actionId, reason: "cancelled" });
    setStage({ kind: "idle" });
    router.refresh();
  }, [router, step]);

  const recheck = useCallback(async () => {
    if (stage.kind !== "failed" || !stage.pending) return;
    await confirm(stage.action, stage.pending, null);
  }, [stage, confirm]);

  const resume = useCallback(async (action: StaffActionKind, actionId: string) => {
    // A transaction prepared earlier (another tab, a reload): ask the realm before anything else.
    const placeholder: PreparedCall = {
      actionId, reused: true, expected: { from: "", to: "" },
      call: { pkgPath: "", func: "", args: [], caller: "" }, network: { chainId: "" }, gasPrice: null,
    };
    await confirm(action, placeholder, null);
  }, [confirm]);

  const reset = useCallback(() => setStage({ kind: "idle" }), []);

  return { stage, prepare, sign, cancel, discard, recheck, resume, reset };
}
