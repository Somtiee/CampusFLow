import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { RpcClient } from "@/lib/identity/store";

/**
 * In-process Postgres (PGlite) loaded with the real Supabase migrations.
 * Supabase's API roles are created first so the migration's privilege
 * statements run exactly as they would on Supabase.
 */
export async function createTestDatabase(options: { seed?: boolean } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `);
  const dir = join(process.cwd(), "supabase", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(dir, file), "utf8"));
  }
  if (options.seed) await db.exec(readFileSync(join(process.cwd(), "supabase", "seed.sql"), "utf8"));

  const rpc: RpcClient = async (fn, args) => {
    if (!/^cf_[a-z_]+$/.test(fn)) throw new Error(`Unexpected function ${fn}`);
    const keys = Object.keys(args);
    const params = keys.map((k) => {
      const v = args[k];
      return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
    });
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as result`;
    const res = await db.query<{ result: unknown }>(sql, params);
    return res.rows[0]?.result ?? null;
  };

  return { db, rpc };
}
