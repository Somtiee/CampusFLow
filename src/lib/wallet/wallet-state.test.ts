import { describe, expect, it } from "vitest";
import { initialWalletState, networkMatches, walletReducer, type WalletAction, type WalletState } from "./wallet-state";

const A = "g1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "g1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const onyx = { chainId: "onyx-1", networkName: "Onyx", rpcUrl: "https://rpc" };
const other = { chainId: "gnoland1", networkName: "Gno.land", rpcUrl: "https://rpc2" };

const run = (...actions: WalletAction[]): WalletState => actions.reduce(walletReducer, initialWalletState);
const connected = (address = A, network = onyx, source: "restore" | "connect" | "event" = "connect"): WalletAction => ({
  type: "probe-result",
  source,
  result: { kind: "connected", account: { address, chainId: network.chainId }, network },
});
const ready: WalletAction = { type: "detected", detection: { status: "ready", version: "1.10.0" } };

describe("walletReducer", () => {
  it("A: not installed", () => {
    expect(run({ type: "detected", detection: { status: "not-installed" } }).status).toBe("not-installed");
  });

  it("reports an extension too old to sign", () => {
    expect(run({ type: "detected", detection: { status: "unsupported", version: "1.0.0" } })).toMatchObject({
      status: "unsupported",
      version: "1.0.0",
    });
  });

  it("B → C → E: disconnected, connecting, connected", () => {
    expect(run(ready).status).toBe("disconnected");
    expect(run(ready, { type: "connect-start" }).status).toBe("connecting");
    const s = run(ready, { type: "connect-start" }, connected());
    expect(s).toMatchObject({ status: "connected", account: { address: A } });
    expect(networkMatches(s, "onyx-1")).toBe(true);
  });

  it("D: connection rejected", () => {
    expect(run(ready, { type: "connect-start" }, { type: "probe-result", source: "connect", result: { kind: "rejected" } }).status).toBe(
      "rejected",
    );
  });

  it("F: records an account change, keeping the original account through further changes", () => {
    const s = run(ready, connected(A), connected(B, onyx, "event"));
    expect(s.accountChange).toEqual({ from: A, to: B });
    const again = walletReducer(s, connected("g1cccccccccccccccccccccccccccccccccccccc", onyx, "event"));
    expect(again.accountChange?.from).toBe(A);
    expect(walletReducer(again, { type: "acknowledge-account-change" }).accountChange).toBeNull();
  });

  it("G → H: network mismatch, then a pending switch that resolves", () => {
    const mismatch = run(ready, connected(A, other));
    expect(networkMatches(mismatch, "onyx-1")).toBe(false);
    const pending = walletReducer(mismatch, { type: "switch-start" });
    expect(pending.networkSwitch).toBe("pending");
    // The network-change event arrives before the switch call resolves.
    const switched = walletReducer(pending, connected(A, onyx, "event"));
    expect(switched.networkSwitch).toBe("pending");
    expect(walletReducer(switched, { type: "switch-result", result: "switched" }).networkSwitch).toBe("idle");
    expect(walletReducer(pending, { type: "switch-result", result: "rejected" }).networkSwitch).toBe("rejected");
    expect(walletReducer(pending, { type: "switch-result", result: "unadded" }).networkSwitch).toBe("unadded");
  });

  it("I: locked", () => {
    expect(run(ready, connected(), { type: "probe-result", source: "event", result: { kind: "locked" } }).status).toBe("locked");
  });

  it("J: flags an unexpected disconnect, but not a user-initiated one", () => {
    const lost = run(ready, connected(), { type: "probe-result", source: "event", result: { kind: "not-connected" } });
    expect(lost).toMatchObject({ status: "disconnected", lostConnection: true, account: null });
    expect(run(ready, connected(), { type: "user-disconnected" }).lostConnection).toBe(false);
    expect(walletReducer(lost, { type: "connect-start" }).lostConnection).toBe(false);
  });

  it("a restore that finds no connection is not 'unexpected'", () => {
    expect(run(ready, { type: "probe-result", source: "restore", result: { kind: "not-connected" } }).lostConnection).toBe(false);
  });

  it("keeps errors visible", () => {
    expect(run(ready, { type: "probe-result", source: "connect", result: { kind: "error", message: "boom" } })).toMatchObject({
      status: "error",
      error: "boom",
    });
  });
});
