import { describe, expect, it } from "vitest";
import type { SessionSummary } from "@/lib/auth/principal";
import { deriveLoginView, loginStep, postSignInPath } from "./login-view";
import { initialWalletState, type WalletState } from "./wallet-state";

const A = "g1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const onyx = { chainId: "onyx-1", networkName: "Onyx", rpcUrl: "" };
const connected: WalletState = { ...initialWalletState, status: "connected", account: { address: A, chainId: "onyx-1" }, network: onyx };
const idle = { step: "idle" as const, failure: null };

const view = (wallet: WalletState, extra: Partial<Parameters<typeof deriveLoginView>[0]> = {}) =>
  deriveLoginView({ wallet, onExpectedNetwork: wallet.network?.chainId === "onyx-1", auth: idle, session: null, ...extra });

describe("deriveLoginView", () => {
  it("maps wallet states to views", () => {
    expect(view({ ...initialWalletState, status: "not-installed" }).kind).toBe("not-installed");
    expect(view({ ...initialWalletState, status: "disconnected" })).toEqual({ kind: "disconnected", lost: false });
    expect(view({ ...initialWalletState, status: "disconnected", lostConnection: true })).toEqual({ kind: "disconnected", lost: true });
    expect(view({ ...initialWalletState, status: "connecting" }).kind).toBe("connecting");
    expect(view({ ...initialWalletState, status: "rejected" }).kind).toBe("rejected");
    expect(view({ ...initialWalletState, status: "locked" }).kind).toBe("locked");
    expect(view(connected).kind).toBe("ready");
  });

  it("never offers sign-in on the wrong network", () => {
    const wrong = { ...connected, network: { ...onyx, chainId: "gnoland1" } };
    expect(view(wrong)).toMatchObject({ kind: "network-mismatch", switchStatus: "idle" });
    expect(view({ ...wrong, networkSwitch: "pending" })).toMatchObject({ kind: "network-mismatch", switchStatus: "pending" });
  });

  it("shows authentication progress and failures", () => {
    expect(view(connected, { auth: { step: "signing", failure: null } })).toMatchObject({ kind: "authenticating", step: "signing" });
    expect(view(connected, { auth: { step: "failed", failure: { code: "SIGN_REJECTED", message: "no" } } })).toMatchObject({
      kind: "auth-failed",
      code: "SIGN_REJECTED",
    });
  });

  it("only treats a session as signed in when the wallet matches it", () => {
    const session: SessionSummary = {
      authenticated: true,
      address: A,
      chainId: "onyx-1",
      accessState: "VERIFIED_STUDENT",
      homePath: "/student",
      chainStatus: "FRESH",
      onboarding: { open: null, lastDecision: null },
      expiresAt: "",
      absoluteExpiresAt: "",
    };
    expect(view(connected, { session }).kind).toBe("signed-in");
    const other = { ...connected, account: { address: "g1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", chainId: "onyx-1" } };
    expect(view(other, { session }).kind).toBe("ready");
  });

  it("assigns progress steps", () => {
    expect(loginStep({ kind: "disconnected", lost: false })).toBe(1);
    expect(loginStep({ kind: "connecting" })).toBe(2);
    expect(loginStep({ kind: "authenticating", step: "signing", account: { address: A, chainId: "onyx-1" } })).toBe(3);
  });
});

describe("postSignInPath", () => {
  const base = {
    authenticated: true as const,
    address: A,
    chainId: "onyx-1",
    chainStatus: "FRESH" as const,
    onboarding: { open: null, lastDecision: null },
    expiresAt: "",
    absoluteExpiresAt: "",
  };
  it("honours a permitted next path", () => {
    expect(postSignInPath({ ...base, accessState: "VERIFIED_STUDENT", homePath: "/student" }, "/student/requests")).toBe("/student/requests");
  });
  it("falls back to the home portal for paths the session can't open", () => {
    expect(postSignInPath({ ...base, accessState: "CONNECTED", homePath: "/onboarding" }, "/admin/staff")).toBe("/onboarding");
    expect(postSignInPath({ ...base, accessState: "VERIFIED_STUDENT", homePath: "/student" }, "//evil.example")).toBe("/student");
  });
});
