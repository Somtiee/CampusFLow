"use client";

import { CheckCircle2, Hourglass, Loader2, RefreshCw, Wallet } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { AdminStage } from "./use-admin-action";

/** Progress + confirmation for one administration transaction (prepare → Adena → confirm). */
export function AdminTxStatus({
  stage, onSign, onCancel, onRecheck, onDismiss,
}: {
  stage: AdminStage;
  onSign: () => void;
  onCancel: () => void;
  onRecheck: () => void;
  onDismiss: () => void;
}) {
  switch (stage.kind) {
    case "idle":
      return null;
    case "preparing":
      return (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-secondary">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Preparing the transaction…
        </p>
      );
    case "review": {
      const { prepared, fee, title } = stage;
      return (
        <div className="space-y-3 rounded-lg border border-line bg-surface-muted p-4 text-sm">
          <p className="font-medium text-ink">{title}</p>
          <dl className="grid gap-1.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-tertiary">Realm function</dt>
              <dd className="font-mono text-ink">{prepared.call.func}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-tertiary">Network fee</dt>
              <dd className="text-right font-mono text-ink">
                {fee.known
                  ? `up to ${fee.gasFee.toLocaleString()} ${fee.denom} for ${fee.gasWanted.toLocaleString()} gas`
                  : "Unavailable — nothing can be sent"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-tertiary">CampusFlow fee</dt>
              <dd className="text-ink">None</dd>
            </div>
          </dl>
          <p className="text-xs text-ink-secondary">
            Signed by your wallet. The off-chain record changes only after the realm shows the transaction.
            {prepared.reused && " This is the same transaction you prepared earlier."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" leadingIcon={<Wallet className="size-4" />} onClick={onSign} disabled={!fee.known}>
              Sign in Adena
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel}>Don&apos;t send</Button>
          </div>
        </div>
      );
    }
    case "signing":
      return (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-secondary">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Waiting for Adena…
        </p>
      );
    case "confirming":
      return (
        <Alert tone="info" title="Pending — waiting for the realm">
          <span className="flex items-center gap-2">
            <Hourglass className="size-4" aria-hidden /> Broadcast sent. Not recorded until the realm&apos;s audit log shows it.
          </span>
        </Alert>
      );
    case "done":
      return (
        <Alert tone="success" title={stage.title}>
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4" aria-hidden /> {stage.message}
          </span>
          <Button size="sm" variant="link" onClick={onDismiss}>Close</Button>
        </Alert>
      );
    case "failed":
      return (
        <Alert tone={stage.pending ? "warning" : "danger"} title={stage.pending ? "Not confirmed yet" : "Nothing was recorded"}>
          <p>{stage.message}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {stage.pending ? (
              <Button size="sm" variant="secondary" leadingIcon={<RefreshCw className="size-4" />} onClick={onRecheck}>
                Check the realm again
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={onDismiss}>Close</Button>
          </div>
        </Alert>
      );
  }
}
