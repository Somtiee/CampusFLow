import { ClipboardList, UserCog } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { formatRelative } from "@/lib/format/date";
import { getIdentityStore } from "@/lib/identity/server";
import type { ApplicationListItem } from "@/lib/identity/store";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Staff access requests" };
export const instant = false;

const STATUS_TONE: Record<string, "pending" | "info" | "success" | "danger" | "neutral"> = {
  PENDING: "pending", INFO_REQUESTED: "info", APPROVED: "success", REJECTED: "danger", WITHDRAWN: "neutral",
};

/** Reviewer console: staff access applications (open or decided). */
export default async function AdminApplicationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  const { status } = await searchParams;
  const open = status !== "decided";
  const result = await getIdentityStore()
    .listApplications({ kind: "STAFF", open, departmentCode: null, limit: 200 })
    .then((rows) => ({ ok: true as const, rows }), () => ({ ok: false as const }));
  const now = new Date();

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Staff access requests"
        description="Staff registration applications. Approval grants a role on the realm with your wallet (GrantServiceOfficer, GrantDepartmentAdmin or GrantInstitutionAdmin)."
        actions={
          <div className="flex gap-2">
            <Link href="/admin/applications" className={open ? "rounded-md bg-brand px-3 py-1.5 text-sm text-ink-inverse" : "rounded-md border border-line px-3 py-1.5 text-sm text-ink"}>Open</Link>
            <Link href="/admin/applications?status=decided" className={!open ? "rounded-md bg-brand px-3 py-1.5 text-sm text-ink-inverse" : "rounded-md border border-line px-3 py-1.5 text-sm text-ink"}>Decided</Link>
          </div>
        }
      />
      <Card>
        <CardHeader
          title={open ? "Pending staff applications" : "Decided staff applications"}
          description="Roles are never self-assigned; a department admin may only grant service officers in their own department."
          action={<Badge tone="accent"><UserCog className="mr-1 inline size-3" />{result.ok ? result.rows.length : 0}</Badge>}
        />
        {!result.ok ? (
          <div className="p-5"><Alert tone="danger" title="Couldn't load applications">Reload to try again.</Alert></div>
        ) : (
          <DataTable<ApplicationListItem>
            caption="Staff access applications"
            rows={result.rows}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={ClipboardList} title={open ? "No staff applications waiting" : "No decided staff applications"} description={open ? "New staff access requests will appear here." : "Decisions will be listed here once made."} />}
            columns={[
              {
                key: "applicant", header: "Applicant", primary: true,
                cell: (r) => (
                  <Link href={`/admin/applications/${r.id}`} className="hover:underline">
                    <span className="block font-medium text-ink">{String(r.details.fullName ?? "Applicant")}</span>
                    <span className="block font-mono text-xs text-ink-tertiary">{shortenAddress(r.address, 6)}</span>
                  </Link>
                ),
              },
              { key: "dept", header: "Requested department", cell: (r) => <span className="font-mono text-xs">{r.requested_department_code ?? "—"}</span> },
              {
                key: "status", header: "Status",
                cell: (r) => (
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone={STATUS_TONE[r.status] ?? "neutral"} dot>{r.status.replaceAll("_", " ").toLowerCase()}</Badge>
                    {r.granted_role && <Badge tone="success">{r.granted_role.replaceAll("_", " ").toLowerCase()}</Badge>}
                    {r.chain_registered && <Badge tone="success">On chain</Badge>}
                  </span>
                ),
              },
              { key: "submitted", header: "Submitted", align: "right", cell: (r) => formatRelative(r.created_at, now) },
            ]}
          />
        )}
      </Card>
    </>
  );
}
