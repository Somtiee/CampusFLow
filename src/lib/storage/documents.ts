import type { DocumentPurpose } from "@/lib/identity/store";

/**
 * Private document storage. Objects live in private Supabase Storage buckets
 * and are reachable only through short-lived signed URLs that the server
 * issues after authorising each read. Neither URLs nor paths go on-chain.
 */
export interface DocumentStorage {
  put(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  signedUrl(bucket: string, path: string, ttlSeconds: number): Promise<string>;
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
