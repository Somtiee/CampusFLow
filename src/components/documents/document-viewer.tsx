"use client";

import { AlertTriangle, Download, ExternalLink, FileText, Image as ImageIcon, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { formatBytes } from "@/lib/storage/documents";

/**
 * Protected document viewer. Fetches a short-lived signed URL from the server
 * after the server has authorised the read (and audited it), then previews
 * PDFs/images inline in a sandboxed frame or <img>, with a separate download
 * link that forces Content-Disposition: attachment. No permanent public URL is
 * ever used and no bytes pass through CampusFlow.
 */

export interface DocumentMetadata {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
  purpose?: string;
  serviceCode?: string | null;
  requirementCode?: string | null;
  createdAt?: string;
  reviewStatus?: string | null;
  isOwner?: boolean;
}

interface ViewResponse {
  url: string;
  expiresAt: string;
  name: string;
  mimeType: string;
  previewable: boolean;
  metadata: DocumentMetadata;
}

const REVIEW_LABEL: Record<string, { label: string; tone: Tone }> = {
  ACCEPTED: { label: "Accepted", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  NEEDS_REPLACEMENT: { label: "Needs replacement", tone: "warning" },
  MISSING: { label: "Missing", tone: "warning" },
};

function accessErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "UNAUTHENTICATED" || error.status === 401) return "Your session has ended. Sign in again to view this document.";
    if (error.code === "FORBIDDEN" || error.status === 403) return "You don't have permission to view this document.";
    if (error.code === "NOT_FOUND" || error.status === 404) return "This document doesn't exist or was removed.";
    return error.message;
  }
  return "Couldn't load the document.";
}

export function DocumentViewer({
  documentId,
  className,
  heading = true,
}: {
  documentId: string;
  className?: string;
  heading?: boolean;
}) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ready"; data: ViewResponse } | { kind: "error"; message: string }>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await fetchJson<ViewResponse>(`/api/documents/${documentId}`);
      setState({ kind: "ready", data });
      setExpired(false);
    } catch (error) {
      setState({ kind: "error", message: accessErrorMessage(error) });
    }
  }, [documentId]);

  useEffect(() => {
    let cancelled = false;
    fetchJson<ViewResponse>(`/api/documents/${documentId}`).then(
      (data) => {
        if (cancelled) return;
        setState({ kind: "ready", data });
        setExpired(false);
      },
      (error: unknown) => {
        if (cancelled) return;
        setState({ kind: "error", message: accessErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  function retry() {
    setState({ kind: "loading" });
    setExpired(false);
    void load();
  }

  // Mark the short-lived link as expired locally so the user sees a clear message.
  useEffect(() => {
    if (state.kind !== "ready") return;
    const ms = new Date(state.data.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => setExpired(true), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [state]);

  async function refreshLink() {
    setRefreshing(true);
    try {
      const data = await fetchJson<ViewResponse>(`/api/documents/${documentId}`);
      setState({ kind: "ready", data });
      setExpired(false);
    } catch (error) {
      setState({ kind: "error", message: accessErrorMessage(error) });
    } finally {
      setRefreshing(false);
    }
  }

  async function download() {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetchJson<{ url: string }>(`/api/documents/${documentId}?download=1`);
      window.location.assign(res.url);
    } catch (error) {
      setDownloadError(accessErrorMessage(error));
    } finally {
      setDownloading(false);
    }
  }

  if (state.kind === "loading") {
    return (
      <div className={className}>
        <p className="flex items-center gap-2 text-sm text-ink-secondary" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading a private, short-lived link…
        </p>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className={className}>
        <Alert tone="danger" title="Can't open this document" live>
          <p>{state.message}</p>
          <div className="mt-2">
            <Button size="sm" variant="secondary" onClick={retry} leadingIcon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
          </div>
        </Alert>
      </div>
    );
  }

  const meta = state.data.metadata;
  const review = meta.reviewStatus ? REVIEW_LABEL[meta.reviewStatus] : null;
  const isImage = state.data.mimeType.startsWith("image/");
  const isPdf = state.data.mimeType === "application/pdf";

  return (
    <div className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {heading && (
            <p className="flex items-center gap-2 font-medium text-ink">
              {isImage ? <ImageIcon className="size-4 shrink-0 text-ink-tertiary" aria-hidden /> : <FileText className="size-4 shrink-0 text-ink-tertiary" aria-hidden />}
              <span className="truncate">{meta.name}</span>
            </p>
          )}
          <p className="mt-0.5 text-xs text-ink-tertiary">
            {formatBytes(meta.sizeBytes)} · {state.data.mimeType}
            {meta.requirementCode && <> · requirement {meta.requirementCode}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {review && <Badge tone={review.tone}>{review.label}</Badge>}
          <Badge tone="success"><ShieldCheck className="size-3" aria-hidden /> Private · short-lived link</Badge>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void refreshLink()} disabled={refreshing}
          leadingIcon={refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}>
          Refresh link
        </Button>
        <Button size="sm" variant="primary" onClick={() => void download()} disabled={downloading}
          leadingIcon={downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}>
          Download
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.open(state.data.url, "_blank", "noopener,noreferrer")}
          trailingIcon={<ExternalLink className="size-3.5" />}>
          Open in new tab
        </Button>
      </div>

      {expired && (
        <Alert tone="warning" title="This preview link has expired" className="mt-3">
          Short-lived links expire after a minute. Refresh the link to view the document again.
          <div className="mt-2">
            <Button size="sm" variant="secondary" onClick={() => void refreshLink()} loading={refreshing}>
              Refresh link
            </Button>
          </div>
        </Alert>
      )}
      {downloadError && <Alert tone="danger" title="Download failed" className="mt-3">{downloadError}</Alert>}

      <div className="mt-4 overflow-hidden rounded-lg border border-line bg-surface-muted">
        {!expired && isPdf && (
          <iframe
            title={`Preview of ${meta.name}`}
            src={state.data.url}
            className="h-[70vh] max-h-[720px] w-full bg-white"
            sandbox="allow-same-origin allow-scripts"
          />
        )}
        {!expired && isImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={state.data.url}
            alt={`Preview of ${meta.name}`}
            className="mx-auto max-h-[70vh] w-auto max-w-full object-contain"
          />
        )}
        {!expired && !isPdf && !isImage && (
          <div className="flex items-center gap-2 p-6 text-sm text-ink-secondary">
            <AlertTriangle className="size-4" aria-hidden /> This file type can be downloaded but not previewed.
          </div>
        )}
        {expired && (
          <div className="flex items-center gap-2 p-6 text-sm text-ink-secondary">
            <AlertTriangle className="size-4" aria-hidden /> Link expired — refresh to preview again.
          </div>
        )}
      </div>

      <dl className="mt-4 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
        <Meta label="Document name" value={meta.name} />
        <Meta label="Content type" value={meta.mimeType} />
        <Meta label="Size" value={formatBytes(meta.sizeBytes)} />
        {meta.createdAt && <Meta label="Uploaded" value={new Date(meta.createdAt).toLocaleString()} />}
        {meta.purpose && <Meta label="Purpose" value={meta.purpose} />}
        {meta.requirementCode && <Meta label="Requirement" value={meta.requirementCode} />}
        {meta.sha256 && <Meta label="SHA-256" value={`${meta.sha256.slice(0, 16)}…`} mono />}
        <Meta label="Link expires" value={new Date(state.data.expiresAt).toLocaleTimeString()} />
      </dl>
    </div>
  );
}

function Meta({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-tertiary">{label}</dt>
      <dd className={"truncate text-ink " + (mono ? "font-mono" : "")} title={value}>{value}</dd>
    </div>
  );
}
