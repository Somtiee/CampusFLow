"use client";

import { AlertTriangle, CheckCircle2, Download, Loader2 } from "lucide-react";
import { useAdenaDetection } from "@/hooks/use-adena-detection";
import { ADENA_INSTALL_URL } from "@/lib/wallet/adena-detect";

/**
 * Shows whether a compatible Adena wallet is present.
 *
 * FOUNDATION STATE (Prompt 01): detection only. Connecting and signing in
 * (nonce challenge → Adena signArbitrary → server verification → session)
 * is implemented in Prompt 02, so the sign-in action is shown as unavailable
 * rather than faked.
 */
export function WalletStatusPanel() {
  const detection = useAdenaDetection();

  if (!detection) {
    return (
      <Panel>
        <Loader2 className="size-5 animate-spin text-muted" aria-hidden />
        <p>Looking for the Adena wallet…</p>
      </Panel>
    );
  }

  if (detection.status === "not-installed") {
    return (
      <Panel>
        <Download className="size-5 text-brand" aria-hidden />
        <div>
          <p className="font-medium">Adena wallet not found</p>
          <p className="mt-1 text-sm text-muted">Install the Adena browser extension, then reload this page.</p>
          <a
            href={ADENA_INSTALL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground"
          >
            Get Adena
          </a>
        </div>
      </Panel>
    );
  }

  if (detection.status === "unsupported") {
    return (
      <Panel>
        <AlertTriangle className="size-5 text-warning" aria-hidden />
        <div>
          <p className="font-medium">Please update Adena</p>
          <p className="mt-1 text-sm text-muted">
            Adena {detection.version} can&apos;t sign sign-in messages. Update the extension to the latest
            version to use CampusFlow.
          </p>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <CheckCircle2 className="size-5 text-success" aria-hidden />
      <div>
        <p className="font-medium">Adena {detection.version} detected</p>
        <p className="mt-1 text-sm text-muted">Wallet sign-in is not enabled in this build yet.</p>
        <button
          type="button"
          disabled
          className="mt-3 inline-flex cursor-not-allowed rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground opacity-50"
        >
          Sign in with Adena
        </button>
      </div>
    </Panel>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-5" role="status">
      {children}
    </div>
  );
}
