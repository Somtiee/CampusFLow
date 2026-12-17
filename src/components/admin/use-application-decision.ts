"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { feeFor, signableFee, type Fee } from "@/lib/wallet/fee";

export interface ReviewCall {
  func: string;
  args: string[];
  pkgPath: string;
  caller: string;
}

export type DecisionKind = "APPROVE" | "REJECT" | "REQUEST_INFO";

export type ReviewStage =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "offchain_done"; status: string; message: string }
  | { kind: "review"; decision: DecisionKind; call: ReviewCall; fee: Fee; grantRole?: string; grantDepartmentCode?: string | null }
  | { kind: "signing"; decision: DecisionKind; call: ReviewCall; fee: Fee; grantRole?: string; grantDepartmentCode?: string | null }
  | { kind: "confirming"; decision: DecisionKind; call: ReviewCall; grantRole?: string; grantDepartmentCode?: string | null }
  | { kind: "confirmed"; decision: DecisionKind; status: string; txHash: string | null; txStatus: string }
  | { kind: "failed"; message: string; pending: { decision: DecisionKind; grantRole?: string; grantDepartmentCode?: string | null; txHash: string | null } | null };

/**
 * Reviewer decision lifecycle for one application: prepare → Adena → confirm
 * from realm state. Reuses the existing `/api/admin/applications/[id]/decision`
 * handler (no duplicate approval endpoint).
 */
export function useApplicationDecision(applicationId: string) {
  const wallet = useWallet();
  const router = useRouter();
  const url = `/api/admin/applications/${applicationId}/decision`;
  const [stage, setStage] = useState<ReviewStage>({ kind: "idle" });

  const confirm = useCallback(async (decision: DecisionKind, grantRole: string | undefined, grantDepartmentCode: string | null | undefined, txHash: string | null) => {
    setStage({ kind: "confirming", decision, call: { func: "", args: [], pkgPath: "", caller: "" }, grantRole, grantDepartmentCode });
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const res = await fetchJson<{ status: string; onChain: boolean; txHash?: string | null; txStatus?: string }>(url, {
          method: "POST",
          body: { step: "confirm", decision, txHash: txHash ?? undefined, grantRole, grantDepartmentCode: grantDepartmentCode ?? undefined },
        });
        setStage({
          kind: "confirmed", decision, status: res.status,
          txHash: res.txHash ?? null, txStatus: res.txStatus ?? (res.txHash ? "VERIFIED" : "UNRECONCILED"),
        });
        router.refresh();
        return;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        if (error instanceof ApiRequestError && error.code === "TX_FAILED") {
          setStage({ kind: "failed", pending: null, message: "The transaction failed on chain. The application is still pending." });
          return;
        }
        if (error instanceof ApiRequestError && error.code === "TX_MISMATCH") {
          setStage({
            kind: "failed", pending: { decision, grantRole, grantDepartmentCode, txHash },
            message: "The transaction Adena reported isn't the one that recorded this decision, so it wasn't accepted. Check again to read the realm directly.",
          });
          return;
        }
        setStage({
          kind: "failed", pending: { decision, grantRole, grantDepartmentCode, txHash },
          message: error instanceof Error ? error.message : "Couldn't verify the decision.",
        });
        return;
      }
    }
    setStage({
      kind: "failed", pending: { decision, grantRole, grantDepartmentCode, txHash },
      message: "The transaction hasn't appeared on the realm yet. It may still be processing.",
    });
  }, [router, url]);

  const prepare = useCallback(async (decision: DecisionKind, input: { note?: string; grantRole?: string; grantDepartmentCode?: string | null }) => {
    setStage({ kind: "preparing" });
    try {
      const res = await fetchJson<{ status?: string; onChain?: boolean; call?: ReviewCall; gasPrice?: { amount: number; denom: string; gas: number } | null }>(url, {
        method: "POST",
        body: {
          step: "prepare", decision, note: input.note?.trim() || undefined,
          grantRole: input.grantRole, grantDepartmentCode: input.grantDepartmentCode ?? undefined,
        },
      });
      if (!res.call) {
        // Off-chain decision (request info / reject before registration).
        setStage({ kind: "offchain_done", status: res.status ?? "", message: "The application was updated." });
        router.refresh();
        return;
      }
      setStage({
        kind: "review", decision,
        call: res.call, fee: feeFor(res.call.func, res.gasPrice ?? null),
        grantRole: input.grantRole, grantDepartmentCode: input.grantDepartmentCode,
      });
    } catch (error) {
      setStage({
        kind: "failed", pending: null,
        message: error instanceof Error ? error.message : "Couldn't prepare the decision.",
      });
    }
  }, [router, url]);

  const sign = useCallback(async () => {
    if (stage.kind !== "review") return;
    const { call, fee, decision, grantRole, grantDepartmentCode } = stage;
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({ kind: "failed", pending: { decision, grantRole, grantDepartmentCode, txHash: null }, message: signable.message });
      return;
    }
    setStage({ kind: "signing", decision, call, fee, grantRole, grantDepartmentCode });
    const outcome = await wallet.doContract({
      caller: call.caller, pkgPath: call.pkgPath, func: call.func, args: call.args,
      gasFee: signable.gasFee, gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      const copy: Record<string, string> = {
        rejected: "You declined the transaction in Adena. The application is still pending.",
        "insufficient-balance": "The wallet doesn't have enough testnet GNOT for the network fee.",
        "network-mismatch": "Adena is on a different network. Switch networks and try again.",
        unsupported: "This version of Adena can't send transactions. Update Adena.",
      };
      setStage({
        kind: "failed",
        pending: outcome.reason === "failed" ? { decision, grantRole, grantDepartmentCode, txHash: null } : null,
        message: copy[outcome.reason] ?? outcome.message ?? "The transaction wasn't sent.",
      });
      return;
    }
    await confirm(decision, grantRole, grantDepartmentCode, outcome.hash ?? null);
  }, [confirm, stage, wallet]);

  const recheck = useCallback(async () => {
    if (stage.kind !== "failed" || !stage.pending) return;
    const p = stage.pending;
    await confirm(p.decision, p.grantRole, p.grantDepartmentCode, p.txHash);
  }, [confirm, stage]);

  const reset = useCallback(() => setStage({ kind: "idle" }), []);

  return { stage, prepare, sign, recheck, reset };
}
