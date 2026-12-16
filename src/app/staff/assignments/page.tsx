import { AlarmClock, ClipboardList, Inbox } from "lucide-react";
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
import type { StaffInboxItem } from "@/lib/identity/store";
import { uiMetaFor } from "@/lib/services/catalogue";
import { statusMeta } from "@/lib/services/status";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Assignments" };

export default async function StaffAssignmentsPage() {
  const principal = await portalPrincipal("staff");
  if (!principal) return null;
  const store = getIdentityStore();
  const oversight = principal.accessState === "INSTITUTION_ADMIN";
  const admin = principal.accessState === "DEPARTMENT_ADMIN";
  const now = new Date();

  const [mine, unassigned, overview] = await Promise.all([
    oversight ? null : store.staffListRequests(principal.address, { assignment: "ME", open: true, sort: "submitted_asc", pageSize: 100 }).catch(() => "error" as const),
    admin || oversight
      ? store.staffListRequests(principal.address, { assignment: "UNASSIGNED", open: true, sort: "submitted_asc", pageSize: 100 }).catch(() => "error" as const)
      : null,
    admin || oversight ? store.staffOverview(principal.address).catch(() => "error" as const) : null,
  ]);

  const table = (rows: StaffInboxItem[], caption: string, emptyTitle: string) => (
    <DataTable<StaffInboxItem>
      caption={caption}
      rows={rows}
      rowKey={(r) => r.id}
      empty={<EmptyState icon={Inbox} compact title={emptyTitle} />}
      columns={[
        { key: "ref", header: "Reference", primary: true, cell: (r) => <Link href={`/staff/requests/${r.id}`} className="font-mono text-sm font-medium text-ink hover:underline">{r.id}</Link> },
        { key: "service", header: "Service", cell: (r) => uiMetaFor(r.service_code)?.title ?? r.service_name },
        {
          key: "status", header: "Status",
          cell: (r) => (
            <span className="flex flex-wrap gap-1.5">
              <Badge tone={statusMeta(r.status).tone} dot>{statusMeta(r.status).label}</Badge>
              {r.overdue && <Badge tone="danger"><AlarmClock className="mr-1 inline size-3" />Overdue</Badge>}
            </span>
          ),
        },
        { key: "age", header: "Submitted", align: "right", cell: (r) => formatRelative(r.created_at, now) },
      ]}
    />
  );

  return (
    <>
      <PageHeader
        eyebrow={oversight ? "Institution oversight · read-only" : "Staff"}
        title="Assignments"
        description="Assignments are recorded on the realm by department administrators (AssignRequest). An assigned request can only be decided by its officer or a department administrator."
      />
      <div className="space-y-6">
        {mine !== null && (
          <Card>
            <CardHeader title="Assigned to me" description="Open requests, oldest first." />
            {mine === "error"
              ? <div className="p-5"><Alert tone="danger" title="Couldn't load your assignments">Reload to try again.</Alert></div>
              : table(mine.items, "Requests assigned to you", "Nothing assigned to you")}
          </Card>
        )}
        {unassigned !== null && (
          <Card>
            <CardHeader title="Waiting for an officer" description={admin ? "Open a request to assign it." : "Unassigned open requests across departments."} />
            {unassigned === "error"
              ? <div className="p-5"><Alert tone="danger" title="Couldn't load unassigned requests">Reload to try again.</Alert></div>
              : table(unassigned.items, "Unassigned open requests", "Every open request has an officer")}
          </Card>
        )}
        {overview !== null && overview !== "error" && (
          <Card>
            <CardHeader title="Officer workload" description="Open requests per service officer." />
            {overview.workload.flatMap((d) => d.officers).length === 0 ? (
              <EmptyState icon={ClipboardList} compact title="No officers with open work" />
            ) : (
              <ul className="divide-y divide-line">
                {overview.workload.flatMap((d) => d.officers.map((o) => ({ ...o, dept: d.name }))).map((o) => (
                  <li key={`${o.dept}-${o.address}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                    <span className="min-w-0">
                      <span className="text-ink">{o.name ?? shortenAddress(o.address, 6)}</span>
                      <span className="ml-2 text-xs text-ink-tertiary">{o.dept}</span>
                    </span>
                    <span className="tabular-nums text-ink-secondary">{o.open} open</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
