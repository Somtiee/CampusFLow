import { z } from "zod";
import { DOCUMENT_PURPOSES, type DocumentPurpose } from "@/lib/identity/store";
import { SERVICE_CODE_PATTERN } from "@/lib/services/catalogue";
import {
  BUCKET_FOR,
  objectPathFor,
  sanitizeFileName,
  sha256Hex,
  sniffMimeType,
  UPLOAD_MIME_TYPES,
} from "@/lib/storage/documents";
import { authorize } from "./authorize";
import {
  audit,
  authenticate,
  checkMutation,
  denied,
  fail,
  rateLimited,
  type AuthDeps,
  type HandlerResult,
  type RequestContext,
} from "./handler-kit";

/**
 * Private document upload, read, and removal (docs/AUTH_DATA_ARCHITECTURE.md §8).
 *
 * Uploads pass through the server: authenticated, authorised per purpose,
 * rate-limited, size-checked, type-checked by magic bytes (the declared type
 * and file name are ignored), hashed, and stored under an unguessable path.
 * A request document may name the configured service requirement it satisfies;
 * the catalogue is the authority on which evidence a service needs.
 *
 * Downloads are authorised per read, audited, and served as a short-lived
 * signed URL (bytes are never proxied). A `download` mode adds
 * Content-Disposition: attachment for the original display name.
 */

/**
 * What the uploader accepts: PDF, JPEG and PNG. WebP stays sniffable for
 * legacy rows, but new uploads are restricted to the three formats.
 */
export interface UploadInput {
  purpose: string | null;
  applicationId: string | null;
  /** Optional catalogue link; required for request evidence on new uploads. */
  serviceCode?: string | null;
  requirementCode?: string | null;
  file: { name: string; size: number; bytes: () => Promise<Uint8Array> } | null;
}

const catalogueLink = z.object({
  serviceCode: z.string().trim().regex(SERVICE_CODE_PATTERN),
  requirementCode: z.string().trim().regex(SERVICE_CODE_PATTERN),
});

export async function handleUploadDocument(deps: AuthDeps, ctx: RequestContext, input: UploadInput): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx, "multipart");
  if (bad) return bad;
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  if (!deps.storage) return fail(503, "NOT_CONFIGURED");

  if (!input.file || !input.purpose || !(DOCUMENT_PURPOSES as readonly string[]).includes(input.purpose)) {
    return fail(400, "INVALID_REQUEST");
  }
  const purpose = input.purpose as DocumentPurpose;
  const decision = authorize(p, { type: "document:upload", purpose });
  if (!decision.allowed) {
    await audit(deps, p, "document:upload", "document", null, decision);
    return denied(decision);
  }
  if (purpose === "VERIFICATION") {
    // Only to the uploader's own open application.
    if (!input.applicationId || input.applicationId !== p.onboarding.open?.id) return fail(409, "INVALID_REQUEST");
    if (input.serviceCode || input.requirementCode) return fail(422, "INVALID_REQUEST");
  } else if (purpose === "ADMIN_ATTACHMENT") {
    if (input.applicationId || input.serviceCode || input.requirementCode) return fail(422, "INVALID_REQUEST");
  } else if (purpose === "TRANSCRIPT_SUPPORT" || purpose === "CLEARANCE") {
    if (input.applicationId) return fail(422, "INVALID_REQUEST");
    // Either the document names the configured requirement it satisfies, or
    // it is a legacy purpose-only upload (validated at submission).
    if ((input.serviceCode && !input.requirementCode) || (!input.serviceCode && input.requirementCode)) {
      return fail(422, "INVALID_REQUEST", { serviceCode: "Choose which document requirement this evidence is for" });
    }
    if (input.serviceCode && input.requirementCode) {
      const linked = catalogueLink.safeParse({ serviceCode: input.serviceCode, requirementCode: input.requirementCode });
      if (!linked.success) return fail(422, "INVALID_REQUEST");
    }
  } else {
    return fail(422, "INVALID_REQUEST");
  }
  if (await rateLimited(deps, `upload:${p.address}`, 3600, 30)) return fail(429, "RATE_LIMITED");

  if (input.file.size <= 0 || input.file.size > deps.maxDocumentBytes) return fail(413, "FILE_TOO_LARGE");
  const bytes = await input.file.bytes();
  if (bytes.length === 0 || bytes.length > deps.maxDocumentBytes) return fail(413, "FILE_TOO_LARGE");
  const mime = sniffMimeType(bytes);
  if (!mime || !(UPLOAD_MIME_TYPES as readonly string[]).includes(mime)) return fail(415, "UNSUPPORTED_FILE_TYPE");

  const id = crypto.randomUUID();
  const bucket = BUCKET_FOR[purpose];
  const path = objectPathFor(p.address, id, mime);
  await deps.storage.put(bucket, path, bytes, mime);

  const registered = await deps.store.registerDocument({
    id,
    owner: p.address,
    purpose,
    objectPath: path,
    originalName: sanitizeFileName(input.file.name),
    mimeType: mime,
    sizeBytes: bytes.length,
    sha256: await sha256Hex(bytes),
    applicationId: purpose === "VERIFICATION" ? input.applicationId : null,
    uploadedBy: p.address,
    serviceCode: purpose === "TRANSCRIPT_SUPPORT" || purpose === "CLEARANCE" ? (input.serviceCode ?? null) : null,
    requirementCode: purpose === "TRANSCRIPT_SUPPORT" || purpose === "CLEARANCE" ? (input.requirementCode ?? null) : null,
  });
  if (!registered.ok) {
    await deps.storage.remove(bucket, path).catch(() => undefined);
    if (registered.reason === "DUPLICATE") return fail(409, "DUPLICATE");
    return fail(422, "INVALID_REQUEST");
  }
  await audit(deps, p, "document:upload", "document", id, { allowed: true });
  return {
    status: 201,
    body: {
      id,
      name: sanitizeFileName(input.file.name),
      mimeType: mime,
      size: bytes.length,
      purpose,
      serviceCode: purpose === "TRANSCRIPT_SUPPORT" || purpose === "CLEARANCE" ? input.serviceCode : null,
      requirementCode: purpose === "TRANSCRIPT_SUPPORT" || purpose === "CLEARANCE" ? input.requirementCode : null,
      status: "UPLOADED",
    },
  };
}

/**
 * GET /api/documents/[id]
 *   default: JSON { url, expiresAt, name, mimeType, metadata } — a signed URL
 *   ?download=1: JSON { url, expiresAt, ... } whose URL forces attachment
 *   ?meta=1: metadata only (no signed URL, no storage call)
 */
export async function handleGetDocument(
  deps: AuthDeps, ctx: RequestContext, id: string, query: Record<string, string | undefined> = {},
): Promise<HandlerResult> {
  if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND");
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  let p = auth.principal;
  if (!deps.storage) return fail(503, "NOT_CONFIGURED");

  const doc = await deps.store.getDocument(id);
  if (!doc) return fail(404, "NOT_FOUND");
  // Someone else's document: confirm the reader's role on the realm right now.
  if (doc.owner_address !== p.address) {
    const fresh = await authenticate(deps, ctx, { fresh: true });
    if ("result" in fresh) return fresh.result;
    p = fresh.principal;
  }
  const decision = authorize(p, { type: "document:read", document: doc });
  const wantsDownload = query.download === "1" || query.download === "true";
  const metaOnly = query.meta === "1" || query.meta === "true";
  await audit(deps, p, metaOnly ? "document:meta" : wantsDownload ? "document:download" : "document:read", "document", doc.id, decision);
  if (!decision.allowed) return denied(decision);

  const expiresAt = new Date(deps.now().getTime() + deps.signedUrlTtlSeconds * 1000).toISOString();
  const metadata = {
    id: doc.id,
    name: doc.original_name,
    mimeType: doc.mime_type,
    sizeBytes: doc.size_bytes,
    sha256: doc.sha256,
    purpose: doc.purpose,
    serviceCode: doc.service_code,
    requirementCode: doc.requirement_code,
    createdAt: doc.created_at,
    reviewStatus: doc.review_status,
    isOwner: doc.owner_address === p.address,
  };
  if (metaOnly) return { status: 200, body: { metadata } };

  const url = await deps.storage.signedUrl(
    doc.bucket,
    doc.object_path,
    deps.signedUrlTtlSeconds,
    wantsDownload ? { download: doc.original_name } : undefined,
  );
  return {
    status: 200,
    body: { url, expiresAt, name: doc.original_name, mimeType: doc.mime_type, previewable: doc.mime_type === "application/pdf" || doc.mime_type.startsWith("image/"), metadata },
  };
}

/** DELETE /api/documents/[id] — owner removes a draft or amendment-stage document. */
export async function handleDeleteDocument(deps: AuthDeps, ctx: RequestContext, id: string): Promise<HandlerResult> {
  const bad = checkMutation(deps, ctx, "bodyless");
  if (bad) return bad;
  const auth = await authenticate(deps, ctx);
  if ("result" in auth) return auth.result;
  const p = auth.principal;
  if (!z.uuid().safeParse(id).success) return fail(404, "NOT_FOUND");

  const doc = await deps.store.getDocument(id);
  if (!doc) return fail(404, "NOT_FOUND");
  if (doc.owner_address !== p.address) {
    await audit(deps, p, "document:delete", "document", id, { allowed: false, status: 403, code: "FORBIDDEN", reason: "not_owner" });
    return fail(403, "FORBIDDEN");
  }
  const removed = await deps.store.removeDocument(p.address, id);
  await audit(deps, p, "document:delete", "document", id,
    removed.ok ? { allowed: true } : { allowed: false, status: 403, code: "DOCUMENT_COMMITTED", reason: removed.reason });
  if (!removed.ok) {
    if (removed.reason === "DOCUMENT_COMMITTED") return fail(409, "DOCUMENT_COMMITTED");
    return fail(404, "NOT_FOUND");
  }
  await deps.storage?.remove(doc.bucket, doc.object_path).catch(() => undefined);
  return { status: 200, body: { removed: true, id } };
}
