#!/usr/bin/env node
/**
 * RETIRED in Prompt 05 (docs/AUTH_DATA_ARCHITECTURE.md §5, DECISIONS ADR-017).
 *
 * The first institution administrator used to be created in Supabase's
 * interim off-chain role registry. Roles now come only from the CampusFlow
 * realm: the first administrator is the realm's bootstrap admin, fixed at
 * deployment (chain/campusflow/deploy, DECISIONS ADR-015). The database
 * function this script called has been dropped, so there is nothing to run.
 */
console.error(
  [
    "✗ bootstrap:admin is retired.",
    "  CampusFlow roles come only from the CampusFlow realm on Gno.",
    "  The first institution administrator is set when the realm is deployed:",
    "  see chain/campusflow/README.md and docs/SUPABASE_SETUP.md.",
  ].join("\n"),
);
process.exit(1);
