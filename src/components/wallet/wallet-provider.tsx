"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { SessionSummary } from "@/lib/auth/principal";
import { gnoNetwork } from "@/lib/config/network";
import { ApiRequestError, fetchJson, setActiveWalletAddress, withTimeout } from "@/lib/http/fetch-json";
import { createAdenaAdapter, type DoContractResult, type RealmCallParams, type WalletAdapter } from "@/lib/wallet/adena-adapter";
import { initialWalletState, networkMatches, walletReducer, type WalletState } from "@/lib/wallet/wallet-state";

/**
 * Wallet + session context for the whole app.
 *
 * - Wallet state comes from Adena through the adapter (never from user input).
 * - Session state comes from the server (/api/auth/session). A connected
 *   wallet is NOT a session: only a verified signature creates one.
 * - Consistency: if the wallet's account stops matching the session, or the
 *   wallet connection is lost, the server session is ended immediately.
 */

const AUTOCONNECT_KEY = "campusflow.wallet.autoconnect";
const SIGN_TIMEOUT_MS = 3 * 60_000;

export type AuthStep = "idle" | "requesting" | "signing" | "verifying" | "failed";

export interface AuthFailure {
  code: string;
  message: string;
}

export type SessionState =
  | { status: "loading" }
  | { status: "ready"; summary: SessionSummary }
  | { status: "error"; message: string };

export type SignOutReason = "user" | "account-changed" | "network-changed" | "wallet-disconnected";

/** The reason recorded server-side (authentication_events) for each sign-out. */
const SERVER_REASON: Record<SignOutReason, string> = {
  user: "SIGN_OUT",
  "account-changed": "WALLET_CHANGED",
  "network-changed": "NETWORK_CHANGED",
  "wallet-disconnected": "WALLET_DISCONNECTED",
};

interface WalletContextValue {
  wallet: WalletState;
  expected: typeof gnoNetwork;
  onExpectedNetwork: boolean;
  session: SessionState;
  auth: { step: AuthStep; failure: AuthFailure | null };
  lastSignOut: SignOutReason | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  switchToExpectedNetwork: () => Promise<void>;
  addExpectedNetwork: () => Promise<void>;
  signIn: () => Promise<SessionSummary | null>;
  signOut: (options?: { everywhere?: boolean; reason?: SignOutReason }) => Promise<void>;
  refreshSession: () => Promise<SessionSummary | null>;
  /**
   * Prompt Adena to sign and broadcast a realm call. The session must already
   * be authenticated for the caller address. Returns the adapter's typed
   * outcome (tx hash on success; a reason tag otherwise).
   */
  doContract: (params: Omit<RealmCallParams, "networkInfo">) => Promise<DoContractResult>;
  resetAuth: () => void;
  acknowledgeAccountChange: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

const SIGN_FAILURES: Record<string, string> = {
  rejected: "You declined the signature request in Adena.",
  unsupported: "This version of Adena can't sign sign-in messages. Update Adena and try again.",
  "account-mismatch": "Adena's active account changed during sign-in. Try again.",
  locked: "Adena is locked. Unlock it and try again.",
  "not-connected": "CampusFlow isn't connected to Adena any more. Connect again.",
  failed: "Adena couldn't sign the message.",
};

async function loadSession(): Promise<SessionState> {
  try {
    return { status: "ready", summary: await fetchJson<SessionSummary>("/api/auth/session") };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : "Session check failed" };
  }
}

async function requestLogout(everywhere: boolean, reason: SignOutReason): Promise<void> {
  try {
    await fetchJson(`/api/auth/logout${everywhere ? "?scope=all" : ""}`, {
      method: "POST",
      body: { reason: SERVER_REASON[reason] },
    });
  } catch {
    // The cookie may already be gone; the session check that follows is authoritative.
  }
}

export function WalletProvider({ children, adapter: injected }: { children: ReactNode; adapter?: WalletAdapter }) {
  const adapterRef = useRef<WalletAdapter | null>(injected ?? null);
  const getAdapter = useCallback(() => {
    if (!adapterRef.current) adapterRef.current = createAdenaAdapter();
    return adapterRef.current;
  }, []);

  const [wallet, dispatch] = useReducer(walletReducer, initialWalletState);
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  const [auth, setAuth] = useState<{ step: AuthStep; failure: AuthFailure | null }>({ step: "idle", failure: null });
  const [lastSignOut, setLastSignOut] = useState<SignOutReason | null>(null);
  const walletRef = useRef(wallet);
  useEffect(() => {
    walletRef.current = wallet;
  }, [wallet]);

  const refreshSession = useCallback(async () => {
    const next = await loadSession();
    setSession(next);
    return next.status === "ready" ? next.summary : null;
  }, []);

  const probe = useCallback(
    async (source: "restore" | "connect" | "event") => {
      const result = await getAdapter().probe();
      dispatch({ type: "probe-result", result, source });
    },
    [getAdapter],
  );

  // Detection (with a short retry: extensions inject after page scripts) and
  // silent restore for users who connected before and didn't disconnect.
  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    const detect = () => {
      if (cancelled) return;
      const detection = getAdapter().detect();
      if (detection.status === "not-installed" && attempts < 6) {
        attempts += 1;
        setTimeout(detect, 300);
        return;
      }
      dispatch({ type: "detected", detection });
      if (detection.status !== "not-installed" && window.localStorage.getItem(AUTOCONNECT_KEY) === "1") {
        void probe("restore");
      }
    };
    detect();
    void loadSession().then((next) => {
      if (!cancelled) setSession(next);
    });
    return () => {
      cancelled = true;
    };
  }, [getAdapter, probe]);

  // Wallet events and re-checks when the tab regains focus.
  const walletAvailable = wallet.status !== "detecting" && wallet.status !== "not-installed";
  useEffect(() => {
    if (!walletAvailable) return;
    const unsubscribe = getAdapter().subscribe({
      onAccountChange: () => void probe("event"),
      onNetworkChange: () => void probe("event"),
      onConnectionChange: () => void probe("event"),
    });
    const onFocus = () => {
      const s = walletRef.current.status;
      if (s === "connected" || s === "locked") void probe("event");
    };
    const onVisible = () => document.visibilityState === "visible" && onFocus();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [walletAvailable, getAdapter, probe]);

  /** State updates after the server session has been ended (or found gone). */
  const settleSignOut = useCallback(
    async (reason: SignOutReason) => {
      setLastSignOut(reason);
      setAuth({ step: "idle", failure: null });
      await refreshSession();
    },
    [refreshSession],
  );

  const signOut = useCallback(
    async ({ everywhere = false, reason = "user" }: { everywhere?: boolean; reason?: SignOutReason } = {}) => {
      await requestLogout(everywhere, reason);
      await settleSignOut(reason);
    },
    [settleSignOut],
  );

  // Keep the server session consistent with the wallet.
  // A session is bound to one address: if Adena moves to another account, or
  // the connection is lost, the session ends and the new account must sign in.
  // A network switch does NOT end it: the session stays bound to the
  // deployment's chain on the server, WalletGuard warns and offers to switch
  // back, and every transaction pins networkInfo to that chain.
  const sessionAddress = session.status === "ready" && session.summary.authenticated ? session.summary.address : null;
  useEffect(() => {
    if (!sessionAddress) return;
    let reason: SignOutReason | null = null;
    if (wallet.status === "connected" && wallet.account && wallet.account.address !== sessionAddress) reason = "account-changed";
    else if (wallet.lostConnection) reason = "wallet-disconnected";
    if (reason) void requestLogout(false, reason).then(() => settleSignOut(reason));
  }, [sessionAddress, wallet.status, wallet.account, wallet.lostConnection, settleSignOut]);

  // Every API call carries the wallet Adena currently reports; the server ends
  // the session if it differs from the session's address (WALLET_MISMATCH).
  useEffect(() => {
    setActiveWalletAddress(wallet.status === "connected" && wallet.account ? wallet.account.address : null);
  }, [wallet.status, wallet.account]);

  const connect = useCallback(async () => {
    dispatch({ type: "connect-start" });
    setAuth({ step: "idle", failure: null });
    const result = await withTimeout(getAdapter().connect(), SIGN_TIMEOUT_MS, () => new Error("timeout")).catch(
      (): { kind: "error"; message: string } => ({ kind: "error", message: "Adena didn't respond. Open Adena and try again." }),
    );
    dispatch({ type: "probe-result", result, source: "connect" });
    if (result.kind === "connected") window.localStorage.setItem(AUTOCONNECT_KEY, "1");
  }, [getAdapter]);

  const disconnect = useCallback(async () => {
    window.localStorage.removeItem(AUTOCONNECT_KEY);
    getAdapter().disconnect();
    dispatch({ type: "user-disconnected" });
    if (sessionAddress) await signOut({ reason: "user" });
  }, [getAdapter, sessionAddress, signOut]);

  const switchToExpectedNetwork = useCallback(async () => {
    dispatch({ type: "switch-start" });
    const result = await withTimeout(getAdapter().switchNetwork(gnoNetwork.chainId), SIGN_TIMEOUT_MS, () => new Error("timeout")).catch(
      () => "failed" as const,
    );
    dispatch({ type: "switch-result", result });
    await probe("event");
  }, [getAdapter, probe]);

  const addExpectedNetwork = useCallback(async () => {
    dispatch({ type: "switch-start" });
    const added = await getAdapter().addNetwork({
      chainId: gnoNetwork.chainId,
      chainName: gnoNetwork.networkName,
      rpcUrl: gnoNetwork.rpcUrl,
    });
    if (added !== "added") {
      dispatch({ type: "switch-result", result: added === "rejected" ? "rejected" : "failed" });
      return;
    }
    const switched = await getAdapter().switchNetwork(gnoNetwork.chainId);
    dispatch({ type: "switch-result", result: switched });
    await probe("event");
  }, [getAdapter, probe]);

  const signIn = useCallback(async (): Promise<SessionSummary | null> => {
    const current = walletRef.current;
    if (!current.account || !networkMatches(current, gnoNetwork.chainId)) {
      setAuth({ step: "failed", failure: { code: "WRONG_CHAIN", message: `Switch Adena to ${gnoNetwork.networkName} first.` } });
      return null;
    }
    const address = current.account.address;
    try {
      setAuth({ step: "requesting", failure: null });
      const challenge = await fetchJson<{ nonce: string; message: string }>("/api/auth/challenge", {
        method: "POST",
        body: { address, chainId: gnoNetwork.chainId },
      });

      setAuth({ step: "signing", failure: null });
      const signed = await withTimeout(getAdapter().signArbitrary(address, challenge.message), SIGN_TIMEOUT_MS, () =>
        Object.assign(new Error("Adena didn't respond in time. Open Adena and try again."), { code: "SIGN_TIMEOUT" }),
      );
      if (!signed.ok) {
        setAuth({ step: "failed", failure: { code: `SIGN_${signed.reason.toUpperCase()}`, message: SIGN_FAILURES[signed.reason] } });
        return null;
      }

      setAuth({ step: "verifying", failure: null });
      const summary = await fetchJson<SessionSummary>("/api/auth/verify", {
        method: "POST",
        body: { nonce: challenge.nonce, proof: signed.proof },
      });
      setSession({ status: "ready", summary });
      setLastSignOut(null);
      setAuth({ step: "idle", failure: null });
      dispatch({ type: "acknowledge-account-change" });
      return summary;
    } catch (error) {
      const failure =
        error instanceof ApiRequestError
          ? { code: error.code, message: error.message }
          : { code: (error as { code?: string }).code ?? "UNKNOWN", message: error instanceof Error ? error.message : "Sign-in failed." };
      setAuth({ step: "failed", failure });
      return null;
    }
  }, [getAdapter]);

  const value = useMemo<WalletContextValue>(
    () => ({
      wallet,
      expected: gnoNetwork,
      onExpectedNetwork: networkMatches(wallet, gnoNetwork.chainId),
      session,
      auth,
      lastSignOut,
      connect,
      disconnect,
      switchToExpectedNetwork,
      addExpectedNetwork,
      signIn,
      signOut,
      refreshSession,
      doContract: (params) =>
        getAdapter().doContract({
          ...params,
          networkInfo: { chainId: gnoNetwork.chainId, rpcUrl: gnoNetwork.rpcUrl },
        }),
      resetAuth: () => setAuth({ step: "idle", failure: null }),
      acknowledgeAccountChange: () => dispatch({ type: "acknowledge-account-change" }),
    }),
    [wallet, session, auth, lastSignOut, connect, disconnect, switchToExpectedNetwork, addExpectedNetwork, signIn, signOut, refreshSession, getAdapter],
  );

  return <WalletContext value={value}>{children}</WalletContext>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
