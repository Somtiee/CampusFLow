"use client";

import { CheckCircle2, Eye, FileText, Loader2, Lock, ShieldCheck, ShieldX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DocumentViewer } from "@/components/documents/document-viewer";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { fetchJson } from "@/lib/http/fetch-json";
import { actionLabel } from "@/lib/services/staff-actions";
import { formatBytes } from "@/lib/storage/documents";
import { shortenAddress } from "@/lib/wallet/address";

// ── Internal notes (off-chain, staff only) ──────────────────────────────────
export function InternalNoteForm({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "saving" } | { kind: "error"; message: string }>({ kind: "idle" });
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setState({ kind: "saving" });
        try {
          await fetchJson(`/api/staff/requests/${requestId}/notes`, { method: "POST", body: { body } });
          setBody("");
          setState({ kind: "idle" });
          router.refresh();
        } catch (error) {
          setState({ kind: "error", message: error instanceof Error ? error.message : "Couldn't save the note." });
        }
      }}
    >
      <label className="sr-only" htmlFor={`note-${requestId}`}>Internal note</label>
      <textarea
        id={`note-${requestId}`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={4000}
        required
        placeholder="Visible to staff of this department only. Never shown to the student, never put on chain."
        className="w-full rounded-lg border border-line-strong bg-surface p-2.5 text-sm text-ink"
      />
      {state.kind === "error" && <p className="text-xs text-danger">{state.message}</p>}
      <Button type="submit" size="sm" variant="secondary" disabled={state.kind === "saving" || !body.trim()}
        leadingIcon={state.kind === "saving" ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}>
        Add internal note
      </Button>
    </form>
  );
}

// ── Documents: protected viewer + review + missing evidence ─────────────────
export interface StaffDocumentRow {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  purpose: string;
  requirement_code?: string | null;
  review: { status: string; note: string | null; reviewer: string; at: string } | null;
}

export interface StaffRequirementRow {
  code: string;
  label: string;
  kind: string;
  required: boolean;
  document_purpose: string | null;
  provided: boolean | null;
  missing_requested?: boolean | null;
}

const REVIEW_TONE = { ACCEPTED: "success", REJECTED: "danger", NEEDS_REPLACEMENT: "warning" } as const;
const REVIEW_LABEL: Record<string, string> = { ACCEPTED: "Accepted", REJECTED: "Rejected", NEEDS_REPLACEMENT: "Needs replacement" };

export function DocumentList({
  requestId, documents, requirements = [], canReview,
}: {
  requestId: string;
  documents: StaffDocumentRow[];
  requirements?: StaffRequirementRow[];
  canReview: boolean;
}) {
  const missingable = requirements.filter((r) => r.kind === "DOCUMENT" && r.document_purpose !== "ADMIN_ATTACHMENT");
  return (
    <div className="space-y-3">
      {documents.length > 0 ? (
        <ul className="divide-y divide-line">
          {documents.map((d) => (
            <DocumentItem key={d.id} requestId={requestId} doc={d} canReview={canReview} />
          ))}
        </ul>
      ) : (
        <p className="px-5 text-sm text-ink-secondary">No documents attached.</p>
      )}
      {missingable.length > 0 && (
        <MissingEvidencePanel requestId={requestId} requirements={missingable} canReview={canReview} />
      )}
    </div>
  );
}

function DocumentItem({ requestId, doc, canReview }: { requestId: string; doc: StaffDocumentRow; canReview: boolean }) {
  const router = useRouter();
  const [viewing, setViewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<null | "ACCEPTED" | "REJECTED" | "NEEDS_REPLACEMENT">(null);
  const [note, setNote] = useState("");

  async function submitReview(status: "ACCEPTED" | "REJECTED" | "NEEDS_REPLACEMENT") {
    setError(null);
    try {
      await fetchJson(`/api/staff/requests/${requestId}/documents/${doc.id}/review`, {
        method: "POST", body: { status, note: note.trim() || undefined },
      });
      setReviewing(null);
      setNote("");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the review.");
    }
  }

  return (
    <li className="space-y-2 px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <FileText className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
          <span className="truncate text-ink">{doc.name}</span>
          <span className="text-xs text-ink-tertiary">{formatBytes(doc.size_bytes)}</span>
          {doc.requirement_code && <span className="text-xs text-ink-tertiary">· {doc.requirement_code}</span>}
        </span>
        <span className="flex items-center gap-2">
          {doc.review
            ? <Badge tone={REVIEW_TONE[doc.review.status as keyof typeof REVIEW_TONE] ?? "neutral"}>{REVIEW_LABEL[doc.review.status] ?? doc.review.status}</Badge>
            : <Badge tone="pending">Not reviewed</Badge>}
          <Button size="sm" variant="secondary" onClick={() => setViewing(true)} leadingIcon={<Eye className="size-3.5" />}>
            Review
          </Button>
        </span>
      </div>
      {doc.review?.note && <p className="text-xs text-ink-secondary">“{doc.review.note}” · {shortenAddress(doc.review.reviewer, 4)} (staff only)</p>}
      {canReview && (
        reviewing ? (
          <div className="space-y-2 rounded-lg border border-line p-3">
            {reviewing !== "ACCEPTED" && (
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} required
                placeholder="What's wrong with it? (staff only; tell the student via Request information)"
                className="w-full rounded-lg border border-line-strong bg-surface p-2 text-sm text-ink" />
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void submitReview(reviewing)} disabled={reviewing !== "ACCEPTED" && !note.trim()}>
                Save: {REVIEW_LABEL[reviewing]}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReviewing(null)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setReviewing("ACCEPTED")}>Accept</Button>
            <Button size="sm" variant="secondary" onClick={() => setReviewing("NEEDS_REPLACEMENT")}>Needs replacement</Button>
            <Button size="sm" variant="ghost" onClick={() => setReviewing("REJECTED")}>Reject document</Button>
          </div>
        )
      )}
      {error && <p className="text-xs text-danger">{error}</p>}

      <Dialog
        open={viewing}
        onClose={() => setViewing(false)}
        title={doc.name}
        description="Private document — preview, metadata and download via a short-lived signed link."
        size="lg"
      >
        <DocumentViewer documentId={doc.id} />
        {canReview && (
          <div className="mt-4 border-t border-line pt-4">
            <p className="mb-2 text-sm font-medium text-ink">Record a review</p>
            {reviewing ? (
              <div className="space-y-2">
                {reviewing !== "ACCEPTED" && (
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} required
                    placeholder="What's wrong with it? (staff only)"
                    className="w-full rounded-lg border border-line-strong bg-surface p-2 text-sm text-ink" />
                )}
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void submitReview(reviewing)} disabled={reviewing !== "ACCEPTED" && !note.trim()}>
                    Save: {REVIEW_LABEL[reviewing]}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setReviewing(null)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => setReviewing("ACCEPTED")}>Accept</Button>
                <Button size="sm" variant="secondary" onClick={() => setReviewing("NEEDS_REPLACEMENT")}>Needs replacement</Button>
                <Button size="sm" variant="ghost" onClick={() => setReviewing("REJECTED")}>Reject document</Button>
              </div>
            )}
            {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          </div>
        )}
      </Dialog>
    </li>
  );
}

function MissingEvidencePanel({
  requestId, requirements, canReview,
}: {
  requestId: string;
  requirements: StaffRequirementRow[];
  canReview: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const missing = requirements.filter((r) => r.missing_requested && !r.provided);

  if (!canReview) {
    return missing.length > 0 ? (
      <div className="px-5 pb-3">
        <p className="text-xs text-ink-secondary">
          Missing evidence recorded for: {missing.map((r) => r.label).join(", ")}.
        </p>
      </div>
    ) : null;
  }

  async function submit() {
    if (!selected || !note.trim()) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fetchJson(`/api/staff/requests/${requestId}/documents/missing`, {
        method: "POST", body: { requirementCode: selected, note: note.trim() },
      });
      setNote("");
      setSelected("");
      setDone("Missing evidence recorded. The note stays staff-only.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't record the missing evidence.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-t border-line px-5 py-3">
      <p className="text-sm font-medium text-ink">Request missing evidence</p>
      {missing.length > 0 && (
        <ul className="space-y-1 text-xs text-ink-secondary">
          {missing.map((r) => (
            <li key={r.code}>Requested: {r.label} ({r.code})</li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
        <select value={selected} onChange={(e) => setSelected(e.target.value)} aria-label="Requirement missing evidence"
          className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink">
          <option value="">Choose requirement…</option>
          {requirements.map((r) => (
            <option key={r.code} value={r.code}>{r.label}{r.provided ? " (provided)" : ""}</option>
          ))}
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="What's missing? (staff-only note)"
          aria-label="Missing evidence note"
          className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink" />
        <Button size="sm" variant="secondary" onClick={() => void submit()} disabled={busy || !selected || !note.trim()}
          leadingIcon={busy ? <Loader2 className="size-3.5 animate-spin" /> : undefined}>
          Record missing
        </Button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      {done && <p className="text-xs text-success">{done}</p>}
      <p className="text-xs text-ink-tertiary">
        Staff-only. Tell the student through a request-information message or reject the document with a reason.
      </p>
    </div>
  );
}

// ── On-chain audit verification ─────────────────────────────────────────────
interface Verification {
  commitmentMatches: boolean;
  allVerified: boolean;
  entries: { seq: number; height: number; action: string; from: string; to: string; actor: string; commitment: string; verified: boolean }[];
}

export function AuditVerifier({ requestId }: { requestId: string }) {
  const [state, setState] = useState<{ kind: "idle" | "loading" } | { kind: "done"; v: Verification } | { kind: "error"; message: string }>({ kind: "idle" });
  return (
    <div className="space-y-3">
      <Button size="sm" variant="secondary" disabled={state.kind === "loading"}
        leadingIcon={state.kind === "loading" ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
        onClick={async () => {
          setState({ kind: "loading" });
          try {
            setState({ kind: "done", v: await fetchJson<Verification>(`/api/staff/requests/${requestId}/audit`, { timeoutMs: 45_000 }) });
          } catch (e) {
            setState({ kind: "error", message: e instanceof Error ? e.message : "Verification failed." });
          }
        }}>
        Verify against the realm
      </Button>
      {state.kind === "error" && <Alert tone="danger" title="Couldn't verify">{state.message}</Alert>}
      {state.kind === "done" && (
        <div className="space-y-3">
          <Alert tone={state.v.allVerified && state.v.commitmentMatches ? "success" : "danger"}
            title={state.v.allVerified && state.v.commitmentMatches ? "Audit trail verified" : "Verification failed"}>
            {state.v.allVerified ? "Every entry's hash and link recomputes on the realm (VerifyAuditChain)." : "At least one entry doesn't recompute: treat this history as untrusted and escalate."}
            {" "}{state.v.commitmentMatches ? "The current submission matches its on-chain commitment." : "The stored submission does NOT match its on-chain commitment."}
          </Alert>
          <ol className="space-y-1.5 text-xs">
            {state.v.entries.map((e) => (
              <li key={e.seq} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  {e.verified ? <CheckCircle2 className="size-3.5 text-success" aria-label="verified" /> : <ShieldX className="size-3.5 text-danger" aria-label="not verified" />}
                  <span className="font-mono text-ink-tertiary">#{e.seq}</span>
                  <span className="text-ink">{actionLabel(e.action)}</span>
                </span>
                <span className="font-mono text-ink-tertiary">block {e.height} · {shortenAddress(e.actor, 4)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
