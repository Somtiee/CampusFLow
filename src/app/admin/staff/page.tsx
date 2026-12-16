import { UsersRound } from "lucide-react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { can, type Role } from "@/lib/auth/access";
import { portalPrincipal } from "@/lib/auth/portal";
import { formatDate } from "@/lib/format/date";
import { getIdentityStore } from "@/lib/identity/server";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Staff & roles" };

const roleBadge: Record<Role, { label: string; tone: "brand" | "accent" | "info" | "neutral" }> = {
  INSTITUTION_ADMIN: { label: "Institution admin", tone: "brand" },
  DEPARTMENT_ADMIN: { label: "Department admin", tone: "info" },
  SERVICE_OFFICER: { label: "Service officer", tone: "accent" },
  STUDENT: { label: "Student", tone: "neutral" },
};

const sourceLabel: Record<string, string> = {
  CHAIN: "On-chain",
};

export default async function AdminStaffPage() {
  const principal = await portalPrincipal("admin");
  if (!principal || !can(principal.accessState, "staff:grant")) return null;

  const staff = await getIdentityStore()
    .listStaff(500)
    .then((rows) => ({ ok: true as const, rows }), () => ({ ok: false as const }));

  return (
    <>
      <PageHeader title="Staff & roles" description="Wallets holding staff roles. Roles are granted by administrators and never self-assigned." />
      <Alert tone="info" title="Roles live on the CampusFlow realm" className="mb-6">
        Staff roles are granted and revoked on-chain, signed in your wallet. This list shows the most recent on-chain read for
        each wallet that has signed in to CampusFlow. It is a mirror, not a separate registry.
      </Alert>
      {!staff.ok ? (
        <Alert tone="danger" title="Couldn't load staff">
          The identity service didn&apos;t respond. Reload the page to try again.
        </Alert>
      ) : (
        <Card>
          <DataTable
            caption="Wallets holding staff roles"
            rows={staff.rows}
            rowKey={(s) => `${s.address}:${s.role}:${s.department_code ?? ""}`}
            empty={<EmptyState icon={UsersRound} title="No staff yet" description="Staff roles appear here once granted." />}
            columns={[
              {
                key: "wallet",
                header: "Wallet",
                primary: true,
                cell: (s) => (
                  <span className="font-mono text-sm" title={s.address}>
                    {shortenAddress(s.address, 6)}
                    {s.address === principal.address && <span className="ml-2 font-sans text-xs text-ink-tertiary">(you)</span>}
                  </span>
                ),
              },
              { key: "role", header: "Role", cell: (s) => <Badge tone={roleBadge[s.role].tone}>{roleBadge[s.role].label}</Badge> },
              { key: "dept", header: "Department", cell: (s) => (s.department_code ? <span className="font-mono text-xs">{s.department_code}</span> : "Institution-wide") },
              { key: "source", header: "Source", hideOnMobile: true, cell: (s) => sourceLabel[s.source] ?? s.source },
              { key: "granted", header: "Granted", align: "right", cell: (s) => formatDate(s.granted_at) },
            ]}
          />
        </Card>
      )}
    </>
  );
}
