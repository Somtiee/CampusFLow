# Gno realm: toolchain, tests and local development

Everything here was actually run on the development machine (Windows 11, Git Bash), unless it is
marked **not run**. Nothing was deployed to Onyx and no testnet funds were spent.

## 1. Toolchain

The realm targets **Onyx (`onyx-1`)**, which runs the `chain/mainnet` code line of
`gnolang/gno`. Tests were run on that line and, as a cross-check, on `master`.

| Component | Version used |
|---|---|
| Go | 1.27.4 (portable zip, `D:\tools\go`) |
| gno, gnokey, gnodev (Onyx line) | `gnolang/gno` branch `chain/mainnet`, commit `a3eb40f`; `gno version` prints `chain-mainnet-a3eb40f+winpath` |
| gno (cross-check) | `gnolang/gno` `master`, commit `4c8ca19` |
| Module syntax | `gnomod.toml` with `gno = "0.9"` |

### Install (portable, no admin rights, no PATH changes)

```sh
# Go: unzip go1.27.4.windows-amd64.zip into D:\tools\go
cd /d/tools
git clone --depth 1 --branch chain/mainnet https://github.com/gnolang/gno.git gno-mainnet
cd gno-mainnet
git apply ../gno-windows-modcache-path.patch     # Windows only, see below
. /d/tools/gnoenv-onyx.sh                         # GOROOT, GOPATH, GOCACHE, GNOROOT, PATH
GOBIN=/d/tools/onyx-bin go install ./gnovm/cmd/gno ./gno.land/cmd/gnokey
(cd contribs/gnodev && GOBIN=/d/tools/onyx-bin go install .)
```

`/d/tools/gnoenv-onyx.sh` sets `GOROOT=/d/tools/go`, `GOPATH=/d/tools/gopath`,
`GOCACHE=/d/tools/gocache`, `GOTOOLCHAIN=local`, `GNOROOT=D:/tools/gno-mainnet` (drive form: the
POSIX form `/d/...` does not work for GNOROOT) and puts `/d/tools/onyx-bin` first on `PATH`.
On Linux or macOS (or WSL), use the same clone and `go install` commands without the patch.

### Windows path bug (local patch)

Native Windows `gno lint`/`gno test` failed to import any example package
(`gno.land/p/nt/avl/v0` etc.): the package loader built the import path with `filepath.Rel`,
which yields backslashes on Windows, so the module-cache download used a path like
`gno.land\p\nt\avl\v0`. The fix is one line in
`gnovm/pkg/packages/load_matches.go` (`pkgPath = filepath.ToSlash(pkgPath)`), kept in
`D:\tools\gno-windows-modcache-path.patch`. It changes only local path handling, not VM
semantics. WSL or Linux do not need it. It should be reported upstream.

Dependencies (`avl`, `sanitize`, `uassert`, `testutils`) are downloaded once into
`%APPDATA%\gno\pkg\mod`.

Note: a `gno fmt -diff` / `gno lint` / `gno test` run on Windows rewrote every file in the package
folder (including `README.md` and `gnomod.toml`): their timestamps changed, but no content change
was observed and `gno fmt -diff` stayed clean. Editors that watch the folder will see this as a
change.

## 2. Commands and results

From `chain/` (the folder with `gnowork.toml`):

```sh
. /d/tools/gnoenv-onyx.sh
gno fmt -diff ./...    # exit 0 = formatted (gno fmt -w ./... rewrites)
gno lint ./...
gno test -v ./...
```

Latest run, on the final code, Onyx-line toolchain:

| Command | Result |
|---|---|
| `gno fmt -diff ./...` | exit 0, no diff |
| `gno lint ./...` | exit 0, no findings |
| `gno test -v ./...` | exit 0: **43 passed, 0 failed** (40 unit tests + 3 filetests), `ok .\campusflow 5.91s` |

On `master` (`4c8ca19`) the same suite also gave lint exit 0 and 43/43 passing; that run was
before the final storage refactor (history slices) and was not repeated afterwards.

## 3. Required scenarios → tests

| # | Scenario | Test |
|---|---|---|
| 1 | Valid pending student registration | `TestT01_ValidPendingStudentRegistration` |
| 2 | Duplicate wallet registration | `TestT02_DuplicateWalletRegistration` |
| 3 | Student verification by authorized administrator | `TestT03_StudentVerificationByAuthorizedAdmin` |
| 4 | Student attempting to verify themselves | `TestT04_StudentCannotVerifyThemselves` |
| 5 | Staff self-assignment attempt | `TestT05_StaffSelfAssignmentAttempt` |
| 6 | Valid staff role assignment | `TestT06_ValidStaffRoleAssignment` |
| 7 | Invalid administrator role escalation | `TestT07_InvalidAdminRoleEscalation` |
| 8 | Role revocation | `TestT08_RoleRevocation` |
| 9 | Suspended account operations | `TestT09_SuspendedAccountOperations` |
| 10 | Valid request registration | `TestT10_ValidRequestRegistration` |
| 11 | Unverified student attempting request registration | `TestT11_UnverifiedStudentCannotRegisterRequest` |
| 12 | Duplicate request references | `TestT12_DuplicateRequestReferences` |
| 13 | Student registering on behalf of another wallet | `TestT13_StudentCannotRegisterOnBehalfOfAnotherWallet` |
| 14 | Valid request commitment | `TestT14_ValidRequestCommitment` |
| 15 | Request ownership verification | `TestT15_RequestOwnershipVerification` |
| 16 | Valid submission transition | `TestT16_ValidSubmissionTransition` |
| 17 | Invalid transition | `TestT17_InvalidTransition` (also checks the full 8×8 transition table) |
| 18 | Unauthorized staff transition | `TestT18_UnauthorizedStaffTransition` |
| 19 | Valid request for more information | `TestT19_ValidRequestForMoreInformation` |
| 20 | Student resubmission | `TestT20_StudentResubmission` |
| 21 | Unauthorized completion | `TestT21_UnauthorizedCompletion` |
| 22 | Valid collection completion | `TestT22_ValidCollectionCompletion` |
| 23 | Attempted reopening of completed records | `TestT23_CompletedRecordsCannotBeReopened` |
| 24 | Cancellation restrictions | `TestT24_CancellationRestrictions` |
| 25 | Audit history append | `TestT25_AuditHistoryAppend` |
| 26 | Previous entries remain intact | `TestT26_PreviousEntriesRemainIntact` |
| 27 | Correct wallet attribution | `TestT27_CorrectWalletAttribution` |
| 28 | Incorrect caller address spoofing | `TestT28_IncorrectCallerAddressSpoofing` |
| 29 | Sequence consistency | `TestT29_SequenceConsistency` |
| 30 | Cross-realm caller manipulation | `TestT30_CrossRealmCallerManipulation`, filetests `z1_attacker_realm`, `z2_attacker_relay` |
| 31 | Revoked administrator actions | `TestT31_RevokedAdministratorActions` |
| 32 | Unauthorized role changes | `TestT32_UnauthorizedRoleChanges` |
| 33 | Invalid function parameters | `TestT33_InvalidFunctionParameters` |
| 34 | Persistent state integrity | `TestT34_PersistentStateIntegrity` |

Additional tests: `TestIdentity_RejectWithdrawAndReregister`, `TestIdentity_LastAdminInvariant`,
`TestRequests_ServiceAndDepartmentState`, `TestConfig_LocalProfileRefusesOtherChains`,
`TestConfig_BootstrapCreatesExactlyOneAdmin`, `TestRender_PublicPages`, and the filetest
`z3_user_lifecycle` (a full lifecycle as real user realms, with reviewed golden output: 12 audit
entries, `VerifyAuditChain(1, 12) == true`, request page showing COMPLETED with 5 history rows).

T34 replays 104 refused calls (three users whose calls are relayed through an attacker code
realm, plus one suspended officer calling directly, × every one of the 26 mutating functions), then checks that a full state
fingerprint is unchanged, invariants hold, per-subject history agrees with the log, and that
tampering with an entry is detected by `VerifyAuditChain`.

Mutation checks (docs/GNO_SECURITY_REVIEW.md §8): seven deliberate defects, each caught.

### Writing more tests: things learned

- Test functions take `(cur realm, t *testing.T)`; mutating calls are `F(cross(cur), …)`.
- `testing.SetRealm(testing.NewUserRealm(addr))` sets the caller **only for the frame that calls
  it**. A helper like `as(addr)` that calls SetRealm and returns does nothing for its caller. Put
  `SetRealm` in the same function that makes the crossing call (helpers that take `cur realm` and
  call both, like `setupInstitution`, work).
- `testing.NewCodeRealm(path)` simulates a calling realm; `uassert.AbortsContains` catches the
  cross-realm abort.
- `uassert.Equal` does not accept custom named types such as the realm's enums: compare
  `.String()`.
- Filetests (`filetests/*_filetest.gno`) need `// PKGPATH:` and `func main(cur realm)`, and
  `chain/gnowork.toml` so the local realm resolves instead of being downloaded.
  `gno test ./... --update-golden-tests` rewrites `// Output:` blocks: review the diff.

## 4. Local node with gnodev

```sh
cd chain/campusflow
. /d/tools/gnoenv-onyx.sh
gnodev local .      # RPC 127.0.0.1:26657, gnoweb http://127.0.0.1:8888/r/dev/campusflow
```

gnodev's chain ID is `dev`, so the committed LOCAL profile initialises and its bootstrap
administrator is gnodev's premined `test1` account (`g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5`,
public test mnemonic; never use it anywhere else). Import that key into a **scratch** gnokey home
to sign as the administrator; create other scratch keys with `gnokey add` and fund them from
test1 with `gnokey maketx send`.

Read-only queries (no key needed):

```sh
R="-remote 127.0.0.1:26657"
gnokey query vm/qeval   -data 'gno.land/r/dev/campusflow.GetConfig()' $R
gnokey query vm/qeval   -data 'gno.land/r/dev/campusflow.GetAccessState("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")' $R
gnokey query vm/qeval   -data 'gno.land/r/dev/campusflow.GetAuditHead()' $R
gnokey query vm/qrender -data 'gno.land/r/dev/campusflow:' $R
```

These returned, on a fresh node, `("INSTITUTION_ADMIN" string)` for the access state and
`("{\"seq\":1,\"hash\":\"c5256aee…\"}" string)` for the audit head.

A transaction (local chain only; the numbers are test values for a local node, not a fee
recommendation):

```sh
gnokey maketx call -pkgpath gno.land/r/dev/campusflow -func CreateDepartment -args REGISTRY \
  -gas-wanted 50000000 -gas-fee 50000ugnot -max-deposit 100000000ugnot \
  -broadcast -chainid dev -remote 127.0.0.1:26657 -home <scratch-home> devtest
```

The output reports `GAS USED`, `STORAGE DELTA` and `STORAGE FEE`; the table in
docs/GNO_FUNCTION_REFERENCE.md §5 was measured this way over a full lifecycle (department,
service, student and staff registration, verification, officer grant, submit, review, approve,
ready, complete). Afterwards `VerifyAuditChain(1, 12)` returned true and `GetRequest` showed
`COMPLETED`.

A refused transaction fails as a whole, and its error contains the realm's code, e.g.
`Data: campusflow: ERR_UNAUTHORIZED: institution administrator role required` (a student calling
`VerifyStudent`).

`-simulate only` runs the transaction without broadcasting and prints
`GAS USED: …` and `INFO: … suggested gas-wanted (gas used + 5%): …`; a simulated refusal prints
the realm error (verified with a duplicate `RegisterStudent`: `ERR_ALREADY_REGISTERED`).

## 5. Preparing an Onyx deployment (**not run against Onyx**)

Nothing in this section has been executed against Onyx.

1. Create or choose the deployer key and the bootstrap administrator key in your own wallet or
   gnokey home. Never paste a mnemonic into a file in this repository, a chat or CI logs.
2. Build the Onyx variant:
   ```sh
   CAMPUSFLOW_ONYX_DEPLOYER=g1... CAMPUSFLOW_ONYX_BOOTSTRAP_ADMIN=g1... \
     node chain/campusflow/deploy/prepare-onyx.mjs
   ```
   This writes `chain/build/onyx/campusflow/` (gitignored) with package path
   `gno.land/r/<deployer>/campusflow`. Verified locally: invalid, missing and public-test-key
   inputs are refused; the output passes `gno lint`; and under `gno test` (chain `dev`) its
   `init()` fails with `ERR_CONFIG: profile onyx may only initialise on chain onyx-1, not dev`.
3. Review the generated folder (`config.gno` must name the intended administrator).
4. Simulate the deployment first:
   ```sh
   gnokey maketx addpkg -pkgdir chain/build/onyx/campusflow \
     -pkgpath gno.land/r/<deployer>/campusflow \
     -gas-wanted <from simulation> -gas-fee <from network gas price> \
     -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 \
     -simulate only <deployer-key>
   ```
   This toolchain's gnokey also has `maketx enablepkg` / `rejectpkg` ("activates a package
   awaiting approval"): check the Onyx documentation for whether a new package must be approved
   before it can be called, and who approves it, before broadcasting.
5. Only after review: broadcast, then check `GetConfig()` (profile `onyx`, chain `onyx-1`, the
   expected admin) and `GetAuditHead()` (seq 1), and set `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH`.
6. Immediately grant a second institution administrator from the bootstrap admin.
