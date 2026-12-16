import type { AdenaDetection } from "./adena-detect";
import type { ConnectResult, SwitchResult, WalletAccount, WalletNetwork } from "./adena-adapter";

/**
 * Pure wallet connection state machine. The provider component performs the
 * side effects (calling the adapter) and feeds results in as actions; every
 * UI state (A–J in docs/WALLET_UX.md) is derived from this state.
 */
export type WalletStatus =
  | "detecting" // looking for the extension
  | "not-installed" // A
  | "unsupported" // Adena present but too old to sign sign-in messages
  | "disconnected" // B (and J when lostConnection)
  | "connecting" // C
  | "rejected" // D
  | "locked" // I
  | "no-account" // Adena installed but no account created yet
  | "connected" // E
  | "error";

export type NetworkSwitchStatus = "idle" | "pending" | "rejected" | "unadded" | "failed";

export interface WalletState {
  status: WalletStatus;
  version: string | null;
  account: WalletAccount | null;
  network: WalletNetwork | null;
  networkSwitch: NetworkSwitchStatus;
  /** F: the active account changed while CampusFlow was open. */
  accountChange: { from: string; to: string } | null;
  /** J: the wallet stopped answering as connected without the user disconnecting. */
  lostConnection: boolean;
  error: string | null;
}

export type WalletAction =
  | { type: "detected"; detection: AdenaDetection }
  | { type: "connect-start" }
  | { type: "probe-result"; result: ConnectResult; source: "restore" | "connect" | "event" }
  | { type: "user-disconnected" }
  | { type: "switch-start" }
  | { type: "switch-result"; result: SwitchResult | "added" }
  | { type: "acknowledge-account-change" };

export const initialWalletState: WalletState = {
  status: "detecting",
  version: null,
  account: null,
  network: null,
  networkSwitch: "idle",
  accountChange: null,
  lostConnection: false,
  error: null,
};

export function walletReducer(state: WalletState, action: WalletAction): WalletState {
  switch (action.type) {
    case "detected": {
      const d = action.detection;
      if (d.status === "not-installed") return { ...initialWalletState, status: "not-installed" };
      if (d.status === "unsupported") return { ...initialWalletState, status: "unsupported", version: d.version };
      return { ...state, status: "disconnected", version: d.version };
    }

    case "connect-start":
      return { ...state, status: "connecting", error: null, lostConnection: false };

    case "probe-result": {
      const r = action.result;
      switch (r.kind) {
        case "connected": {
          const previous = state.account?.address;
          const changed = previous !== undefined && previous !== r.account.address;
          return {
            ...state,
            status: "connected",
            account: r.account,
            network: r.network,
            error: null,
            lostConnection: false,
            networkSwitch: state.networkSwitch === "pending" ? "pending" : "idle",
            accountChange: changed
              ? { from: state.accountChange?.from ?? previous, to: r.account.address }
              : state.accountChange,
          };
        }
        case "not-connected":
          return {
            ...state,
            status: "disconnected",
            account: null,
            network: null,
            networkSwitch: "idle",
            lostConnection: action.source === "event" && state.status === "connected" ? true : state.lostConnection && action.source === "event",
            error: null,
          };
        case "rejected":
          return { ...state, status: "rejected", account: null, network: null, error: null };
        case "locked":
          return { ...state, status: "locked", network: null, error: null };
        case "no-account":
          return { ...state, status: "no-account", account: null, network: null, error: null };
        case "error":
          return { ...state, status: "error", error: r.message };
      }
      return state;
    }

    case "user-disconnected":
      return {
        ...state,
        status: "disconnected",
        account: null,
        network: null,
        networkSwitch: "idle",
        accountChange: null,
        lostConnection: false,
        error: null,
      };

    case "switch-start":
      return { ...state, networkSwitch: "pending" };

    case "switch-result":
      return {
        ...state,
        networkSwitch:
          action.result === "switched" || action.result === "added" ? "idle" : action.result,
      };

    case "acknowledge-account-change":
      return { ...state, accountChange: null };
  }
}

export function networkMatches(state: WalletState, expectedChainId: string): boolean {
  return state.status === "connected" && state.network?.chainId === expectedChainId;
}
