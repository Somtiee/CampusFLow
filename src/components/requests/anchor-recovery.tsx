"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { feeFor, feeUnavailableMessage, gasPriceFromErrorBody, signableFee } from "@/lib/wallet/fee";
import {
  decideAnchorRecovery,
  recoveryStopMessage,
  recoveryWaitMessage,
  walletFailureNeedsVerification,
} from "@/lib/wallet/recovery";

/**
 * Recovers an interrupted SubmitRequest WITHOUT risking a duplicate.
 *
 * Retry first asks the server to reconcile the realm (POST .../confirm).
 * If the request already landed, it is recorded and shown — nothing is sent.
 * Only an authoritative "the realm has no such request" (CHAIN_REQUEST_ABSENT)
 * or "the node holds the transaction as failed" (TX_FAILED) re-opens Adena,
 * and then with the SAME id, service code and commitment. A transient error
 * (RPC/timeout/mismatch) leaves everything pending and asks for a later check.
 */
export function AnchorRecovery({
  id, commitment, serviceCode, caller, realmPath,
}: {
  id: string; commitment: string; serviceCode: string; caller: string; realmPath: string | null;
}) {
  const wallet = useWallet();
  const [state, setState] = useState<{ kind: "idle" | "checking" | "signing" | "confirming" } | { kind: "error"; message: string }>({ kind: "idle" });
  // The last hash Adena returned, kept so the server can correlate the
  // transaction instead of guessing from realm state alone.
  const [lastHash, setLastHash] = useState<string | null>(null);

  const confirmOnce = async (txHash: string | null) =>
    fetchJson<{ chainAnchored: boolean; txHash?: string | null }>(`/api/requests/${id}/confirm`, {
      method: "POST", body: { txHash: txHash ?? undefined },
    });

  async function poll(txHash: string | null): Promise<boolean> {
    for (let i = 0; i < 6; i++) {
      try {
        const res = await confirmOnce(txHash);
        if (res.chainAnchored) return true;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
          continue;
        }
        throw error;
      }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
    return false;
  }

  async function retry() {
    if (!realmPath) return;

    // 1–2. Ask the server to reconcile against the realm before sending.
    setState({ kind: "checking" });
    let gasPrice = null as ReturnType<typeof gasPriceFromErrorBody>;
    try {
      const res = await confirmOnce(lastHash);
      if (res.chainAnchored) {
        // 3. Already on chain: record it, send nothing.
        window.location.reload();
        return;
      }
      setState({ kind: "error", message: recoveryWaitMessage("CHAIN_STATE_MISMATCH") });
      return;
    } catch (error) {
      if (!(error instanceof ApiRequestError)) {
        setState({ kind: "error", message: recoveryWaitMessage("NETWORK") });
        return;
      }
      const decision = decideAnchorRecovery({ status: "failed", code: error.code });
      if (decision.action !== "resend") {
        setState({
          kind: "error",
          message: decision.action === "stop" ? recoveryStopMessage(error.code) : recoveryWaitMessage(error.code),
        });
        return;
      }
      gasPrice = gasPriceFromErrorBody(error.body);
    }

    // 4. Genuinely absent (or failed on chain): the SAME call, with a
    // function-specific gas limit and the chain's own gas price.
    const fee = feeFor("SubmitRequest", gasPrice);
    const signable = signableFee(fee);
    if (!signable.ok) {
      setState({ kind: "error", message: fee.known ? "The network fee isn't available yet." : feeUnavailableMessage(fee) });
      return;
    }

    setState({ kind: "signing" });
    const outcome = await wallet.doContract({
      caller,
      pkgPath: realmPath,
      func: "SubmitRequest",
      args: [id, serviceCode, commitment],
      gasFee: signable.gasFee,
      gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      if (outcome.reason === "rejected") {
        setState({ kind: "error", message: "You declined the transaction. Nothing was sent." });
        return;
      }
      if (walletFailureNeedsVerification(outcome.reason)) {
        setState({
          kind: "error",
          message: "Adena reported an error after the transaction may have been sent. Nothing new was sent. Retry later to reconcile first.",
        });
        return;
      }
      setState({ kind: "error", message: outcome.message ?? "The transaction wasn't sent." });
      return;
    }
    if (outcome.hash) setLastHash(outcome.hash);

    // 5–7. Verify the actual result on the realm; only the server marks the
    // request anchored and stores the genuine transaction hash.
    setState({ kind: "confirming" });
    try {
      const anchored = await poll(outcome.hash ?? null);
      if (anchored) {
        window.location.reload();
        return;
      }
      setState({
        kind: "error",
        message: "The transaction was sent but the realm hasn't confirmed it yet. Check again shortly; nothing new will be sent automatically.",
      });
    } catch (error) {
      setState({ kind: "error", message: error instanceof Error ? error.message : "Couldn't confirm anchoring." });
    }
  }

  const busy = state.kind === "checking" || state.kind === "signing" || state.kind === "confirming";

  return (
    <Alert tone="warning" title="Your request isn't anchored yet">
      <div className="space-y-2">
        <p>
          The private payload is saved, but Adena hasn&apos;t confirmed the on-chain registration. Retry checks the realm
          first; if the transaction already landed, it is recorded without sending a new one. The same request id and
          commitment are always reused, so a retry can never create a duplicate request.
        </p>
        {state.kind === "error" && (
          <p className="flex items-start gap-2 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4" /> <span>{state.message}</span>
          </p>
        )}
        <div className="flex gap-2">
          <Button
            onClick={retry}
            disabled={!realmPath || busy}
            size="sm"
            leadingIcon={busy ? <Loader2 className="size-3.5 animate-spin" /> : undefined}
          >
            {state.kind === "checking" ? "Checking the realm…"
              : state.kind === "signing" ? "Open Adena…"
              : state.kind === "confirming" ? "Confirming…"
              : "Retry registration"}
          </Button>
        </div>
        {!realmPath && (
          <p className="text-xs text-ink-tertiary">The CampusFlow realm isn&apos;t configured on this server.</p>
        )}
      </div>
    </Alert>
  );
}
