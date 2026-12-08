import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/config/server-env";

/**
 * Server-only Supabase client using the service-role key.
 *
 * The service-role key bypasses Row Level Security, so this client must only
 * be used inside the Data Access Layer, after `getPrincipal()` /
 * `requirePermission()` has established who is acting, and every query must
 * be scoped to that principal explicitly. RLS stays enabled with no policies
 * for the `anon` and `authenticated` roles, so the public API exposes nothing
 * even if the project's anon key leaks.
 *
 * Database types are generated in Prompt 02 (`supabase gen types`).
 */
let client: SupabaseClient | undefined;

export function getSupabaseAdmin(): SupabaseClient {
  if (client) return client;
  const env = getServerEnv();
  client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { "X-Client-Info": "campusflow-server" } },
  });
  return client;
}
