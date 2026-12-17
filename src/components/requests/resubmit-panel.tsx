"use client";

import { useEffect, useRef, useState } from "react";
import type { UploadedDocument } from "@/components/documents/document-uploader";
import { ServiceForm } from "@/components/requests/service-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import type { RequestServiceCode } from "@/lib/services/catalogue";
import type { DocumentRequirement } from "@/lib/services/requirements";
import { OwnerTxStatus } from "./owner-tx-status";
import { useOwnerAction } from "./use-owner-action";

/**
 * The student's answer to "information requested": a new revision of the
 * form, sent with the realm's ResubmitRequest. Until the realm records it the
 * revision is only PENDING: the request keeps its confirmed status,
 * commitment and previous revision. `pendingActionId` is an earlier
 * resubmission that was prepared but not yet seen on the realm.
 */
export function ResubmitPanel({
  requestId, serviceCode, pendingActionId, requirements = [], existingDocuments = [],
}: {
  requestId: string;
  serviceCode: RequestServiceCode;
  pendingActionId: string | null;
  requirements?: readonly DocumentRequirement[];
  /** Documents already attached to the request (they stay usable evidence). */
  existingDocuments?: readonly UploadedDocument[];
}) {
  const tx = useOwnerAction(`/api/requests/${requestId}/resubmit`);
  const checked = useRef(false);
  const [documents, setDocuments] = useState<UploadedDocument[]>([...existingDocuments]);
  const [uploading, setUploading] = useState(false);

  // An earlier resubmission may already be on the realm: ask before offering anything else.
  useEffect(() => {
    if (pendingActionId && !checked.current) {
      checked.current = true;
      void tx.resume(pendingActionId);
    }
  }, [pendingActionId, tx]);

  const busy = tx.stage.kind === "preparing" || tx.stage.kind === "signing" || tx.stage.kind === "confirming";
  const showForm = tx.stage.kind === "idle" || (tx.stage.kind === "failed" && !tx.stage.pending);

  if (tx.stage.kind === "confirmed") {
    return <OwnerTxStatus stage={tx.stage} verb="Send" onSign={() => {}} onCancel={() => {}} onRecheck={() => {}} onDismiss={() => {}} />;
  }

  return (
    <Card>
      <div className="border-b border-line px-5 pt-5 pb-3">
        <h3 className="text-sm font-semibold text-ink">Respond with updated information</h3>
        <p className="mt-1 text-xs text-ink-secondary">
          Your updated details stay private. The realm records a <code className="font-mono">ResubmitRequest</code> with
          a commitment (a hash) to them. Nothing changes until the realm records it.
        </p>
      </div>
      <CardBody className="space-y-4">
        {pendingActionId && tx.stage.kind === "failed" && tx.stage.pending && (
          <Alert tone="info" title="An earlier response is waiting">
            You prepared a response that the realm hasn&apos;t recorded.
            <div className="mt-2">
              <Button size="sm" variant="ghost" onClick={() => void tx.discard(pendingActionId)}>Discard it and start again</Button>
            </div>
          </Alert>
        )}
        <OwnerTxStatus
          stage={tx.stage}
          verb="Send"
          onSign={() => void tx.sign()}
          onCancel={() => void tx.cancel()}
          onRecheck={() => void tx.recheck()}
          onDismiss={() => void tx.cancel()}
        />
        {showForm && (
          <ServiceForm
            serviceCode={serviceCode}
            requirements={requirements}
            documents={documents}
            onDocumentsChange={setDocuments}
            onDocumentsUploadingChange={setUploading}
            disabled={busy || uploading}
            onSubmit={async (payload, documentIds) => {
              // Documents already attached to this request stay attached; the
              // revision carries the full evidence set and the server attaches
              // any newly uploaded ids when the realm confirms the resubmission.
              await tx.prepare({ serviceCode, payload, documentIds });
            }}
          />
        )}
      </CardBody>
    </Card>
  );
}
