# Real Adena integration testing

CampusFlow uses the official `@adena-wallet/sdk` (`AdenaSDK`, `AdenaWalletProvider`)
plus the extension's `window.adena` API, wrapped in
`src/lib/wallet/adena-adapter.ts`. Adena is the only wallet the client talks to;
the server never signs or broadcasts transactions.

References:
- https://docs.adena.app/
- https://github.com/onbloc/adena-wallet-sdk

## 1. What the adapter does

| Operation | SDK / extension call | File |
|---|---|---|
| Detection | `window.adena` presence + version check (`detectAdena`) | `src/lib/wallet/adena-detect.ts` |
| Account probe | `AdenaWalletProvider.getAccount()` → fallback `window.adena.GetAccount()` | `src/lib/wallet/adena-adapter.ts` |
| Network read | `AdenaWalletProvider.getNetwork()` → fallback `window.adena.GetNetwork()` | same |
| Connection | `window.adena.AddEstablish("CampusFlow")` + `AdenaSDK.connectWallet()` | same |
| Network switch/add | `provider.switchNetwork` / `provider.addNetwork` | same |
| Sign-in proof | `provider.signArbitrary({ signer, data })` (ADR-036) | same |
| Realm transaction | `window.adena.DoContract({ messages: [MsgCall], gasFee, gasWanted, networkInfo })` | same |

Server-side signature verification is in `src/lib/security/wallet-proof.ts`
(ADR-036 + secp256k1), tested with real signatures in
`src/lib/security/wallet-proof.test.ts` and exercised end-to-end in the
handler integration tests (`handlers.integration.test.ts`,
`registration.integration.test.ts`, `requests.integration.test.ts`). Those
tests use real secp256k1 keys generated in-process, not the Adena extension.

## 2. The eight checks and where each stands

| # | Check | Mechanism | This session |
|---|---|---|---|
| 1 | Real wallet detection | `detectAdena()` reads `window.adena` and version | Implemented; unit-tested with fake `window.adena`. **Not run against the real extension.** |
| 2 | Real account connection | `AddEstablish` + SDK state | Implemented. **Not run against the real extension.** |
| 3 | Actual network retrieval | `GetNetwork` / `provider.getNetwork()` | Implemented. **Not run against the real extension.** |
| 4 | Wallet signature | `signArbitrary` | Implemented. **Not run against the real extension.** |
| 5 | Server-side signature verification | `verifyWalletProof` (ADR-036, secp256k1) | Implemented and tested with real secp256k1 signatures (not Adena's UI). |
| 6 | Application session establishment | `/api/auth/challenge` → `/api/auth/verify` → HTTP-only cookie | Implemented and integration-tested with real signatures. |
| 7 | Genuine local Gno transaction | Adena `DoContract` → local `gnodev` RPC | **Not run.** Requires the extension on a page pointed at the local node AND a running `gnodev`. |
| 8 | Confirmation and state query | server re-reads realm + node tx correlation | Tested against the test-only `FakeRealm`; **not run against local `gnodev`**. |

## 3. The local-network limitation

Adena is a browser extension. Its network configuration restricts which chains
it will sign for; it stores networks in the extension and exposes
`AddNetwork` (`provider.addNetwork({ chainId, chainName, rpcUrl })`) and
`SwitchNetwork`. The app calls `AddNetwork`/`SwitchNetwork` through the adapter
using values from `gnoNetwork` (`NEXT_PUBLIC_GNO_CHAIN_ID`,
`NEXT_PUBLIC_GNO_RPC_URL`, `NEXT_PUBLIC_GNO_NETWORK_NAME`). Also the page
declares `gnoconnect:rpc` and `gnoconnect:chainid` meta tags
(`src/app/layout.tsx`) so Gno-aware wallets can discover the network.

Whether a given Adena build accepts a local `http://127.0.0.1:26657` network
with chain id `dev` depends on that extension version's allowed-network rules
(some versions only accept known networks or HTTPS endpoints). This has **not
been verified in this environment** because a real browser with the Adena
extension is not available to the automation here. Do not claim local-network
Adena support until it is checked manually in a browser.

If the extension refuses the local network (`UNADDED_NETWORK` /
`SWITCH_NETWORK_REJECTED` / `AddNetwork` rejected), the exact limitation is:
the Adena popup never offers to sign for `dev`; the fallback is to verify
local-chain transactions with `gnokey` (see
[LOCAL_GNO_RUNTIME.md](LOCAL_GNO_RUNTIME.md) §5) and to test Adena against a
supported public testnet network only.

## 4. Manual Adena test procedure (browser, extension installed)

1. Start the local stack:
   - `node scripts/test-local-all.mjs` is **not** required; start `gnodev local .`
     in `chain/campusflow` (RPC `http://127.0.0.1:26657`) and the app
     (`npm run dev`) with `.env.local` as in LOCAL_GNO_RUNTIME.md §4.
2. Open `http://localhost:3000/login`.
3. **Detection**: Adena icon appears and the connect button becomes available.
4. **Connect**: click Connect; check the extension popup shows "CampusFlow".
   `window.adena.GetAccount()` returns the signer address.
5. **Network**: `window.adena.GetNetwork()` returns `chainId: "dev"`,
   `rpcUrl: "http://127.0.0.1:26657"` (or switch/add through the app's network
   badge). If the extension refuses, record the exact popup error.
6. **Signature**: click "Sign in"; approve the challenge text in the popup.
   The request to `POST /api/auth/verify` succeeds with 200 and a session
   cookie; `/api/auth/session` reports `authenticated: true`.
7. **Transaction**: submit a request; the app builds the `SubmitRequest` call
   from the server response (`chainAction`), Adena shows the network and fee;
   approve it.
8. **Confirmation**: the app polls `POST /api/requests/[id]/confirm`; the
   server reads `GetRequest`, `VerifyRequestCommitment` and locates the tx by
   its `CampusFlowAudit` event. Check `GetAuditHead()` / `GetRequest(id)` with
   `gnokey query vm/qeval`.

## 5. Regular (non-extension) tests that ran

- Wallet adapter unit tests with a fake `window.adena` and a mock provider
  (`src/components/wallet/wallet-provider.test.tsx`,
  `wallet-flow-panel.test.tsx`, `wallet-guard.test.tsx`).
- Server auth with **real** secp256k1 ADR-036 signatures
  (`src/lib/security/wallet-proof.test.ts`, handler integration tests).
- Request lifecycle using the server-prepared calls through `FakeRealm` in the
  handler integration tests (this is not Adena).

## 6. Honest status summary

- **Actual Adena authentication:** not performed in this session (no browser
  with the extension). The adapter and server verification are implemented and
  covered by unit/integration tests with real signatures.
- **Local Gno transaction testing:** not performed in this session (tool
  probes were blocked by the shell safety classifier; no `gnodev` run).
  Procedure and `gnokey` commands documented.
- **Complete browser-to-Gno integration:** not run. Steps 1–8 above are the
  exact checklist to run it once on a workstation with the extension.
