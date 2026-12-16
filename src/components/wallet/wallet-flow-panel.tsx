"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Download,
  ExternalLink,
  FileSignature,
  KeyRound,
  Lock,
  LogOut,
  Network,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  UserRound,
  WalletMinimal,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ACCESS_STATE_LABELS } from "@/lib/auth/access";
import { cn } from "@/lib/utils/cn";
import { shortenAddress } from "@/lib/wallet/address";
import { ADENA_INSTALL_URL } from "@/lib/wallet/adena-detect";
import type { LoginView } from "@/lib/wallet/login-view";
import { CopyAddress } from "./copy-address";
import { NetworkBadge } from "./network-badge";
import { WalletAvatar } from "./wallet-avatar";

export interface WalletFlowHandlers {
  onConnect: () => void;
  onDisconnect: () => void;
  onSwitchNetwork: () => void;
  onAddNetwork: () => void;
  onSignIn: () => void;
  onRetrySignIn: () => void;
  onContinue: () => void;
  onSignOut: () => void;
  onReload: () => void;
}

/**
 * Presentational wallet sign-in surface. Renders exactly one state per
 * LoginView and always offers a way forward: no dead ends, no endless spinners.
 */
export function WalletFlowPanel({
  view,
  expected,
  handlers,
  notice,
}: {
  view: LoginView;
  expected: { chainId: string; networkName: string };
  handlers: WalletFlowHandlers;
  notice?: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <div aria-live="polite">
      {notice}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={view.kind === "authenticating" ? "authenticating" : view.kind}
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          <ViewBody view={view} expected={expected} h={handlers} />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function Header({ icon: Icon, tone = "brand", title, children }: { icon: typeof Check; tone?: "brand" | "warning" | "danger" | "success"; title: string; children?: ReactNode }) {
  const ring = {
    brand: "bg-navy-50 text-navy-800 dark:text-ink",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    success: "bg-success-soft text-success",
  }[tone];
  return (
    <div>
      <div className={cn("grid size-11 place-items-center rounded-xl", ring)}>
        <Icon className="size-5" aria-hidden />
      </div>
      <h2 className="mt-5 text-xl font-semibold tracking-tight text-ink sm:text-[1.375rem]">{title}</h2>
      {children && <div className="mt-2 text-[0.9375rem] leading-relaxed text-ink-secondary">{children}</div>}
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-7 flex flex-col gap-2.5">{children}</div>;
}

function AccountCard({ address, network, matches }: { address: string; network: { chainId: string; networkName: string }; matches: boolean }) {
  return (
    <div className="mt-6 flex items-center gap-3 rounded-lg border border-line bg-surface-muted p-3">
      <WalletAvatar address={address} className="size-10" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-ink-tertiary">Connected account</p>
        <CopyAddress address={address} className="-ml-1.5" />
      </div>
      <NetworkBadge name={network.networkName} chainId={network.chainId} matches={matches} className="hidden sm:inline-flex" />
    </div>
  );
}

const authSteps: { key: "requesting" | "signing" | "verifying"; label: string; hint: string }[] = [
  { key: "requesting", label: "Preparing a sign-in request", hint: "CampusFlow issues a one-time message for your wallet." },
  { key: "signing", label: "Waiting for your signature", hint: "Approve the message in Adena. It's free and isn't a transaction." },
  { key: "verifying", label: "Verifying your signature", hint: "CampusFlow checks the signature and opens your session." },
];

function ViewBody({ view, expected, h }: { view: LoginView; expected: { chainId: string; networkName: string }; h: WalletFlowHandlers }) {
  switch (view.kind) {
    case "detecting":
      return (
        <div role="status" className="flex items-center gap-3 py-10 text-ink-secondary">
          <Spinner className="size-5 text-navy-600 dark:text-ink-secondary" />
          Looking for your wallet…
        </div>
      );

    case "not-installed":
      return (
        <>
          <Header icon={Download} title="Install Adena to continue">
            CampusFlow uses the Adena wallet for Gno.land as your account. Install the browser extension, create or import an
            account, then come back to this page.
          </Header>
          <Actions>
            <a
              href={ADENA_INSTALL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-brand px-5 font-medium text-ink-inverse shadow-xs hover:bg-brand-hover focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              Get Adena <ExternalLink className="size-4" aria-hidden />
            </a>
            <Button variant="secondary" size="lg" onClick={h.onReload} leadingIcon={<RefreshCw className="size-4" />}>
              I&apos;ve installed it
            </Button>
          </Actions>
          <p className="mt-5 text-sm text-ink-tertiary">On a phone? Use a desktop browser with the Adena extension.</p>
        </>
      );

    case "unsupported":
      return (
        <>
          <Header icon={AlertTriangle} tone="warning" title="Update Adena to sign in">
            Adena {view.version ?? ""} can&apos;t sign CampusFlow&apos;s sign-in message. Update the extension to the latest
            version, then reload this page.
          </Header>
          <Actions>
            <a
              href={ADENA_INSTALL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-brand px-5 font-medium text-ink-inverse hover:bg-brand-hover"
            >
              Update Adena <ExternalLink className="size-4" aria-hidden />
            </a>
            <Button variant="secondary" size="lg" onClick={h.onReload}>
              Reload
            </Button>
          </Actions>
        </>
      );

    case "no-account":
      return (
        <>
          <Header icon={UserRound} tone="warning" title="Create an account in Adena">
            Adena is installed but has no account yet. Open Adena, create or import an account, then try again.
          </Header>
          <Actions>
            <Button size="lg" onClick={h.onConnect}>
              Try again
            </Button>
          </Actions>
        </>
      );

    case "disconnected":
      return (
        <>
          {view.lost && (
            <Alert tone="warning" title="Your wallet disconnected" className="mb-6" live>
              Adena stopped responding as connected, so you&apos;ve been signed out. Reconnect to continue.
            </Alert>
          )}
          <Header icon={WalletMinimal} title="Sign in with your Gno wallet">
            Your Adena wallet is your CampusFlow account. There&apos;s no password to remember and nothing to pay to sign in.
          </Header>
          <ul className="mt-6 space-y-3 text-sm">
            {[
              ["Connect", "Share your wallet address with CampusFlow."],
              ["Sign", "Approve a one-time message that proves the wallet is yours."],
              ["Verify", "Your institution confirms who you are before granting access."],
            ].map(([title, body]) => (
              <li key={title} className="flex gap-3">
                <Check className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
                <span>
                  <span className="font-medium text-ink">{title}.</span> <span className="text-ink-secondary">{body}</span>
                </span>
              </li>
            ))}
          </ul>
          <Actions>
            <Button size="lg" onClick={h.onConnect} leadingIcon={<PlugZap className="size-4" />}>
              Connect with Adena
            </Button>
          </Actions>
        </>
      );

    case "connecting":
      return (
        <>
          <Header icon={PlugZap} title="Approve the connection in Adena">
            Adena has opened a window asking to connect with CampusFlow. Connecting shares your address only. It doesn&apos;t
            send a transaction.
          </Header>
          <div role="status" className="mt-6 flex items-center gap-3 rounded-lg border border-line bg-surface-muted p-4 text-sm text-ink-secondary">
            <Spinner className="size-4 text-navy-600 dark:text-ink-secondary" />
            Waiting for Adena…
          </div>
          <p className="mt-4 text-sm text-ink-tertiary">Don&apos;t see it? Click the Adena icon in your browser&apos;s toolbar.</p>
          <Actions>
            <Button variant="ghost" size="lg" onClick={h.onDisconnect}>
              Cancel
            </Button>
          </Actions>
        </>
      );

    case "rejected":
      return (
        <>
          <Header icon={XCircle} tone="danger" title="Connection not approved">
            The connection request was declined or closed. CampusFlow can&apos;t continue without connecting your wallet.
          </Header>
          <Actions>
            <Button size="lg" onClick={h.onConnect} leadingIcon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
          </Actions>
        </>
      );

    case "locked":
      return (
        <>
          <Header icon={Lock} tone="warning" title="Unlock Adena">
            Your wallet is locked. Open Adena, enter your password there (never on this site), then continue.
          </Header>
          <Actions>
            <Button size="lg" onClick={h.onConnect}>
              I&apos;ve unlocked it
            </Button>
          </Actions>
        </>
      );

    case "wallet-error":
      return (
        <>
          <Header icon={AlertTriangle} tone="danger" title="Adena returned an error">
            {view.message}
          </Header>
          <Actions>
            <Button size="lg" onClick={h.onConnect}>
              Try again
            </Button>
            <Button variant="secondary" size="lg" onClick={h.onReload}>
              Reload page
            </Button>
          </Actions>
        </>
      );

    case "network-mismatch": {
      const pending = view.switchStatus === "pending";
      return (
        <>
          <Header icon={Network} tone="warning" title={`Switch to ${expected.networkName}`}>
            CampusFlow runs on {expected.networkName} (<span className="font-mono text-sm">{expected.chainId}</span>). Adena is
            currently on {view.current.networkName} (<span className="font-mono text-sm">{view.current.chainId}</span>).
          </Header>
          {view.switchStatus === "rejected" && (
            <Alert tone="danger" title="Network switch declined" className="mt-5" live>
              Approve the switch in Adena to continue.
            </Alert>
          )}
          {view.switchStatus === "unadded" && (
            <Alert tone="info" title={`${expected.networkName} isn't in Adena yet`} className="mt-5" live>
              Add it to Adena, then CampusFlow will switch to it.
            </Alert>
          )}
          {view.switchStatus === "failed" && (
            <Alert tone="danger" title="Adena couldn't switch networks" className="mt-5" live>
              Switch to {expected.networkName} manually in Adena&apos;s network menu.
            </Alert>
          )}
          <Actions>
            {view.switchStatus === "unadded" ? (
              <Button size="lg" onClick={h.onAddNetwork} loading={pending}>
                Add {expected.networkName} to Adena
              </Button>
            ) : (
              <Button size="lg" onClick={h.onSwitchNetwork} loading={pending}>
                {pending ? "Confirm the switch in Adena…" : `Switch to ${expected.networkName}`}
              </Button>
            )}
            <Button variant="ghost" size="lg" onClick={h.onDisconnect} disabled={pending}>
              Disconnect
            </Button>
          </Actions>
        </>
      );
    }

    case "ready":
      return (
        <>
          {view.accountChange && (
            <Alert tone="info" title="You switched accounts in Adena" className="mb-6" live>
              You were signed out of {shortenAddress(view.accountChange.from)}. Sign in to continue as the new account.
            </Alert>
          )}
          <Header icon={FileSignature} title="Verify it's your wallet">
            Sign a one-time message so CampusFlow can confirm you control this account. Signing is free and doesn&apos;t
            send a transaction.
          </Header>
          <AccountCard address={view.account.address} network={view.network} matches />
          <Actions>
            <Button size="lg" onClick={h.onSignIn} leadingIcon={<KeyRound className="size-4" />}>
              Sign in with Adena
            </Button>
            <Button variant="ghost" size="lg" onClick={h.onDisconnect}>
              Disconnect
            </Button>
          </Actions>
          <p className="mt-4 text-sm text-ink-tertiary">Want a different account? Switch it in Adena and this page will update.</p>
        </>
      );

    case "authenticating": {
      const active = authSteps.findIndex((s) => s.key === view.step);
      return (
        <>
          <Header icon={ShieldCheck} title="Establishing your identity">
            Check Adena for a signature request from CampusFlow.
          </Header>
          <AccountCard address={view.account.address} network={{ chainId: expected.chainId, networkName: expected.networkName }} matches />
          <ol className="mt-6 space-y-4" aria-label="Sign-in progress">
            {authSteps.map((s, i) => {
              const done = i < active;
              const current = i === active;
              return (
                <li key={s.key} className="flex gap-3" aria-current={current ? "step" : undefined}>
                  <span
                    className={cn(
                      "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
                      done && "bg-accent text-white",
                      current && "text-navy-700 dark:text-ink",
                      !done && !current && "border border-line-strong",
                    )}
                  >
                    {done ? <Check className="size-3" aria-hidden /> : current ? <Spinner className="size-4" /> : null}
                  </span>
                  <span className="text-sm">
                    <span className={cn("block font-medium", done || current ? "text-ink" : "text-ink-tertiary")}>{s.label}</span>
                    {current && <span className="mt-0.5 block text-ink-secondary">{s.hint}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      );
    }

    case "auth-failed":
      return (
        <>
          <Header icon={XCircle} tone="danger" title="Sign-in didn't complete">
            {view.message}
          </Header>
          {view.account && <AccountCard address={view.account.address} network={{ chainId: expected.chainId, networkName: expected.networkName }} matches />}
          <Actions>
            <Button size="lg" onClick={h.onRetrySignIn} leadingIcon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
            <Button variant="ghost" size="lg" onClick={h.onDisconnect}>
              Disconnect
            </Button>
          </Actions>
          <p className="mt-4 font-mono text-xs text-ink-tertiary">Error code: {view.code}</p>
        </>
      );

    case "signed-in":
      return (
        <>
          <Header icon={ShieldCheck} tone="success" title="You're signed in">
            Signed in as <span className="font-mono text-sm text-ink">{shortenAddress(view.address)}</span> ·{" "}
            {ACCESS_STATE_LABELS[view.accessState]}
          </Header>
          <Actions>
            <Button size="lg" onClick={h.onContinue} trailingIcon={<ArrowRight className="size-4" />}>
              Continue
            </Button>
            <Button variant="ghost" size="lg" onClick={h.onSignOut} leadingIcon={<LogOut className="size-4" />}>
              Sign out
            </Button>
          </Actions>
        </>
      );
  }
}
