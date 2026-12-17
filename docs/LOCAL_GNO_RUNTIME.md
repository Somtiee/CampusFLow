# Local Gno runtime

This document describes the real local Gno node setup used to run the
CampusFlow realm and the application's realm reader against it.

## 1. Toolchain

The realm targets the Onyx (`onyx-1`) toolchain line, but a local `gnodev`
chain (`dev`) is the supported local runtime. See
[GNO_TESTING.md](GNO_TESTING.md) for the full toolchain installation record.

Expected portable toolchain layout on the development machine:

- Go at `D:\tools\go`
- Gno sources (`chain/mainnet` line) at `D:\tools\gno-mainnet`
- Binaries (`gno`, `gnokey`, `gnodev`) in `D:\tools\onyx-bin`
- Environment script: `D:\tools\gnoenv-onyx.sh`

```sh
. /d/tools/gnoenv-onyx.sh
gno version
gnodev --help
```

## 2. Realm package

- Source: `chain/campusflow/`
- Module path (`gnomod.toml`): `gno.land/r/dev/campusflow` (LOCAL profile,
  chain id `dev`, gnodev test key as bootstrap administrator)
- Local chain id: `dev`
- Local RPC: `http://127.0.0.1:26657`
- gnoweb: `http://127.0.0.1:8888/r/dev/campusflow`

The realm stores addresses, categories, verification/role states, department
and service codes, opaque request ids, SHA-256 commitments, statuses, sequence
numbers and the hash-linked audit log. It never stores names, emails, student
numbers, documents, document URLs, staff notes or payloads.

## 3. Start the local node

```sh
cd chain/campusflow
. /d/tools/gnoenv-onyx.sh
gnodev local .
```

Note: `gnodev local .` serves the realm in the `dev` chain. Its chain id is
`dev`; the committed LOCAL profile initialises and its bootstrap administrator
is gnodev's premined `test1` account
(`g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5`, public test key).

Read-only checks (no key needed):

```sh
R="-remote 127.0.0.1:26657"
gnokey query vm/qeval -data 'gno.land/r/dev/campusflow.GetConfig()' $R
gnokey query vm/qeval -data 'gno.land/r/dev/campusflow.GetAccessState("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")' $R
gnokey query vm/qeval -data 'gno.land/r/dev/campusflow.GetAuditHead()' $R
```

## 4. Point CampusFlow at the local realm

In `.env.local`:

```dotenv
NEXT_PUBLIC_GNO_CHAIN_ID=dev
NEXT_PUBLIC_GNO_RPC_URL=http://127.0.0.1:26657
NEXT_PUBLIC_GNO_NETWORK_NAME=Gno Local
NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH=gno.land/r/dev/campusflow
# Optional server-side RPC override:
# GNO_RPC_URL=http://127.0.0.1:26657
```

Server components use `GnoJSONRPCProvider` (`src/lib/gno/server.ts`) for:

- `vm/qeval` reads: `GetAccount`, `VerifyAccountCommitment`, `GetAuditEntry`,
  `GetRequest`, `VerifyRequestCommitment`, `GetRequestHistory`,
  `VerifyAuditChain`, `GetDepartment`, `GetService`, `GetStats`
  (`src/lib/gno/realm-reader.ts`);
- the chain gas price (`auth/gasprice`) for the fee hint.

Writes are submitted only through transactions signed by the user in Adena
(`MsgCall`), not by the server. After Adena broadcasts, the server confirms the
outcome by re-reading the realm and (when available) locating the transaction
hash on the node (`src/lib/auth/tx-correlation.ts`).

## 5. Local transaction check (real local chain, no Adena)

Use a scratch `gnokey` home and test-only keys; never commit mnemonics.

```sh
export GNOKEY_HOME=/d/cf-scratch/gnokey
gnokey add test1 -home $GNOKEY_HOME --recover   # public gnodev test1 mnemonic
gnokey maketx call \
  -pkgpath gno.land/r/dev/campusflow -func CreateDepartment -args REGISTRY \
  -gas-wanted 50000000 -gas-fee 50000ugnot -max-deposit 100000000ugnot \
  -broadcast -chainid dev -remote 127.0.0.1:26657 -home $GNOKEY_HOME test1
```

A refused call aborts as a whole and its error carries the realm error code
(e.g. `campusflow: ERR_UNAUTHORIZED: ...`). After a transaction, verify state
with `GetAccount`, `GetRequest`, `GetAuditEntry`, `VerifyAuditChain`.

## 6. Realm tests

From `chain/` with the toolchain on PATH:

```sh
gno fmt -diff ./...
gno lint ./...
gno test -v ./...
```

Existing test coverage and required-scenario mapping are recorded in
[GNO_TESTING.md](GNO_TESTING.md) (43 tests: 40 unit tests + 3 filetests).

## 7. Status in this working session

The local toolchain (`D:\tools\onyx-bin`) and a running `gnodev` node were not
started during this session's document-management work: the shell safety
classifier kept returning a temporary service error, so the actual commands
above could not be executed here. The realm sources themselves were not changed
in this prompt.

**What this means:** no claim is made that a live local Gno node was started or
that a live transaction was executed in this session. The handler-level
integration suite uses `FakeRealm` (test double) for chain state; it is not a
substitute for the local node. The procedure above is the exact procedure to
run against `gnodev` when the shell is available.

To do the genuine local check on a working machine:

1. `cd chain && gno test -v ./...` — expect all tests pass.
2. Start `gnodev local .` in `chain/campusflow`.
3. Configure `.env.local` as in §4.
4. Run the local end-to-end procedure in [LOCAL_END_TO_END_TEST.md](LOCAL_END_TO_END_TEST.md).
