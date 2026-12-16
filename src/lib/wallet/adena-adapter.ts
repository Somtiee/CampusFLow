import {
  AdenaSDK,
  AdenaWalletProvider,
  ConnectionState,
  type SignedArbitraryData,
  type WalletResponse,
} from "@adena-wallet/sdk";
import { MsgEndpoint } from "@gnolang/gno-js-client";
import { detectAdena, type AdenaDetection } from "./adena-detect";

/**
 * CampusFlow's wallet adapter for Adena, built on @adena-wallet/sdk.
 *
 * Behaviour verified against the SDK's source (v0.1.3):
 * - `AdenaSDK.connectWallet()` never throws: on rejection it resolves and
 *   leaves `getConnectionState()` at DISCONNECTED. We read the state after.
 * - `AdenaSDK` instance methods throw "not connect wallet" until the SDK
 *   thinks it's connected, so silent probes (restoring a connection on page
 *   load without a popup) use the SDK's `AdenaWalletProvider` directly.
 * - Adena's `On()` has no unsubscribe, so event listeners are registered once
 *   per adapter and fanned out to subscribers here.
 * - `isSession` is NOT used: it would call AddEstablish (a popup for sites
 *   that aren't connected yet) on every page load.
 * - `disconnectWallet()` only clears the SDK's own state; it doesn't revoke
 *   the site in Adena. Users remove the site in Adena's settings for that.
 *
 * Never handles private keys or mnemonics: those never leave the extension.
 */

export interface WalletAccount {
  address: string;
  chainId: string;
}

export interface WalletNetwork {
  chainId: string;
  networkName: string;
  rpcUrl: string;
}

export type ProbeResult =
  | { kind: "connected"; account: WalletAccount; network: WalletNetwork }
  | { kind: "not-connected" }
  | { kind: "locked" }
  | { kind: "no-account" }
  | { kind: "error"; message: string };

export type ConnectResult = ProbeResult | { kind: "rejected" };

export type SwitchResult = "switched" | "rejected" | "unadded" | "failed";

export type SignResult =
  | { ok: true; proof: SignedArbitraryData }
  | { ok: false; reason: "rejected" | "unsupported" | "account-mismatch" | "locked" | "not-connected" | "failed"; message?: string };

export interface RealmCallParams {
  caller: string;
  pkgPath: string;
  func: string;
  args: string[];
  gasFee: number;
  gasWanted: number;
  networkInfo?: { chainId: string; rpcUrl: string };
  memo?: string;
}

export type DoContractResult =
  | { ok: true; hash: string | null }
  | { ok: false; reason: "rejected" | "insufficient-balance" | "network-mismatch" | "failed" | "unsupported"; message?: string };

export interface WalletEvents {
  onAccountChange?: (address: string) => void;
  onNetworkChange?: (chainId: string) => void;
  onConnectionChange?: (event: "connect" | "disconnect") => void;
}

export interface WalletAdapter {
  detect(): AdenaDetection;
  probe(): Promise<ProbeResult>;
  connect(): Promise<ConnectResult>;
  disconnect(): void;
  switchNetwork(chainId: string): Promise<SwitchResult>;
  addNetwork(network: { chainId: string; chainName: string; rpcUrl: string }): Promise<"added" | "rejected" | "failed">;
  signArbitrary(signer: string, data: string): Promise<SignResult>;
  doContract(params: RealmCallParams): Promise<DoContractResult>;
  subscribe(events: WalletEvents): () => void;
}

const SITE_NAME = "CampusFlow";

function failureType(response: Pick<WalletResponse<unknown>, "status" | "type">): string | null {
  return response.status === "success" ? null : String(response.type);
}

/**
 * Some extension builds return response types the SDK's mapper doesn't list
 * (it throws "is not response type"). For read calls we then fall back to the
 * documented extension API on `window.adena`.
 */
async function rawCall<T>(fn: "GetAccount" | "GetNetwork"): Promise<{ status: string; type: string; data: T }> {
  const adena = window.adena;
  if (!adena) throw new Error("Adena not installed");
  return (await adena[fn]()) as unknown as { status: string; type: string; data: T };
}

export function createAdenaAdapter(): WalletAdapter {
  let provider: AdenaWalletProvider | null = null;
  let sdk: AdenaSDK | null = null;
  const subscribers = new Set<WalletEvents>();
  let nativeListenersBound = false;

  function ensure() {
    if (!provider) {
      provider = new AdenaWalletProvider();
      sdk = new AdenaSDK(provider, { isSession: false });
      sdk.onConnectionChange({
        callback: (event) => subscribers.forEach((s) => s.onConnectionChange?.(event)),
      });
    }
    if (!nativeListenersBound && window.adena) {
      provider.onChangeAccount({ callback: (address) => subscribers.forEach((s) => s.onAccountChange?.(String(address ?? ""))) });
      provider.onChangeNetwork({ callback: (chainId) => subscribers.forEach((s) => s.onNetworkChange?.(String(chainId ?? ""))) });
      nativeListenersBound = true;
    }
    return { provider, sdk: sdk! };
  }

  async function readAccount(): Promise<ProbeResult | WalletAccount> {
    const { provider } = ensure();
    let res: { status: string; type: string; data: { address?: string; chainId?: string } | null };
    try {
      res = (await provider.getAccount()) as typeof res;
    } catch {
      res = await rawCall<{ address?: string; chainId?: string }>("GetAccount");
    }
    if (res.status !== "success") {
      if (res.type === "WALLET_LOCKED") return { kind: "locked" };
      if (res.type === "NO_ACCOUNT") return { kind: "no-account" };
      if (res.type === "NOT_CONNECTED") return { kind: "not-connected" };
      return { kind: "error", message: String(res.type) };
    }
    if (!res.data?.address) return { kind: "error", message: "Adena returned no address" };
    return { address: res.data.address, chainId: res.data.chainId ?? "" };
  }

  async function readNetwork(): Promise<WalletNetwork | ProbeResult> {
    const { provider } = ensure();
    let res: { status: string; type: string; data: Partial<WalletNetwork> | null };
    try {
      res = (await provider.getNetwork()) as typeof res;
    } catch {
      res = await rawCall<Partial<WalletNetwork>>("GetNetwork");
    }
    if (res.status !== "success" || !res.data?.chainId) {
      if (res.type === "WALLET_LOCKED") return { kind: "locked" };
      if (res.type === "NOT_CONNECTED") return { kind: "not-connected" };
      return { kind: "error", message: String(res.type) };
    }
    return { chainId: res.data.chainId, networkName: res.data.networkName ?? res.data.chainId, rpcUrl: res.data.rpcUrl ?? "" };
  }

  async function probe(): Promise<ProbeResult> {
    if (detectAdena().status === "not-installed") return { kind: "not-connected" };
    try {
      const account = await readAccount();
      if ("kind" in account) return account;
      const network = await readNetwork();
      if ("kind" in network) return network;
      return { kind: "connected", account, network };
    } catch (error) {
      return { kind: "error", message: error instanceof Error ? error.message : "Unknown wallet error" };
    }
  }

  return {
    detect: detectAdena,

    probe,

    async connect() {
      if (detectAdena().status === "not-installed") return { kind: "not-connected" };
      const { sdk } = ensure();
      // Name the site in Adena's approval prompt. Already-connected sites
      // resolve without a prompt.
      try {
        const established = await window.adena!.AddEstablish(SITE_NAME);
        const type = String(established.type);
        if (String(established.status) !== "success" && type !== "ALREADY_CONNECTED") {
          if (type === "CONNECTION_REJECTED") return { kind: "rejected" };
          if (type === "WALLET_LOCKED") return { kind: "locked" };
          return { kind: "error", message: type };
        }
      } catch (error) {
        return { kind: "error", message: error instanceof Error ? error.message : "Connection failed" };
      }
      // Sync the SDK's connection state (resolves without a prompt now).
      await sdk.connectWallet();
      if (sdk.getConnectionState() !== ConnectionState.CONNECTED) return { kind: "rejected" };
      return probe();
    },

    disconnect() {
      if (sdk) sdk.disconnectWallet();
    },

    async switchNetwork(chainId) {
      const { provider } = ensure();
      try {
        const res = await provider.switchNetwork({ chainId });
        const failure = failureType(res);
        if (!failure || failure === "REDUNDANT_CHANGE_REQUEST") return "switched";
        if (failure === "UNADDED_NETWORK") return "unadded";
        if (failure === "SWITCH_NETWORK_REJECTED") return "rejected";
        return "failed";
      } catch {
        return "failed";
      }
    },

    async addNetwork(network) {
      const { provider } = ensure();
      try {
        const res = await provider.addNetwork(network);
        const failure = failureType(res);
        if (!failure || failure === "NETWORK_ALREADY_EXISTS") return "added";
        return failure === "ADD_NETWORK_REJECTED" ? "rejected" : "failed";
      } catch {
        return "failed";
      }
    },

    async signArbitrary(signer, data) {
      if (detectAdena().status !== "ready") return { ok: false, reason: "unsupported" };
      const { provider } = ensure();
      try {
        const res = await provider.signArbitrary({ signer, data });
        const failure = failureType(res);
        if (!failure && res.data) return { ok: true, proof: res.data };
        switch (failure) {
          case "SIGN_REJECTED":
            return { ok: false, reason: "rejected" };
          case "UNSUPPORTED_TYPE":
            return { ok: false, reason: "unsupported" };
          case "ACCOUNT_MISMATCH":
            return { ok: false, reason: "account-mismatch" };
          case "WALLET_LOCKED":
            return { ok: false, reason: "locked" };
          case "NOT_CONNECTED":
            return { ok: false, reason: "not-connected" };
          default:
            return { ok: false, reason: "failed", message: failure ?? "No signature returned" };
        }
      } catch (error) {
        return { ok: false, reason: "failed", message: error instanceof Error ? error.message : undefined };
      }
    },

    async doContract(params) {
      if (detectAdena().status !== "ready") return { ok: false, reason: "unsupported" };
      const adena = window.adena;
      if (!adena || typeof adena.DoContract !== "function") return { ok: false, reason: "unsupported" };
      try {
        const res = await adena.DoContract({
          messages: [{
            type: MsgEndpoint.MSG_CALL,
            value: {
              caller: params.caller,
              send: "",
              max_deposit: "",
              pkg_path: params.pkgPath,
              func: params.func,
              args: params.args,
            },
          }],
          gasFee: params.gasFee,
          gasWanted: params.gasWanted,
          memo: params.memo,
          ...(params.networkInfo ? { networkInfo: params.networkInfo } : {}),
        });
        // Success shape: { status: "success", type: "TRANSACTION_SENT", data: {...} }.
        const r = res as { status?: string; type?: string; data?: { hash?: string; log?: string } };
        if (r.status === "success") return { ok: true, hash: r.data?.hash ?? null };
        const t = String(r.type ?? "");
        if (t === "TRANSACTION_REJECTED" || t === "SIGN_REJECTED") return { ok: false, reason: "rejected" };
        if (t === "ACCOUNT_MISMATCH") return { ok: false, reason: "network-mismatch" };
        if (/insufficient|balance/i.test(t) || /insufficient/i.test(r.data?.log ?? ""))
          return { ok: false, reason: "insufficient-balance", message: r.data?.log };
        return { ok: false, reason: "failed", message: r.data?.log ?? t };
      } catch (error) {
        return { ok: false, reason: "failed", message: error instanceof Error ? error.message : undefined };
      }
    },

    subscribe(events) {
      ensure();
      subscribers.add(events);
      return () => subscribers.delete(events);
    },
  };
}
