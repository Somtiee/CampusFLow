"use client";

import { CheckCircle2, Eye, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { activeWalletHeaders, ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import type { DocumentRequirement } from "@/lib/services/requirements";
import { formatBytes, precheckUploadFile, UPLOAD_ACCEPT } from "@/lib/storage/documents";
import { DocumentViewer } from "./document-viewer";

/**
 * Reusable secure document upload for request evidence.
 *
 * For each configured requirement the student can upload a PDF, JPEG or PNG.
 * The file goes straight to POST /api/documents with progress and retry; the
 * server authenticates, rate-limits, sniffs the actual bytes, hashes the
 * content, stores it in a private bucket and registers the catalogue link.
 * Nothing here confers access: the server is the authority.
 */

export interface UploadedDocument {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  requirementCode: string;
  serviceCode: string;
  uploadedAt: string;
}

type SlotState =
  | { kind: "empty" }
  | { kind: "uploading"; progress: number; file: { name: string; size: number } }
  | { kind: "done"; document: UploadedDocument }
  | { kind: "error"; message: string; code?: string; retryFile?: File };

type TransientSlot = Extract<SlotState, { kind: "uploading" | "error" }>;

export function DocumentUploader({
  serviceCode,
  requirements,
  value,
  onChange,
  disabled = false,
  maxBytes,
  allowRemoval = true,
}: {
  serviceCode: string;
  requirements: readonly DocumentRequirement[];
  /** Documents already uploaded (one per requirement code; every slot holds at most one). */
  value: readonly UploadedDocument[];
  onChange: (next: UploadedDocument[]) => void;
  disabled?: boolean;
  maxBytes?: number;
  allowRemoval?: boolean;
}) {
  // Uploading/error states are transient; "done" is derived from the value.
  const [transient, setTransient] = useState<Record<string, TransientSlot>>({});
  const [conflict, setConflict] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  function slotFor(code: string): SlotState {
    const active = transient[code];
    if (active) return active;
    const existing = value.find((d) => d.requirementCode === code);
    return existing ? { kind: "done", document: existing } : { kind: "empty" };
  }

  const updateDocument = useCallback(
    (requirementCode: string, doc: UploadedDocument | null) => {
      const others = value.filter((d) => d.requirementCode !== requirementCode);
      onChange(doc ? [...others, doc] : others);
    },
    [onChange, value],
  );

  function clearTransient(code: string) {
    setTransient((s) => {
      if (!(code in s)) return s;
      const next = { ...s };
      delete next[code];
      return next;
    });
  }

  async function upload(requirement: DocumentRequirement, file: File, onProgress: (p: number) => void): Promise<UploadedDocument> {
    const form = new FormData();
    form.set("file", file);
    form.set("purpose", requirement.documentPurpose);
    form.set("serviceCode", serviceCode);
    form.set("requirementCode", requirement.code);
    return new Promise<UploadedDocument>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/documents");
      xhr.withCredentials = true;
      for (const [k, v] of Object.entries(activeWalletHeaders())) xhr.setRequestHeader(k, v);
      xhr.responseType = "json";
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onerror = () => reject(new ApiRequestError("NETWORK", "Couldn't reach CampusFlow. Check your connection and try again.", 0));
      xhr.onabort = () => reject(new ApiRequestError("SERVICE_UNAVAILABLE", "The upload was cancelled.", 0));
      xhr.onload = () => {
        const body = xhr.response as { error?: { code: string; message: string; fields?: Record<string, string> } } | null;
        if (xhr.status >= 200 && xhr.status < 300 && body && !("error" in body)) {
          const res = body as unknown as { id: string; name: string; mimeType: string; size: number; purpose: string; serviceCode: string | null; requirementCode: string | null };
          onProgress(100);
          resolve({
            id: res.id,
            name: res.name,
            mimeType: res.mimeType,
            size: res.size,
            serviceCode: res.serviceCode ?? serviceCode,
            requirementCode: res.requirementCode ?? requirement.code,
            uploadedAt: new Date().toISOString(),
          });
          return;
        }
        if (body && "error" in body && body.error) {
          reject(new ApiRequestError(body.error.code as ApiRequestError["code"], body.error.message, xhr.status, body.error.fields, body));
          return;
        }
        reject(new ApiRequestError("SERVICE_UNAVAILABLE", "Upload failed. Try again.", xhr.status));
      };
      xhr.send(form);
    });
  }

  async function startUpload(requirement: DocumentRequirement, file: File) {
    const checked = precheckUploadFile({ name: file.name, type: file.type, size: file.size }, maxBytes);
    if (!checked.ok) {
      setTransient((s) => ({ ...s, [requirement.code]: { kind: "error", message: checked.message, code: checked.code } }));
      return;
    }
    setTransient((s) => ({ ...s, [requirement.code]: { kind: "uploading", progress: 0, file: { name: file.name, size: file.size } } }));
    try {
      const doc = await upload(requirement, file, (p) =>
        setTransient((s) => (s[requirement.code]?.kind === "uploading" ? { ...s, [requirement.code]: { ...(s[requirement.code] as Extract<TransientSlot, { kind: "uploading" }>), progress: p } } : s)),
      );
      clearTransient(requirement.code);
      updateDocument(requirement.code, doc);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed. Try again.";
      const code = error instanceof ApiRequestError ? error.code : undefined;
      setTransient((s) => ({ ...s, [requirement.code]: { kind: "error", message, code, retryFile: file } }));
    }
  }

  async function remove(requirement: DocumentRequirement, doc: UploadedDocument) {
    setConflict(null);
    try {
      await fetchJson(`/api/documents/${doc.id}`, { method: "DELETE" });
      clearTransient(requirement.code);
      updateDocument(requirement.code, null);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "DOCUMENT_COMMITTED") {
        setConflict("That document is part of a confirmed request and can no longer be removed.");
        return;
      }
      // The uploaded document stays in the value so the form does not lose it.
      setConflict(error instanceof Error ? error.message : "Couldn't remove the document.");
    }
  }

  if (requirements.length === 0) {
    return (
      <p className="text-sm text-ink-secondary">
        This service has no configured document requirements. Continue with the form above.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {requirements.map((req) => (
        <RequirementSlot
          key={req.code}
          requirement={req}
          state={slotFor(req.code)}
          disabled={disabled}
          allowRemoval={allowRemoval}
          onPick={(file) => void startUpload(req, file)}
          onRetry={(file) => void startUpload(req, file)}
          onClearError={() => clearTransient(req.code)}
          onRemove={(doc) => void remove(req, doc)}
          onPreview={(doc) => setPreviewId(doc.id)}
        />
      ))}
      {conflict && <Alert tone="warning" title="Document not removed">{conflict}</Alert>}

      <Dialog
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
        title="Document preview"
        description="Private document — the link is short-lived and only issued after authorisation."
        size="lg"
      >
        {previewId && <DocumentViewer documentId={previewId} />}
      </Dialog>
    </div>
  );
}

function RequirementSlot({
  requirement,
  state,
  disabled,
  allowRemoval,
  onPick,
  onRetry,
  onClearError,
  onRemove,
  onPreview,
}: {
  requirement: DocumentRequirement;
  state: SlotState;
  disabled: boolean;
  allowRemoval: boolean;
  onPick: (file: File) => void;
  onRetry: (file: File) => void;
  onClearError: () => void;
  onRemove: (doc: UploadedDocument) => void;
  onPreview: (doc: UploadedDocument) => void;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <label htmlFor={inputId} className="text-sm font-medium text-ink">
            {requirement.label}
            {requirement.required
              ? <span className="ml-1.5 text-xs font-normal text-danger">required</span>
              : <span className="ml-1.5 text-xs font-normal text-ink-tertiary">optional</span>}
          </label>
          <p className="mt-0.5 text-xs text-ink-tertiary">PDF, JPEG or PNG. Stored privately; never shown publicly.</p>
        </div>
        <Badge tone={currentTone(state)}>{currentLabel(state, requirement)}</Badge>
      </div>

      {state.kind === "done" && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-muted px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
              <span className="truncate text-ink">{state.document.name}</span>
              {state.document.size > 0 && <span className="text-xs text-ink-tertiary">{formatBytes(state.document.size)}</span>}
            </span>
            <span className="flex items-center gap-1">
              {allowRemoval && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => onPreview(state.document)} leadingIcon={<Eye className="size-3.5" />}>
                    Preview
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onRemove(state.document)} disabled={disabled}
                    leadingIcon={<Trash2 className="size-3.5" />} aria-label={`Remove ${state.document.name}`}>
                    Remove
                  </Button>
                </>
              )}
            </span>
          </div>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={UPLOAD_ACCEPT}
            className="sr-only"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPick(file);
            }}
          />
          {allowRemoval && (
            <Button size="sm" variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()} leadingIcon={<Upload className="size-3.5" />}>
              Replace file
            </Button>
          )}
        </div>
      )}

      {state.kind === "empty" && (
        <div className="mt-3">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={UPLOAD_ACCEPT}
            className="sr-only"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPick(file);
            }}
          />
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()} leadingIcon={<Upload className="size-3.5" />}>
            Choose file
          </Button>
        </div>
      )}

      {state.kind === "uploading" && (
        <div className="mt-3 space-y-1.5" role="status" aria-live="polite">
          <p className="flex items-center gap-2 text-sm text-ink-secondary">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Uploading {state.file.name} ({formatBytes(state.file.size)})… {state.progress}%
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-surface-muted" aria-hidden>
            <div className="h-full rounded-full bg-teal-500 transition-[width]" style={{ width: `${state.progress}%` }} />
          </div>
        </div>
      )}

      {state.kind === "error" && (
        <Alert tone="danger" title="Upload didn't finish" className="mt-3">
          <p>{state.message}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {state.retryFile && (
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onRetry(state.retryFile!)}
                leadingIcon={<RefreshCw className="size-3.5" />}>
                Retry
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onClearError} leadingIcon={<X className="size-3.5" />}>
              Dismiss
            </Button>
          </div>
        </Alert>
      )}
    </div>
  );
}

function currentLabel(state: SlotState, req: DocumentRequirement): string {
  switch (state.kind) {
    case "done": return "Uploaded";
    case "uploading": return "Uploading";
    case "error": return "Failed";
    default: return req.required ? "Not uploaded" : "Optional";
  }
}

function currentTone(state: SlotState): "success" | "pending" | "danger" | "neutral" | "warning" {
  switch (state.kind) {
    case "done": return "success";
    case "uploading": return "pending";
    case "error": return "danger";
    default: return "neutral";
  }
}
