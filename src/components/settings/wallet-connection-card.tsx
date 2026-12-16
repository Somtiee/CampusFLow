"use client";

import { LogOut, MonitorX, PlugZap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { NetworkBadge } from "@/components/wallet/network-badge";
import { useWallet } from "@/components/wallet/wallet-provider";
import { shortenAddress } from "@/lib/wallet/address";

/** Live Adena connection status and sign-out controls (settings pages). */
export function WalletConnectionCard() {
  const w = useWallet();
  const router = useRouter();
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState<null | "one" | "all">(null);
  const { wallet, expected } = w;

  async function signOut(everywhere: boolean) {
    setBusy(everywhere ? "all" : "one");
    await w.signOut({ everywhere });
    router.replace("/login");
  }

  const status =
    wallet.status === "connected" ? (
      <Badge tone="success" dot>
        Connected
      </Badge>
    ) : wallet.status === "locked" ? (
      <Badge tone="warning" dot>
        Locked
      </Badge>
    ) : wallet.status === "not-installed" ? (
      <Badge tone="neutral">Not installed</Badge>
    ) : (
      <Badge tone="neutral" dot>
        Not connected
      </Badge>
    );

  return (
    <Card>
      <CardHeader title="Adena wallet" description="What your wallet reports right now, in this browser." action={status} />
      <CardBody>
        <dl className="divide-y divide-line text-sm">
          <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0">
            <dt className="text-ink-secondary">Active account</dt>
            <dd className="font-mono text-ink">{wallet.account ? shortenAddress(wallet.account.address, 6) : "—"}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-ink-secondary">Network</dt>
            <dd>
              {wallet.network ? (
                <NetworkBadge name={wallet.network.networkName} chainId={wallet.network.chainId} matches={w.onExpectedNetwork} />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5 last:pb-0">
            <dt className="text-ink-secondary">Required network</dt>
            <dd className="text-right text-ink">
              {expected.networkName} <span className="font-mono text-xs text-ink-tertiary">{expected.chainId}</span>
            </dd>
          </div>
        </dl>
      </CardBody>
      <CardFooter className="flex-col items-stretch sm:flex-row sm:items-center sm:justify-end">
        {wallet.status !== "connected" && wallet.status !== "not-installed" && (
          <Button variant="secondary" leadingIcon={<PlugZap className="size-4" />} onClick={() => void w.connect()}>
            Connect Adena
          </Button>
        )}
        <Button variant="secondary" leadingIcon={<LogOut className="size-4" />} loading={busy === "one"} onClick={() => void signOut(false)}>
          Sign out
        </Button>
        <Button variant="danger" leadingIcon={<MonitorX className="size-4" />} onClick={() => setConfirmAll(true)}>
          Sign out everywhere
        </Button>
      </CardFooter>
      <Dialog
        open={confirmAll}
        onClose={() => busy === null && setConfirmAll(false)}
        title="Sign out on every device?"
        description="Every CampusFlow session for this wallet ends now, including this one."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmAll(false)} disabled={busy !== null}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void signOut(true)} loading={busy === "all"}>
              Sign out everywhere
            </Button>
          </>
        }
      />
    </Card>
  );
}
