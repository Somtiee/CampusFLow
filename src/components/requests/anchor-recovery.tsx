"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";

/**
 * Lets a student re-issue the SAME SubmitRequest call Adena needs, without
 * creating a new DB record or a new commitment. Used when the first
 * submission was interrupted (closed tab, network error, rejected tx).
 */
export function AnchorRecovery({
  id, commitment, serviceCode, caller, realmPath,
}: {
  id: string; commitment: string; serviceCode: string; caller: string; realmPath: string | null;
}) {
  const wallet = useWallet();
  const [state, setState] = useState<{ kind: "idle" | "signing" | "confirming" } | { kind: "error"; message: string }>({ kind: "idle" });

  async function retry() {
    if (!realmPath) return;
    setState({ kind: "signing" });
    const outcome = await wallet.doContract({
      caller, pkgPath: realmPath, func: "SubmitRequest",
      args: [id, serviceCode, commitment],
      gasFee: 1, gasWanted: 1_000_000,
    });
    if (!outcome.ok) {
      setState({ kind: "error", message: outcome.reason === "rejected" ? "You declined the transaction." : outcome.message ?? "Transaction failed." });
      return;
    }
    setState({ kind: "confirming" });
    try {
      for (let i = 0; i < 6; i++) {
        try {
          const res = await fetchJson<{ chainAnchored: boolean }>(`/api/requests/${id}/confirm`, {
            method: "POST", body: { txHash: outcome.hash ?? undefined },
          });
          if (res.chainAnchored) { window.location.reload(); return; }
        } catch (error) {
          if (error instanceof ApiRequestError && error.code === "CHAIN_STATE_MISMATCH") {
            await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
            continue;
          }
          throw error;
        }
      }
      setState({ kind: "error", message: "Anchoring is taking longer than expected. Refresh to check again." });
    } catch (error) {
      setState({ kind: "error", message: error instanceof Error ? error.message : "Couldn't confirm anchoring." });
    }
  }

  return (
    <Alert tone="warning" title="Your request isn't anchored yet">
      <div className="space-y-2">
        <p>
          The private payload is saved, but Adena hasn&apos;t confirmed the on-chain registration. You can retry the same
          transaction here — a new one will not be created.
        </p>
        {state.kind === "error" && (
          <p className="flex items-start gap-2 text-sm text-danger">
            <AlertTriangle className="mt-0.5 size-4" /> <span>{state.message}</span>
          </p>
        )}
        <div className="flex gap-2">
          <Button
            onClick={retry}
            disabled={!realmPath || state.kind === "signing" || state.kind === "confirming"}
            size="sm"
            leadingIcon={state.kind === "signing" || state.kind === "confirming" ? <Loader2 className="size-3.5 animate-spin" /> : undefined}
          >
            {state.kind === "signing" ? "Open Adena…" : state.kind === "confirming" ? "Confirming…" : "Retry registration"}
          </Button>
        </div>
        {!realmPath && (
          <p className="text-xs text-ink-tertiary">The CampusFlow realm isn&apos;t configured on this server.</p>
        )}
      </div>
    </Alert>
  );
}
