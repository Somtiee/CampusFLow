import type { DocumentPurpose } from "@/lib/identity/store";

/**
 * Private document storage. Objects live in private Supabase Storage buckets
 * and are reachable only through short-lived signed URLs that the server
 * issues after authorising each read. Neither URLs nor paths go on-chain.
 */
export interface SignedUrlOptions {
  /** Force a download with this display name (Content-Disposition: attachment). */
  download?: string;
}

export interface DocumentStorage {
  put(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  signedUrl(bucket: string, path: string, ttlSeconds: number, options?: SignedUrlOptions): Promise<string>;
  remove(bucket: string, path: string): Promise<void>;
}

export const BUCKET_FOR: Readonly<Record<DocumentPurpose, string>> = {
  VERIFICATION: "verification-documents",
  TRANSCRIPT_SUPPORT: "transcript-support",
  CLEARANCE: "clearance-documents",
  ADMIN_ATTACHMENT: "admin-attachments",
};

export const ALLOWED_TYPES = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
export type AllowedMimeType = keyof typeof ALLOWED_TYPES;

/** What the uploader offers: PDF, JPEG and PNG (WebP stays accepted for existing rows). */
export const UPLOAD_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
export const UPLOAD_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

/** Client-side pre-check ceiling; the server and bucket enforce the real limit. */
export const DEFAULT_MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/**
 * Fast client-side feedback before the upload starts. The server still sniffs
 * the actual bytes: a renamed file that passes this check is rejected there.
 */
export function precheckUploadFile(file: { name: string; type: string; size: number }, maxBytes = DEFAULT_MAX_DOCUMENT_BYTES):
  | { ok: true }
  | { ok: false; code: "FILE_TOO_LARGE" | "UNSUPPORTED_FILE_TYPE"; message: string } {
  if (file.size <= 0) return { ok: false, code: "UNSUPPORTED_FILE_TYPE", message: "This file is empty." };
  if (file.size > maxBytes) return { ok: false, code: "FILE_TOO_LARGE", message: `That file is too large. The limit is ${formatBytes(maxBytes)}.` };
  const type = (file.type || "").toLowerCase();
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const allowedExt = ["pdf", "jpg", "jpeg", "png"].includes(ext);
  const allowedType = type === "" || (UPLOAD_MIME_TYPES as readonly string[]).includes(type);
  if (!allowedExt || !allowedType) {
    return { ok: false, code: "UNSUPPORTED_FILE_TYPE", message: "Upload a PDF, JPEG or PNG file." };
  }
  return { ok: true };
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

/**
 * Identifies the file type from its leading bytes. The declared Content-Type
 * and file name are never trusted: a renamed executable or HTML file is
 * rejected because its bytes match none of the allowed signatures.
 */
export function sniffMimeType(bytes: Uint8Array): AllowedMimeType | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Display name only (the storage path never contains it). */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
  return cleaned || "document";
}

/** `<owner address>/<random uuid>.<ext>`: unguessable, owner-prefixed. */
export function objectPathFor(owner: string, id: string, mime: AllowedMimeType): string {
  return `${owner}/${id}.${ALLOWED_TYPES[mime]}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
