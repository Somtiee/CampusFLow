"use client";

import { ChevronDown, Copy, LogOut, MonitorX, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { ACCESS_STATE_LABELS } from "@/lib/auth/access";
import { shortenAddress } from "@/lib/wallet/address";
import { NetworkBadge } from "./network-badge";
import { WalletAvatar } from "./wallet-avatar";
import { useWallet } from "./wallet-provider";

/**
 * Account menu in the portal top bar: who is signed in (from the server
 * session), which network Adena is on, and sign-out controls.
 */
export function WalletMenu({ settingsHref }: { settingsHref: string }) {
  const w = useWallet();
  const router = useRouter();
  const { toast } = useToast();
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);

  const summary = w.session.status === "ready" && w.session.summary.authenticated ? w.session.summary : null;
  if (!summary) {
    return <span className="inline-flex h-10 w-36 animate-shimmer rounded-full bg-gray-100" aria-hidden />;
  }

  const address = summary.address;
  const network = w.wallet.network;
  const matches = w.onExpectedNetwork;

  async function signOut(everywhere: boolean) {
    setBusy(true);
    await w.signOut({ everywhere });
    setBusy(false);
    setConfirmAll(false);
    router.replace("/login");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      toast({ tone: "success", title: "Address copied", description: shortenAddress(address, 8), duration: 2500 });
    } catch {
      toast({ tone: "warning", title: "Couldn't copy", description: "Your browser blocked clipboard access." });
    }
  }

  return (
    <>
      <DropdownMenu
        triggerLabel={`Account menu for ${shortenAddress(address)}`}
        triggerClassName="flex h-10 items-center gap-2 rounded-full border border-line bg-surface pr-2.5 pl-1 shadow-xs hover:bg-gray-50"
        trigger={
          <>
            <span className="relative">
              <WalletAvatar address={address} className="size-8" />
              <span
                className={
                  "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface " +
                  (w.wallet.status === "connected" ? (matches ? "bg-success" : "bg-warning") : "bg-gray-400")
                }
                aria-hidden
              />
            </span>
            <span className="hidden font-mono text-sm text-ink sm:inline">{shortenAddress(address, 4)}</span>
            <ChevronDown className="size-4 text-ink-tertiary" aria-hidden />
          </>
        }
        header={
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <WalletAvatar address={address} className="size-9" />
              <div className="min-w-0">
                <p className="truncate font-mono text-sm text-ink" title={address}>
                  {shortenAddress(address, 8)}
                </p>
                <p className="text-xs text-ink-secondary">{ACCESS_STATE_LABELS[summary.accessState]}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {w.wallet.status === "connected" && network ? (
                <NetworkBadge name={network.networkName} chainId={network.chainId} matches={matches} />
              ) : (
                <Badge tone="neutral" dot>
                  Adena not connected
                </Badge>
              )}
            </div>
          </div>
        }
        items={[
          { key: "copy", label: "Copy full address", icon: <Copy />, onSelect: () => void copy() },
          { key: "settings", label: "Account & session", icon: <Settings />, onSelect: () => router.push(settingsHref) },
          { key: "signout", label: "Sign out", icon: <LogOut />, onSelect: () => void signOut(false) },
          { key: "signout-all", label: "Sign out everywhere…", icon: <MonitorX />, tone: "danger", onSelect: () => setConfirmAll(true) },
        ]}
      />
      <Dialog
        open={confirmAll}
        onClose={() => !busy && setConfirmAll(false)}
        title="Sign out on every device?"
        description="Every CampusFlow session for this wallet ends now, including this one. Use this if you signed in on a shared or lost device."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmAll(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void signOut(true)} loading={busy}>
              Sign out everywhere
            </Button>
          </>
        }
      />
    </>
  );
}
