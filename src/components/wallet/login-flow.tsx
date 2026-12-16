"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { deriveLoginView, loginStep, postSignInPath } from "@/lib/wallet/login-view";
import { useWallet } from "./wallet-provider";
import { WalletFlowPanel, type WalletFlowHandlers } from "./wallet-flow-panel";

/** /login: onboarding steps 1–3 (welcome, connect, establish identity). */
export function LoginFlow() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const w = useWallet();
  const summary = w.session.status === "ready" ? w.session.summary : null;

  const view = deriveLoginView({ wallet: w.wallet, onExpectedNetwork: w.onExpectedNetwork, auth: w.auth, session: summary });

  // Arriving already signed in (same wallet): go straight to the portal.
  const redirected = useRef(false);
  useEffect(() => {
    if (view.kind === "signed-in" && summary?.authenticated && !redirected.current) {
      redirected.current = true;
      router.replace(postSignInPath(summary, next));
    }
  }, [view.kind, summary, next, router]);

  const handlers: WalletFlowHandlers = {
    onConnect: () => void w.connect(),
    onDisconnect: () => void w.disconnect(),
    onSwitchNetwork: () => void w.switchToExpectedNetwork(),
    onAddNetwork: () => void w.addExpectedNetwork(),
    onSignIn: () => void w.signIn(),
    onRetrySignIn: () => {
      w.resetAuth();
      void w.signIn();
    },
    onContinue: () => {
      if (summary?.authenticated) router.replace(postSignInPath(summary, next));
    },
    onSignOut: () => void w.signOut(),
    onReload: () => window.location.reload(),
  };

  const notice =
    w.session.status === "error" ? (
      <Alert
        tone="danger"
        title="CampusFlow's server isn't responding"
        className="mb-6"
        live
        action={
          <Button size="sm" variant="secondary" onClick={() => void w.refreshSession()}>
            Retry
          </Button>
        }
      >
        Your wallet is fine. Sign-in needs the server, so try again in a moment.
      </Alert>
    ) : w.lastSignOut === "user" && view.kind !== "signed-in" ? (
      <Alert tone="success" title="You've signed out" className="mb-6">
        Your CampusFlow session has ended on this device.
      </Alert>
    ) : null;

  return (
    <AuthShell step={loginStep(view)}>
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
        <WalletFlowPanel view={view} expected={w.expected} handlers={handlers} notice={notice} />
      </div>
      <p className="mt-6 text-center text-xs text-ink-tertiary">
        By signing in you prove control of a wallet. It grants no access until your institution verifies you.
      </p>
    </AuthShell>
  );
}
