#!/usr/bin/env node
// Prepares (but never deploys) an Onyx build of the CampusFlow realm.
//
//   CAMPUSFLOW_ONYX_DEPLOYER=g1...        address of the key that will run addpkg
//   CAMPUSFLOW_ONYX_BOOTSTRAP_ADMIN=g1... first institution administrator
//   node chain/campusflow/deploy/prepare-onyx.mjs
//
// Writes chain/build/onyx/campusflow/ (gitignored) containing the realm sources
// without tests, with:
//   - gnomod.toml module = gno.land/r/<deployer>/campusflow (the deployer's
//     pseudo-anonymous namespace, the only namespace it can publish to);
//   - config.gno regenerated from config.onyx.gno.tmpl.
// The realm's init() refuses this config on any chain other than onyx-1.
//
// Only public addresses are read. This script never reads, asks for or
// stores a mnemonic or private key, and never sends a transaction.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = resolve(here, "..");
const outDir = resolve(pkgDir, "..", "build", "onyx", "campusflow");

// --- bech32 (BIP-173) checksum validation for g1 addresses -----------------
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

export function isGnoAddress(addr) {
  if (typeof addr !== "string" || addr !== addr.toLowerCase()) return false;
  const pos = addr.lastIndexOf("1");
  const hrp = addr.slice(0, pos);
  const data = addr.slice(pos + 1);
  // "g" + "1" + 32 data chars (20 bytes) + 6 checksum chars = 40 characters.
  if (hrp !== "g" || data.length !== 38) return false;
  const values = [];
  for (const c of data) {
    const v = CHARSET.indexOf(c);
    if (v === -1) return false;
    values.push(v);
  }
  const expanded = [...hrp].map((c) => c.charCodeAt(0) >> 5);
  expanded.push(0, ...[...hrp].map((c) => c.charCodeAt(0) & 31));
  return polymod([...expanded, ...values]) === 1;
}

// The public gnodev/test1 key: refused so a local key can never become the
// Onyx administrator by copy-paste.
const PUBLIC_TEST_KEYS = new Set(["g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"]);

function requireAddress(name) {
  const value = (process.env[name] ?? "").trim();
  if (!value) throw new Error(`${name} is not set.`);
  if (!isGnoAddress(value)) throw new Error(`${name} is not a valid g1 address (bech32 checksum failed).`);
  if (PUBLIC_TEST_KEYS.has(value)) throw new Error(`${name} is the public gnodev test key; use your own address.`);
  return value;
}

function main() {
  const deployer = requireAddress("CAMPUSFLOW_ONYX_DEPLOYER");
  const admin = requireAddress("CAMPUSFLOW_ONYX_BOOTSTRAP_ADMIN");
  const pkgPath = `gno.land/r/${deployer}/campusflow`;

  if (existsSync(outDir)) rmSync(outDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  for (const name of readdirSync(pkgDir)) {
    if (!name.endsWith(".gno") || name.endsWith("_test.gno") || name === "config.gno") continue;
    cpSync(join(pkgDir, name), join(outDir, name));
  }
  const template = readFileSync(join(here, "config.onyx.gno.tmpl"), "utf8");
  writeFileSync(join(outDir, "config.gno"), template.replace("{{BOOTSTRAP_ADMIN}}", admin));
  writeFileSync(join(outDir, "gnomod.toml"), `module = "${pkgPath}"\ngno = "0.9"\n`);

  console.log(`Prepared ${outDir}`);
  console.log(`  package path     ${pkgPath}`);
  console.log(`  bootstrap admin  ${admin}`);
  console.log(`  chain            onyx-1 (init() refuses any other chain)`);
  console.log("");
  console.log("Nothing was deployed. Review the folder, then follow docs/GNO_TESTING.md,");
  console.log('"Preparing an Onyx deployment", starting with -simulate only.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`prepare-onyx: ${error.message}`);
    process.exitCode = 1;
  }
}
