import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import type { DocumentStorage, SignedUrlOptions } from "./documents";

/** DocumentStorage on private Supabase Storage buckets (server only). */
export function createSupabaseDocumentStorage(): DocumentStorage {
  const supabase = getSupabaseAdmin();
  return {
    async put(bucket, path, bytes, contentType) {
      const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType, upsert: false });
      if (error) throw new Error(`storage upload failed: ${error.message}`);
    },
    async signedUrl(bucket, path, ttlSeconds, options?: SignedUrlOptions) {
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, ttlSeconds, options?.download ? { download: options.download } : undefined);
      if (error || !data?.signedUrl) throw new Error(`signed URL failed: ${error?.message ?? "no URL"}`);
      return data.signedUrl;
    },
    async remove(bucket, path) {
      const { error } = await supabase.storage.from(bucket).remove([path]);
      if (error) throw new Error(`storage remove failed: ${error.message}`);
    },
  };
}
