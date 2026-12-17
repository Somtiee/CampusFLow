"use client";

import { Loader2, RefreshCw, Wallet } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { OwnerStage } from "./use-owner-action";

/**
 * Transaction progress for a student's own realm call. Pending states are
 * labelled as pending; "confirmed" appears only after the server read the
 * realm's audit entry. A transaction hash is shown only when the server
 * located it on the node.
 */
export function OwnerTxStatus({
  stage, verb, onSign, onCancel, onRecheck, onDismiss,
}: {
  stage: OwnerStage;
  verb: string;
  onSign: () => void;
  onCancel: () => void;
  onRecheck: () => void;
  onDismiss: () => void;
}) {
  switch (stage.kind) {
    case "idle":
      return null;
    case "preparing":
      return <Working label="Preparing the transaction…" />;
    case "review": {
      const call = stage.prepared.call;
      return (
        <div className="space-y-3 rounded-lg border border-line p-4 text-sm">
          <p className="font-medium text-ink">Review before signing</p>
          {call && (
            <dl className="grid gap-1 text-xs">
              <div className="flex justify-between gap-3"><dt className="text-ink-tertiary">Realm function</dt><dd className="font-mono text-ink">{call.func}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-tertiary">Realm</dt><dd className="truncate font-mono text-ink">{call.pkgPath}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-tertiary">Network fee (max)</dt><dd className="font-mono text-ink">{stage.fee.known ? `${(stage.fee.gasFee / 1_000_000).toFixed(6)} ${stage.fee.denom === "ugnot" ? "GNOT" : stage.fee.denom} for ${stage.fee.gasWanted.toLocaleString()} gas` : "Unavailable — nothing can be sent"}</dd></div>
            </dl>
          )}
          <p className="text-xs text-ink-secondary">Nothing changes until the realm records this transaction. Private details stay off chain; only a commitment is sent.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" leadingIcon={<Wallet className="size-4" />} onClick={onSign} disabled={!stage.fee.known}>{verb} with Adena</Button>
            <Button size="sm" variant="ghost" onClick={onCancel}>Don&apos;t send</Button>
          </div>
        </div>
      );
    }
    case "signing":
      return <Working label="Approve the transaction in Adena…" />;
    case "confirming":
      return <Working label="Pending — waiting for the realm to record the transaction…" />;
    case "confirmed":
      return (
        <Alert tone="success" title="Recorded on the realm">
          The realm recorded the transaction{stage.status ? <> and the request is now <strong>{stage.status.replaceAll("_", " ").toLowerCase()}</strong></> : null}.
          {stage.txHash
            ? <span className="mt-1 block font-mono text-xs">Transaction {stage.txHash.slice(0, 16)}…</span>
            : <span className="mt-1 block text-xs">The transaction hash will appear once the node returns it.</span>}
        </Alert>
      );
    case "failed":
      return (
        <Alert tone="warning" title="Not recorded">
          {stage.message}
          <div className="mt-2 flex flex-wrap gap-2">
            {stage.pending && (
              <Button size="sm" variant="secondary" leadingIcon={<RefreshCw className="size-4" />} onClick={onRecheck}>Check again</Button>
            )}
            <Button size="sm" variant="ghost" onClick={onDismiss}>Close</Button>
          </div>
        </Alert>
      );
  }
}

function Working({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-ink-secondary" role="status">
      <Loader2 className="size-4 animate-spin" />{label}
    </p>
  );
}
