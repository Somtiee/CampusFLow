"use client";

import { Ban } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { OwnerTxStatus } from "./owner-tx-status";
import { useOwnerAction } from "./use-owner-action";

/**
 * Cancel a request (realm CancelRequest). The realm allows it only for the
 * request's own student and only before a decision (SUBMITTED, UNDER_REVIEW,
 * NEEDS_INFORMATION); the page shows this panel only then, and the server
 * checks again against the realm. An optional reason stays private: one salted
 * commitment to it is created when the cancellation is prepared and the realm
 * must record exactly that commitment.
 */
export function CancelPanel({ requestId, pendingActionId }: { requestId: string; pendingActionId: string | null }) {
  const tx = useOwnerAction(`/api/requests/${requestId}/cancel`);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const checked = useRef(false);

  useEffect(() => {
    if (pendingActionId && !checked.current) {
      checked.current = true;
      void tx.resume(pendingActionId);
    }
  }, [pendingActionId, tx]);

  const busy = tx.stage.kind === "preparing" || tx.stage.kind === "signing" || tx.stage.kind === "confirming";

  return (
    <Card>
      <div className="border-b border-line px-5 pt-5 pb-3">
        <h3 className="text-sm font-semibold text-ink">Cancel this request</h3>
        <p className="mt-1 text-xs text-ink-secondary">
          You can cancel until a decision is made. Cancelling is recorded on the realm and can&apos;t be undone.
        </p>
      </div>
      <CardBody className="space-y-3">
        <OwnerTxStatus
          stage={tx.stage}
          verb="Cancel request"
          onSign={() => void tx.sign()}
          onCancel={() => void tx.cancel()}
          onRecheck={() => void tx.recheck()}
          onDismiss={() => void tx.cancel()}
        />
        {(tx.stage.kind === "idle" || (tx.stage.kind === "failed" && !tx.stage.pending)) && (
          <Button variant="danger" size="sm" leadingIcon={<Ban className="size-4" />} onClick={() => setOpen(true)} disabled={busy}>
            Cancel request…
          </Button>
        )}
      </CardBody>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Cancel this request?"
        description="The request will be closed and staff will stop working on it. This is recorded on the realm and can't be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Keep the request</Button>
            <Button
              variant="danger"
              onClick={() => {
                setOpen(false);
                void tx.prepare(reason.trim() ? { reason: reason.trim() } : {});
              }}
            >
              Continue to Adena
            </Button>
          </>
        }
      >
        <label className="block text-sm">
          <span className="text-ink">Reason (optional, private)</span>
          <textarea
            className="mt-1 block w-full rounded-md border border-line bg-surface p-2 text-sm text-ink"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <span className="mt-1 block text-xs text-ink-tertiary">Only a hash of your reason goes on chain.</span>
        </label>
      </Dialog>
    </Card>
  );
}
