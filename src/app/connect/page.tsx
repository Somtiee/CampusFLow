import type { Metadata } from "next";
import { SiteHeader } from "@/components/layout/site-header";
import { WalletStatusPanel } from "@/features/identity/components/wallet-status-panel";
import { gnoNetwork } from "@/lib/config/network";

export const metadata: Metadata = { title: "Connect wallet" };

export default function ConnectPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-xl flex-1 px-6 py-16">
        <h1 className="text-3xl font-semibold tracking-tight">Connect your wallet</h1>
        <p className="mt-3 text-muted">
          CampusFlow uses your Gno wallet as your account. You&apos;ll sign a short message to prove
          the wallet is yours. Signing is free: it is not a transaction and moves no funds.
        </p>

        <div className="mt-8">
          <WalletStatusPanel />
        </div>

        <dl className="mt-8 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-2xl border border-border bg-surface p-5 text-sm">
          <dt className="text-muted">Network</dt>
          <dd>{gnoNetwork.networkName}</dd>
          <dt className="text-muted">Chain ID</dt>
          <dd className="font-mono">{gnoNetwork.chainId}</dd>
          <dt className="text-muted">RPC</dt>
          <dd className="truncate font-mono">{gnoNetwork.rpcUrl}</dd>
        </dl>
      </main>
    </>
  );
}
