"use client";

import { CheckCircle2, Hourglass, Loader2, ShieldAlert, Wallet } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { statusMeta } from "@/lib/services/status";
import { actionLabel } from "@/lib/services/staff-actions";
import type { ActionStage, useRealmAction } from "./use-realm-action";

/** Shows where a staff transaction stands. Pending states are labelled as pending, never as done. */
export function TransactionStatus({ stage, controls }: { stage: ActionStage; controls: ReturnType<typeof useRealmAction> }) {
  switch (stage.kind) {
    case "idle":
      return null;
    case "preparing":
      return (
        <p className="flex items-center gap-2 text-sm text-ink-secondary" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Checking the realm and preparing the transaction…
        </p>
      );
    case "review":
    case "signing": {
      const { prepared, fee } = stage;
      const signing = stage.kind === "signing";
      return (
        <div className="space-y-3 rounded-lg border border-line bg-surface-muted p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-ink">{actionLabel(stage.action)}</p>
            {prepared.expected.from !== prepared.expected.to && (
              <span className="flex items-center gap-1.5 text-xs">
                <Badge tone={statusMeta(prepared.expected.from).tone}>{statusMeta(prepared.expected.from).label}</Badge>→
                <Badge tone={statusMeta(prepared.expected.to).tone}>{statusMeta(prepared.expected.to).label}</Badge>
              </span>
            )}
          </div>
          <dl className="grid gap-1.5 text-xs">
            <Row label="Realm function"><code className="font-mono">{prepared.call.func}</code></Row>
            <Row label="Arguments">
              <code className="font-mono break-all">{prepared.call.args.map((a) => (a.length > 24 ? `${a.slice(0, 12)}…${a.slice(-6)}` : a)).join(", ")}</code>
            </Row>
            <Row label="Network"><code className="font-mono">{prepared.network.chainId}</code></Row>
            <Row label="Network fee">
              {fee.known
                ? <>up to {fee.gasFee.toLocaleString()} {fee.denom} ({(fee.gasFee / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 6 })} GNOT) for {fee.gasWanted.toLocaleString()} gas</>
                : <>unavailable — {fee.reason === "GAS_PRICE_UNAVAILABLE" ? "the network's gas price couldn't be read" : `no measured gas limit is configured for ${fee.functionName}`}. Nothing can be sent.</>}
            </Row>
            <Row label="CampusFlow fee">None</Row>
          </dl>
          <p className="text-xs text-ink-tertiary">
            Testnet GNOT only. Adena shows the final fee and asks you to approve. Only a commitment hash goes on chain; your message stays private until the realm confirms the change.
            {prepared.reused && " This is the same transaction you prepared earlier, so a retry can't record it twice."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void controls.sign()} disabled={signing || !fee.known} leadingIcon={signing ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}>
              {signing ? "Waiting for Adena…" : "Approve in Adena"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void controls.cancel()} disabled={signing}>Cancel</Button>
          </div>
        </div>
      );
    }
    case "confirming":
      return (
        <Alert tone="info" title="Pending: waiting for the realm">
          <span className="flex items-center gap-2">
            <Hourglass className="size-4" aria-hidden />
            Sent{stage.txHash ? <> (<code className="font-mono text-xs">{stage.txHash.slice(0, 16)}…</code>)</> : null}. Not recorded until the realm&apos;s audit log shows it.
          </span>
        </Alert>
      );
    case "confirmed":
      return (
        <Alert tone="success" title={`${actionLabel(stage.action)}: confirmed on chain`}>
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4" aria-hidden />
            Realm audit entry #{stage.chainSeq}. Status is now {statusMeta(stage.status).label}.
          </span>
          <Button size="sm" variant="link" onClick={controls.reset}>Done</Button>
        </Alert>
      );
    case "failed":
      return (
        <Alert tone={stage.pending ? "warning" : "danger"} title={stage.pending ? "Not confirmed yet" : "Nothing was recorded"}>
          <p className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {stage.message}
          </p>
          {stage.fields && (
            <ul className="mt-1 list-disc pl-5 text-xs">{Object.values(stage.fields).map((f) => <li key={f}>{f}</li>)}</ul>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {stage.pending ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => void controls.recheck()}>Check the realm again</Button>
                <Button size="sm" variant="ghost" onClick={() => void controls.discard(stage.pending!.actionId)}>
                  It wasn&apos;t sent: discard
                </Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" onClick={controls.reset}>Close</Button>
            )}
          </div>
        </Alert>
      );
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2">
      <dt className="text-ink-tertiary">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  );
}
