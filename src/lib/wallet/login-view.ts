import { PORTAL_ACCESS, type AccessState } from "@/lib/auth/access";
import { safeNextPath } from "@/lib/auth/constants";
import type { SessionSummary } from "@/lib/auth/principal";
import type { WalletAccount, WalletNetwork } from "./adena-adapter";
import type { NetworkSwitchStatus, WalletState } from "./wallet-state";

export type AuthStepName = "requesting" | "signing" | "verifying";

/** One UI state for the sign-in surface (see docs/WALLET_UX.md, states A–L). */
export type LoginView =
  | { kind: "detecting" }
  | { kind: "not-installed" } // A
  | { kind: "unsupported"; version: string | null }
  | { kind: "no-account" }
  | { kind: "disconnected"; lost: boolean } // B, J
  | { kind: "connecting" } // C
  | { kind: "rejected" } // D
  | { kind: "locked" } // I
  | { kind: "wallet-error"; message: string }
  | { kind: "network-mismatch"; current: WalletNetwork; switchStatus: NetworkSwitchStatus } // G, H
  | { kind: "ready"; account: WalletAccount; network: WalletNetwork; accountChange: { from: string; to: string } | null } // E, F
  | { kind: "authenticating"; step: AuthStepName; account: WalletAccount } // K
  | { kind: "auth-failed"; code: string; message: string; account: WalletAccount | null } // L
  | { kind: "signed-in"; address: string; accessState: AccessState; homePath: string };

export function deriveLoginView(input: {
  wallet: WalletState;
  onExpectedNetwork: boolean;
  auth: { step: "idle" | AuthStepName | "failed"; failure: { code: string; message: string } | null };
  session: SessionSummary | null;
}): LoginView {
  const { wallet, auth, session } = input;

  if (session?.authenticated && wallet.status === "connected" && wallet.account?.address === session.address) {
    return { kind: "signed-in", address: session.address, accessState: session.accessState, homePath: session.homePath };
  }
  if (auth.step === "requesting" || auth.step === "signing" || auth.step === "verifying") {
    if (wallet.account) return { kind: "authenticating", step: auth.step, account: wallet.account };
  }
  if (auth.step === "failed" && auth.failure) {
    return { kind: "auth-failed", code: auth.failure.code, message: auth.failure.message, account: wallet.account };
  }

  switch (wallet.status) {
    case "detecting":
      return { kind: "detecting" };
    case "not-installed":
      return { kind: "not-installed" };
    case "unsupported":
      return { kind: "unsupported", version: wallet.version };
    case "no-account":
      return { kind: "no-account" };
    case "disconnected":
      return { kind: "disconnected", lost: wallet.lostConnection };
    case "connecting":
      return { kind: "connecting" };
    case "rejected":
      return { kind: "rejected" };
    case "locked":
      return { kind: "locked" };
    case "error":
      return { kind: "wallet-error", message: wallet.error ?? "Adena returned an unexpected error." };
    case "connected":
      if (!wallet.account || !wallet.network) return { kind: "wallet-error", message: "Adena didn't report an account." };
      if (!input.onExpectedNetwork) {
        return { kind: "network-mismatch", current: wallet.network, switchStatus: wallet.networkSwitch };
      }
      return { kind: "ready", account: wallet.account, network: wallet.network, accountChange: wallet.accountChange };
  }
}

/** Onboarding step (1–6) a login view belongs to, for the progress indicator. */
export function loginStep(view: LoginView): 1 | 2 | 3 {
  switch (view.kind) {
    case "detecting":
    case "not-installed":
    case "unsupported":
    case "no-account":
    case "disconnected":
      return 1;
    case "authenticating":
    case "auth-failed":
    case "signed-in":
      return 3;
    default:
      return 2;
  }
}

/**
 * Where to go after sign-in: the requested protected page if the new
 * session may open it, otherwise the session's home portal.
 */
export function postSignInPath(summary: Extract<SessionSummary, { authenticated: true }>, next: string | null): string {
  const safe = safeNextPath(next);
  if (safe) {
    const portal = safe.split("/")[1] as keyof typeof PORTAL_ACCESS;
    if (PORTAL_ACCESS[portal]?.includes(summary.accessState)) return safe;
  }
  return summary.homePath;
}
