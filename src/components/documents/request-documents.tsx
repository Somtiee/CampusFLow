"use client";

import { Eye, FileText, Lock } from "lucide-react";
import { useState } from "react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatBytes } from "@/lib/storage/documents";
import { DocumentViewer } from "./document-viewer";

export interface RequestDocumentItem {
  id: string;
  name: string;
  mimeType: string;
  purpose: string;
  requirementCode?: string | null;
  sizeBytes?: number;
  reviewStatus?: string | null;
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  ACCEPTED: { label: "Accepted", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  NEEDS_REPLACEMENT: { label: "Needs replacement", tone: "warning" },
};
const REVIEW_SET = new Set(["ACCEPTED", "REJECTED", "NEEDS_REPLACEMENT"]);

/**
 * Documents attached to a request, for the student or staff view. Previews
 * open the protected DocumentViewer, which fetches a short-lived signed URL
 * from the server after authorisation. A staff review note is never shown
 * here: the student only sees the review status.
 */
export function RequestDocuments({
  documents,
  emptyText = "No documents attached.",
  showRequirement = true,
}: {
  documents: readonly RequestDocumentItem[];
  emptyText?: string;
  showRequirement?: boolean;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [openName, setOpenName] = useState<string>("");

  if (documents.length === 0) return <p className="text-sm text-ink-secondary">{emptyText}</p>;

  return (
    <>
      <ul className="space-y-2 text-sm">
        {documents.map((d) => {
          const review = d.reviewStatus ? STATUS[d.reviewStatus] : null;
          return (
            <li key={d.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="flex min-w-0 items-start gap-2">
                  <FileText className="mt-0.5 size-4 shrink-0 text-ink-tertiary" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-ink">{d.name}</span>
                    <span className="block text-xs text-ink-tertiary">
                      {d.sizeBytes !== undefined ? `${formatBytes(d.sizeBytes)} · ` : ""}{d.mimeType}
                      {showRequirement && d.requirementCode && <> · requirement {d.requirementCode}</>}
                    </span>
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {review
                    ? <Badge tone={review.tone}>{review.label}</Badge>
                    : <Badge tone="pending">Awaiting review</Badge>}
                  <Button size="sm" variant="secondary" leadingIcon={<Eye className="size-3.5" />}
                    onClick={() => { setOpenId(d.id); setOpenName(d.name); }}>
                    View
                  </Button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={openId !== null}
        onClose={() => setOpenId(null)}
        title={openName || "Document"}
        description="Private document — the link is short-lived and only issued after authorisation."
        size="lg"
      >
        {openId && <DocumentViewer documentId={openId} />}
      </Dialog>
    </>
  );
}

/** Keeps the "locked" glyph import used in the staff view meaningful. */
export function DocumentPrivacyHint() {
  return (
    <p className="flex items-start gap-1.5 text-xs text-ink-tertiary">
      <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      Documents are private. Links expire after about a minute and are issued only after authorisation.
    </p>
  );
}

export function reviewStatusLabel(status: string | null | undefined): string {
  if (!status || !REVIEW_SET.has(status)) return "Awaiting review";
  return STATUS[status].label;
}
