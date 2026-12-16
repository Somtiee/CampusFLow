"use client";

import { CheckCircle2, ExternalLink, FileText, Loader2, Lock, ShieldCheck, ShieldX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/http/fetch-json";
import { actionLabel } from "@/lib/services/staff-actions";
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

// ── Documents: short-lived private links + review ───────────────────────────
interface DocumentRow {
  id: string; name: string; mime_type: string; size_bytes: number; purpose: string;
  review: { status: string; note: string | null; reviewer: string; at: string } | null;
}

const REVIEW_TONE = { ACCEPTED: "success", REJECTED: "danger", NEEDS_REPLACEMENT: "warning" } as const;
const REVIEW_LABEL: Record<string, string> = { ACCEPTED: "Accepted", REJECTED: "Rejected", NEEDS_REPLACEMENT: "Needs replacement" };

export function DocumentList({ requestId, documents, canReview }: { requestId: string; documents: DocumentRow[]; canReview: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {documents.map((d) => <DocumentItem key={d.id} requestId={requestId} doc={d} canReview={canReview} />)}
    </ul>
  );
}

function DocumentItem({ requestId, doc, canReview }: { requestId: string; doc: DocumentRow; canReview: boolean }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<null | "ACCEPTED" | "REJECTED" | "NEEDS_REPLACEMENT">(null);
  const [note, setNote] = useState("");

  async function open() {
    setOpening(true);
    setError(null);
    // Open the tab synchronously so pop-up blockers allow it; point it at the signed URL once issued.
    const tab = window.open("about:blank", "_blank");
    try {
      const { url } = await fetchJson<{ url: string; expiresAt: string }>(`/api/documents/${doc.id}`);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : "Couldn't open the document.");
    } finally {
      setOpening(false);
    }
  }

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
          <span className="text-xs text-ink-tertiary">{Math.max(1, Math.round(doc.size_bytes / 1024))} KB</span>
        </span>
        <span className="flex items-center gap-2">
          {doc.review
            ? <Badge tone={REVIEW_TONE[doc.review.status as keyof typeof REVIEW_TONE] ?? "neutral"}>{REVIEW_LABEL[doc.review.status] ?? doc.review.status}</Badge>
            : <Badge tone="pending">Not reviewed</Badge>}
          <Button size="sm" variant="ghost" onClick={() => void open()} disabled={opening}
            trailingIcon={opening ? <Loader2 className="size-3.5 animate-spin" /> : <ExternalLink className="size-3.5" />}>
            Open
          </Button>
        </span>
      </div>
      {doc.review?.note && <p className="text-xs text-ink-secondary">“{doc.review.note}” · {shortenAddress(doc.review.reviewer, 4)}</p>}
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
    </li>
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
        <>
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
        </>
      )}
    </div>
  );
}
