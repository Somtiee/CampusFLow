import { ArrowLeft, History } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { actionLabel } from "@/lib/services/staff-actions";
import { getRealmReader } from "@/lib/gno/server";
import { getIdentityStore } from "@/lib/identity/server";
import { isGnoAddress } from "@/lib/wallet/address";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Staff access history" };
export const instant = false;

const ROLE_LABEL: Record<string, string> = {
  NONE: "No role", SERVICE_OFFICER: "Service officer", DEPARTMENT_ADMIN: "Department admin", INSTITUTION_ADMIN: "Institution admin",
};

/** Staff governance: one account's realm identity history and off-chain application history. */
export default async function AdminStaffAccountPage({ params }: { params: Promise<{ address: string }> }) {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  const { address } = await params;
  if (!isGnoAddress(address)) notFound();

  const store = getIdentityStore();
  const realm = getRealmReader();
  const [account, applications, chainAccount] = await Promise.all([
    store.adminAccounts(500).then((rows) => rows.find((a) => a.address === address) ?? null, () => null),
    store.applicationHistory(address).catch(() => []),
    realm ? realm.getAccount(address).catch(() => null) : Promise.resolve(null),
  ]);
  let chainHistory: { seq: number; height: number; action: string; from: string; to: string; actor: string; commitment: string; target: string }[] = [];
  if (realm) {
    try { chainHistory = await realm.getAccountHistory(address, 0, 50); } catch { chainHistory = []; }
  }
  if (!account && !chainAccount && applications.length === 0) notFound();

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title={account?.name ?? shortenAddress(address, 8)}
        description={<span className="font-mono text-sm">{address}</span>}
        actions={
          <ButtonLink href="/admin/staff" variant="ghost" leadingIcon={<ArrowLeft className="size-4" />}>All accounts</ButtonLink>
        }
      />

      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Current realm identity"
            description={chainAccount ? "Read from the CampusFlow realm now." : "The realm couldn't be read; showing the last mirror."}
            action={chainAccount ? <Badge tone="success">Realm: {chainAccount.accessState}</Badge> : <Badge tone="warning">Mirror only</Badge>}
          />
          <CardBody>
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div><dt className="text-xs uppercase tracking-wide text-ink-tertiary">Role</dt><dd className="text-ink">{ROLE_LABEL[chainAccount?.role ?? account?.role ?? "NONE"]}</dd></div>
              <div><dt className="text-xs uppercase tracking-wide text-ink-tertiary">Department</dt><dd className="font-mono text-ink">{chainAccount?.department || account?.department_code || "—"}</dd></div>
              <div><dt className="text-xs uppercase tracking-wide text-ink-tertiary">Standing</dt><dd className="text-ink">{chainAccount?.standing ?? account?.standing ?? "—"}</dd></div>
              <div><dt className="text-xs uppercase tracking-wide text-ink-tertiary">Account lock</dt><dd className="text-ink">{account?.account_status ?? "—"}</dd></div>
            </dl>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Realm audit history" description="Identity entries recorded by the realm for this account (role grants, revocations, suspension, registration)." />
          {chainHistory.length === 0 ? (
            <EmptyState icon={History} compact title="No realm history" description={realm ? "The realm holds no audit entries for this account yet." : "The realm isn't configured on this server."} />
          ) : (
            <ol className="divide-y divide-line">
              {chainHistory.map((e) => (
                <li key={e.seq} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{actionLabel(e.action)}</span>
                    {e.target && <span className="ml-2 text-xs text-ink-tertiary">target <span className="font-mono">{shortenAddress(e.target, 4)}</span></span>}
                    <p className="text-xs text-ink-tertiary">
                      #{e.seq} · block {e.height} · actor <span className="font-mono">{shortenAddress(e.actor, 4)}</span>
                      {e.from && e.to ? ` · ${e.from} → ${e.to}` : ""}
                    </p>
                  </span>
                  {e.commitment && <span className="font-mono text-[11px] text-ink-tertiary" title={e.commitment}>{e.commitment.slice(0, 12)}…</span>}
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader title="Application history" description="Every verification or staff-access application this wallet has submitted." />
          {applications.length === 0 ? (
            <EmptyState icon={History} compact title="No applications" description="This account hasn't submitted an application." />
          ) : (
            <ol className="divide-y divide-line">
              {applications.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                  <span>
                    <Badge tone={a.status === "APPROVED" ? "success" : a.status === "REJECTED" ? "danger" : a.status === "WITHDRAWN" ? "neutral" : "pending"}>{a.status}</Badge>
                    <span className="ml-2 text-xs text-ink-tertiary">
                      {a.kind === "STUDENT" ? "Student" : "Staff"} · {new Date(a.created_at).toLocaleDateString()}
                      {a.reviewer_address ? <> · reviewer <span className="font-mono">{shortenAddress(a.reviewer_address, 4)}</span></> : null}
                      {a.granted_role ? <> · {a.granted_role}{a.granted_department_code ? ` (${a.granted_department_code})` : ""}</> : null}
                    </span>
                    {a.reviewer_note && <p className="mt-1 text-xs text-ink-secondary">{a.reviewer_note}</p>}
                  </span>
                  {a.chain_registered && <Badge tone="success">On chain</Badge>}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

