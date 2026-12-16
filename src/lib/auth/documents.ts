import { z } from "zod";
import { DOCUMENT_PURPOSES, type DocumentPurpose } from "@/lib/identity/store";
import { BUCKET_FOR, objectPathFor, sanitizeFileName, sha256Hex, sniffMimeType } from "@/lib/storage/documents";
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
 * Private document upload and download (docs/AUTH_DATA_ARCHITECTURE.md §8).
 *
 * Uploads pass through the server: authenticated, authorised per purpose,
 * rate-limited, size-checked, type-checked by magic bytes (the declared type
 * and file name are ignored), hashed, and stored under an unguessable path.
 * Downloads are authorised per read, audited, and served as a short-lived
 * signed URL. No URL is ever stored or put on-chain.
 */

export interface UploadInput {
  purpose: string | null;
  applicationId: string | null;
  file: { name: string; size: number; bytes: () => Promise<Uint8Array> } | null;
}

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
  } else if (input.applicationId) {
    return fail(400, "INVALID_REQUEST");
  }
  if (await rateLimited(deps, `upload:${p.address}`, 3600, 30)) return fail(429, "RATE_LIMITED");

  if (input.file.size <= 0 || input.file.size > deps.maxDocumentBytes) return fail(413, "FILE_TOO_LARGE");
  const bytes = await input.file.bytes();
  if (bytes.length === 0 || bytes.length > deps.maxDocumentBytes) return fail(413, "FILE_TOO_LARGE");
  const mime = sniffMimeType(bytes);
  if (!mime) return fail(415, "UNSUPPORTED_FILE_TYPE");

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
  });
  if (!registered.ok) {
    await deps.storage.remove(bucket, path).catch(() => undefined);
    return fail(409, "INVALID_REQUEST");
  }
  return { status: 201, body: { id, name: sanitizeFileName(input.file.name), mimeType: mime, size: bytes.length } };
}

export async function handleGetDocument(deps: AuthDeps, ctx: RequestContext, id: string): Promise<HandlerResult> {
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
  await audit(deps, p, "document:read", "document", doc.id, decision);
  if (!decision.allowed) return denied(decision);

  const url = await deps.storage.signedUrl(doc.bucket, doc.object_path, deps.signedUrlTtlSeconds);
  return {
    status: 200,
    body: {
      url,
      expiresAt: new Date(deps.now().getTime() + deps.signedUrlTtlSeconds * 1000).toISOString(),
      name: doc.original_name,
      mimeType: doc.mime_type,
    },
  };
}
