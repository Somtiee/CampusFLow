"use client";

import { LockKeyhole, LogIn, Network, PlugZap, UserRoundX, WifiOff } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { StatePanel } from "@/components/feedback/error-state";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { useWallet, type SignOutReason } from "./wallet-provider";

/**
 * Keeps a protected page consistent with the wallet after the server gate
 * has let it render:
 *   - session gone (account switched, wallet disconnected, expired) → the
 *     page content is replaced by a "session ended" panel (F, J);
 *   - wallet locked, disconnected or on the wrong network → a banner with
 *     the fix (I, B, G, H). Viewing continues; anything that needs a
 *     signature is blocked by the wallet itself.
 * This is UX only. Authorisation is enforced by the server on every request.
 */
export function WalletGuard({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const w = useWallet();
  const pathname = usePathname();
  const settled = useSettled(900);

  if (w.session.status === "ready" && !w.session.summary.authenticated) {
    return <SessionEnded reason={w.lastSignOut} next={pathname} compact={compact} />;
  }

  return (
    <>
      {settled && <WalletBanner />}
      {w.session.status === "error" && (
        <Alert
          tone="warning"
          title="Couldn't confirm your session"
          className="mb-5"
          action={
            <Button size="sm" variant="secondary" onClick={() => void w.refreshSession()}>
              Retry
            </Button>
          }
        >
          CampusFlow&apos;s server didn&apos;t answer. What you see may be out of date.
        </Alert>
      )}
      {children}
    </>
  );
}

/** Avoid flashing "not connected" while Adena restores a previous connection. */
function useSettled(ms: number) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return settled;
}

const endedCopy: Record<SignOutReason | "expired", { icon: typeof LogIn; title: string; body: string }> = {
  "account-changed": {
    icon: UserRoundX,
    title: "You switched accounts in Adena",
    body: "For your security, the session for the previous account has ended. Sign in again to continue with the account now active in Adena.",
  },
  "wallet-disconnected": {
    icon: WifiOff,
    title: "Your wallet disconnected",
    body: "Adena stopped responding as connected, so your session was ended. Reconnect and sign in to continue.",
  },
  "network-changed": {
    icon: WifiOff,
    title: "You switched networks in Adena",
    body: "Your session was issued for another network, so it was ended. Switch back and sign in again to continue.",
  },
  user: { icon: LogIn, title: "You've signed out", body: "Your CampusFlow session has ended on this device." },
  expired: { icon: LogIn, title: "Your session has ended", body: "Sessions end after a period of inactivity or when revoked. Sign in again to continue." },
};

function SessionEnded({ reason, next, compact }: { reason: SignOutReason | null; next: string; compact: boolean }) {
  const copy = endedCopy[reason ?? "expired"];
  return (
    <div className={compact ? "" : "rounded-xl border border-line bg-surface shadow-xs"} role="alert">
      <StatePanel
        icon={copy.icon}
        tone="warning"
        title={copy.title}
        actions={
          <ButtonLink href={`/login?next=${encodeURIComponent(next)}`} size="lg">
            Sign in again
          </ButtonLink>
        }
      >
        {copy.body}
      </StatePanel>
    </div>
  );
}

function WalletBanner() {
  const w = useWallet();
  const { wallet, expected } = w;

  switch (wallet.status) {
    case "not-installed":
      return (
        <Alert tone="warning" title="Adena isn't available in this browser" className="mb-5">
          You can keep browsing, but anything that needs your wallet&apos;s signature won&apos;t work here.
        </Alert>
      );
    case "locked":
      return (
        <Alert
          tone="warning"
          title="Adena is locked"
          className="mb-5"
          action={
            <Button size="sm" variant="secondary" leadingIcon={<LockKeyhole className="size-4" />} onClick={() => void w.connect()}>
              I&apos;ve unlocked it
            </Button>
          }
        >
          Unlock Adena in its own window to sign actions. Never enter your wallet password on a website.
        </Alert>
      );
    case "disconnected":
    case "rejected":
      return (
        <Alert
          tone="info"
          title="Adena isn't connected to this page"
          className="mb-5"
          action={
            <Button size="sm" variant="secondary" leadingIcon={<PlugZap className="size-4" />} onClick={() => void w.connect()}>
              Connect Adena
            </Button>
          }
        >
          Your session is still active. Reconnect the same account to sign actions.
        </Alert>
      );
    case "connecting":
      return (
        <Alert tone="info" title="Approve the connection in Adena" className="mb-5" live>
          Waiting for Adena…
        </Alert>
      );
    case "connected":
      if (w.onExpectedNetwork || !wallet.network) return null;
      return (
        <Alert
          tone="warning"
          title={`Adena is on ${wallet.network.networkName}`}
          className="mb-5"
          live
          action={
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Network className="size-4" />}
              loading={wallet.networkSwitch === "pending"}
              onClick={() => void (wallet.networkSwitch === "unadded" ? w.addExpectedNetwork() : w.switchToExpectedNetwork())}
            >
              {wallet.networkSwitch === "unadded" ? `Add ${expected.networkName}` : `Switch to ${expected.networkName}`}
            </Button>
          }
        >
          CampusFlow only accepts {expected.networkName} (<span className="font-mono">{expected.chainId}</span>). Nothing will be
          signed on another network.
          {wallet.networkSwitch === "rejected" && " The last switch request was declined."}
        </Alert>
      );
    default:
      return null;
  }
}
