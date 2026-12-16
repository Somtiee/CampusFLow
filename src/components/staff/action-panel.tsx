"use client";

import { Hourglass } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { StaffActionKind } from "@/lib/identity/store";
import { ACTION_BUTTONS, actionLabel, UNAVAILABLE_REASONS } from "@/lib/services/staff-actions";
import { TransactionStatus } from "./transaction-status";
import { useRealmAction } from "./use-realm-action";

interface Availability { action: StaffActionKind; allowed: boolean; reason: string | null }

/** Which actions take a student-facing message, mirroring the server's ACTION_SPEC. */
const MESSAGE: Partial<Record<StaffActionKind, { required: boolean; label: string; placeholder: string }>> = {
  REQUEST_INFORMATION: { required: true, label: "What does the student need to provide?", placeholder: "Be specific: what is missing and how to send it." },
  REJECT: { required: true, label: "Reason for rejection (shown to the student)", placeholder: "Explain the decision and any next step." },
  APPROVE: { required: false, label: "Note to the student (optional)", placeholder: "e.g. when to expect the document" },
  MARK_READY_FOR_COLLECTION: { required: false, label: "Collection details (optional)", placeholder: "Where and when to collect, what to bring." },
  COMPLETE: { required: false, label: "Completion note (optional)", placeholder: "" },
};

export function ActionPanel({
  requestId, actions, readOnly, pending,
}: {
  requestId: string;
  actions: Availability[];
  readOnly: boolean;
  /** This staff member's prepared-but-unconfirmed transaction, if any. */
  pending: { id: string; action: StaffActionKind } | null;
}) {
  const controls = useRealmAction(requestId);
  const { stage } = controls;
  const [chosen, setChosen] = useState<StaffActionKind | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");

  if (readOnly) {
    return (
      <p className="text-sm text-ink-secondary">
        Institution administrators can see every request but don&apos;t decide them: the realm only lets the department&apos;s officers and administrators record decisions.
      </p>
    );
  }

  const available = ACTION_BUTTONS.filter((b) => actions.find((a) => a.action === b.action)?.allowed);
  const spec = chosen ? MESSAGE[chosen] : undefined;

  if (pending && stage.kind === "idle") {
    return (
      <Alert tone="warning" title="You have an unconfirmed transaction">
        <p className="flex items-center gap-2"><Hourglass className="size-4" aria-hidden />{actionLabel(pending.action)} was prepared but hasn&apos;t been confirmed by the realm.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => void controls.resume(pending.action, pending.id)}>Check the realm</Button>
          <Button size="sm" variant="ghost" onClick={() => void controls.discard(pending.id)}>It wasn&apos;t sent: discard</Button>
        </div>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      {stage.kind === "idle" || stage.kind === "failed" ? (
        available.length === 0 ? (
          <p className="text-sm text-ink-secondary">{explainNone(actions)}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {available.map((b) => (
              <Button
                key={b.action}
                size="sm"
                variant={chosen === b.action ? "primary" : b.tone === "danger" ? "danger" : "secondary"}
                aria-pressed={chosen === b.action}
                onClick={() => { setChosen(b.action); controls.reset(); }}
              >
                {b.label}
              </Button>
            ))}
          </div>
        )
      ) : null}

      {chosen && (stage.kind === "idle" || stage.kind === "failed") && (
        <form
          className="space-y-3 rounded-lg border border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void controls.prepare(chosen, { message: message.trim() || undefined, note: note.trim() || undefined });
          }}
        >
          {spec && (
            <label className="block text-sm">
              <span className="font-medium text-ink">{spec.label}</span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required={spec.required}
                minLength={spec.required ? 10 : undefined}
                maxLength={2000}
                rows={3}
                placeholder={spec.placeholder}
                className="mt-1 w-full rounded-lg border border-line-strong bg-surface p-2.5 text-sm text-ink"
              />
            </label>
          )}
          <label className="block text-sm">
            <span className="font-medium text-ink">Internal note (staff only, optional)</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={4000}
              rows={2}
              className="mt-1 w-full rounded-lg border border-line-strong bg-surface p-2.5 text-sm text-ink"
            />
          </label>
          <p className="text-xs text-ink-tertiary">
            Next you&apos;ll see the exact realm call and network fee, then approve it in Adena. Nothing changes until the realm confirms it.
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm">Review transaction</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setChosen(null); controls.reset(); }}>Cancel</Button>
          </div>
        </form>
      )}

      <TransactionStatus
        stage={stage}
        controls={{ ...controls, reset: () => { controls.reset(); setChosen(null); setMessage(""); setNote(""); } }}
      />
    </div>
  );
}

function explainNone(actions: Availability[]): string {
  const reasons = new Set(actions.filter((a) => !["ASSIGN", "UNASSIGN"].includes(a.action)).map((a) => a.reason));
  for (const r of ["NOT_ANCHORED", "TERMINAL_STATE", "NOT_ASSIGNEE", "SELF_ACTION", "OUT_OF_SCOPE", "FORBIDDEN"]) {
    if (reasons.has(r)) return UNAVAILABLE_REASONS[r];
  }
  return "No decision is available at this status. The request is waiting on the student or on another step.";
}
