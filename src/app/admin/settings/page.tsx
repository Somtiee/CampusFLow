import type { Metadata } from "next";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AccountSettings, accountSettingsData } from "@/components/settings/account-settings";
import { portalPrincipal } from "@/lib/auth/portal";
import { gnoNetwork } from "@/lib/config/network";
import { getServerEnv } from "@/lib/config/server-env";

export const metadata: Metadata = { title: "Settings" };

export default async function AdminSettingsPage() {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  const domains = getServerEnv().INSTITUTION_EMAIL_DOMAINS;

  return (
    <>
      <AccountSettings data={accountSettingsData(principal)} />
      <Card className="mt-6">
        <CardHeader title="Installation" description="Read-only. Set through the deployment's environment." />
        <CardBody>
          <dl className="divide-y divide-line text-sm">
            <div className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:justify-between">
              <dt className="text-ink-secondary">Network</dt>
              <dd>
                {gnoNetwork.networkName} <span className="font-mono text-xs text-ink-tertiary">{gnoNetwork.chainId}</span>
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between">
              <dt className="text-ink-secondary">RPC endpoint</dt>
              <dd className="font-mono text-xs break-all">{gnoNetwork.rpcUrl}</dd>
            </div>
            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between">
              <dt className="text-ink-secondary">CampusFlow realm</dt>
              <dd>
                {gnoNetwork.realmPath ? (
                  <span className="font-mono text-xs">{gnoNetwork.realmPath}</span>
                ) : (
                  <Badge tone="warning">Not deployed</Badge>
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-3 last:pb-0 sm:flex-row sm:justify-between">
              <dt className="text-ink-secondary">Accepted email domains</dt>
              <dd>{domains.length ? domains.join(", ") : <span className="text-ink-tertiary">Any (not restricted)</span>}</dd>
            </div>
          </dl>
        </CardBody>
      </Card>
    </>
  );
}
