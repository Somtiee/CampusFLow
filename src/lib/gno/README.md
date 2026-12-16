# lib/gno

Server-side, read-only access to the CampusFlow realm.

- `realm-reader.ts`: `GetAccount`, `VerifyAccountCommitment` and `GetAuditEntry` through
  `vm/qeval`, plus the chain gas price (`auth/gasprice`). Parsing and validation are pure
  and unit-tested.
- `server.ts`: the reader for this deployment, built on `@gnolang/gno-js-client`'s
  `GnoJSONRPCProvider`. It is null when `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH` is empty.

Reads never create transactions. Write calls (`RegisterStudent`, `VerifyStudent`, `Grant*`…)
are signed by the user in Adena. The server only describes the call and then confirms the
outcome by reading the realm again. See docs/AUTH_DATA_ARCHITECTURE.md.
