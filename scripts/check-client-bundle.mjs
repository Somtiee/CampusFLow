#!/usr/bin/env node
/**
 * After `next build`: fails if any browser bundle file mentions a server
 * secret's name or contains a configured secret value.
 *
 *   npm run build && npm run check:bundle
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), ".next", "static");
if (!existsSync(dir)) {
  console.error("✗ .next/static not found: run `npm run build` first.");
  process.exit(1);
}
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const names = /SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|SESSION_TOKEN_PEPPER|supabaseServerKey|sb_secret_/;
const values = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SESSION_TOKEN_PEPPER"]
  .map((k) => process.env[k])
  .filter((v) => v && v.length >= 20);
const files = walk(dir).filter((f) => f.endsWith(".js"));
const leaks = files.filter((f) => {
  const text = readFileSync(f, "utf8");
  return names.test(text) || values.some((v) => text.includes(v));
});
if (leaks.length) {
  console.error(`✗ Secret material found in client bundles:\n  ${leaks.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ ${files.length} client bundle files checked: no server secret names or values.`);
