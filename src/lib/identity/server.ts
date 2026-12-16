import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { createIdentityStore, IdentityStoreError, type IdentityStore } from "./store";

let store: IdentityStore | undefined;

/**
 * The identity store backed by Supabase (service role). Throws
 * ServerConfigError when Supabase isn't configured: callers fail closed.
 */
export function getIdentityStore(): IdentityStore {
  if (store) return store;
  const supabase = getSupabaseAdmin();
  store = createIdentityStore(async (fn, args) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new IdentityStoreError(`${fn} failed: ${error.message}`);
    return data;
  });
  return store;
}
