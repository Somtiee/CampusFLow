"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { shortenAddress } from "@/lib/wallet/address";
import { TransactionStatus } from "./transaction-status";
import { useRealmAction } from "./use-realm-action";

/**
 * Department administrators assign a request to one of their department's
 * service officers with the realm's AssignRequest. The officer list comes
 * from the server; the realm re-checks role, department and standing.
 */
export function AssignmentPanel({
  requestId, assignee, officers, canAssign, canUnassign,
}: {
  requestId: string;
  assignee: string | null;
  officers: { address: string; name: string | null }[];
  canAssign: boolean;
  canUnassign: boolean;
}) {
  const controls = useRealmAction(requestId);
  const [officer, setOfficer] = useState("");
  const idle = controls.stage.kind === "idle" || controls.stage.kind === "failed";
  const choices = officers.filter((o) => o.address !== assignee);

  return (
    <div className="space-y-3">
      {idle && canAssign && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => { e.preventDefault(); if (officer) void controls.prepare("ASSIGN", { officer }); }}
        >
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-ink-tertiary">
            {assignee ? "Reassign to" : "Assign to"}
            <select
              value={officer}
              onChange={(e) => setOfficer(e.target.value)}
              className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink"
              required
            >
              <option value="">Choose a service officer</option>
              {choices.map((o) => (
                <option key={o.address} value={o.address}>{o.name ? `${o.name} · ${shortenAddress(o.address, 4)}` : shortenAddress(o.address, 6)}</option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" disabled={!officer}>Review</Button>
          {canUnassign && assignee && (
            <Button type="button" size="sm" variant="ghost" onClick={() => void controls.prepare("UNASSIGN")}>Unassign</Button>
          )}
        </form>
      )}
      {idle && canAssign && choices.length === 0 && (
        <p className="text-xs text-ink-tertiary">No other active service officers in this department.</p>
      )}
      <TransactionStatus stage={controls.stage} controls={{ ...controls, reset: () => { controls.reset(); setOfficer(""); } }} />
    </div>
  );
}
