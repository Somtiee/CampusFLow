import type { DocumentStorage } from "@/lib/storage/documents";

/** TEST-ONLY in-memory DocumentStorage that records signed-URL requests. */
export function createMemoryStorage() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const signed: { bucket: string; path: string; ttlSeconds: number }[] = [];
  const storage: DocumentStorage = {
    async put(bucket, path, bytes, contentType) {
      const key = `${bucket}/${path}`;
      if (objects.has(key)) throw new Error("exists");
      objects.set(key, { bytes, contentType });
    },
    async signedUrl(bucket, path, ttlSeconds) {
      if (!objects.has(`${bucket}/${path}`)) throw new Error("missing");
      signed.push({ bucket, path, ttlSeconds });
      return `https://storage.test/object/sign/${bucket}/${path}?token=testonly&expires=${ttlSeconds}`;
    },
    async remove(bucket, path) {
      objects.delete(`${bucket}/${path}`);
    },
  };
  return { storage, objects, signed };
}
