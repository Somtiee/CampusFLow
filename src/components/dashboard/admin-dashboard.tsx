import {
  Activity,
  ArrowRight,
  Building2,
  FileStack,
  Gauge,
  GraduationCap,
  Hourglass,
  ShieldOff,
  UserCheck,
  UsersRound,
} from "lucide-react";
import { FeaturePending } from "@/components/dashboard/feature-pending";
import { StatCard } from "@/components/dashboard/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRelative } from "@/lib/format/date";
import { shortenAddress } from "@/lib/wallet/address";

export interface AdminDashboardData {
  now: string;
  overview:
    | {
        status: "ok";
        accounts: number;
        verifiedStudents: number;
        staff: number;
        pendingStudent: number;
        pendingStaff: number;
        suspended: number;
        departments: number;
      }
    | { status: "error" };
  pending: { status: "ok"; items: { id: string; address: string; kind: "STUDENT" | "STAFF"; createdAt: string }[] } | { status: "error" };
  departments:
    | { status: "ok"; items: { id: string; code: string; name: string; active: boolean; staff: number }[] }
    | { status: "error" };
}

function LoadError({ what }: { what: string }) {
  return (
    <div className="p-5">
      <Alert tone="danger" title={`Couldn't load ${what}`}>
        The identity service didn&apos;t respond. Reload the page to try again.
      </Alert>
    </div>
  );
}

export function AdminDashboard({ data }: { data: AdminDashboardData }) {
  const o = data.overview.status === "ok" ? data.overview : null;
  const now = new Date(data.now);
  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Institution overview"
        description="Identity, roles and departments across CampusFlow."
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink href="/admin/verifications" variant="secondary">
              Student reviews
            </ButtonLink>
            <ButtonLink href="/admin/staff" variant="secondary" trailingIcon={<ArrowRight className="size-4" />}>
              Manage staff & roles
            </ButtonLink>
          </div>
        }
      />

      {data.overview.status === "error" && (
        <Alert tone="danger" title="Couldn't load institution figures" className="mb-6">
          The identity service didn&apos;t respond. Figures below are unavailable until it does.
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Total requests" value={null} icon={FileStack} hint="Across all services" />
        <StatCard label="Verified students" value={o?.verifiedStudents ?? null} icon={GraduationCap} tone="success" />
        <StatCard label="Staff" value={o?.staff ?? null} icon={UsersRound} tone="accent" hint="Officers and administrators" />
        <StatCard
          label="Pending approvals"
          value={o ? o.pendingStudent + o.pendingStaff : null}
          icon={Hourglass}
          tone="pending"
          hint={o ? `${o.pendingStudent} student · ${o.pendingStaff} staff` : undefined}
        />
        <StatCard label="Departments" value={o?.departments ?? null} icon={Building2} />
        <StatCard label="Suspended wallets" value={o?.suspended ?? null} icon={ShieldOff} tone="danger" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="Pending approvals" description="Verification requests waiting for a decision, oldest first." />
          {data.pending.status === "error" ? (
            <LoadError what="pending approvals" />
          ) : (
            <DataTable
              caption="Verification requests awaiting a decision"
              rows={data.pending.items}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={UserCheck} compact title="All caught up" description="No verification requests are waiting." />}
              columns={[
                {
                  key: "wallet", header: "Wallet", primary: true,
                  cell: (r) => (
                    <ButtonLink href={`/admin/applications/${r.id}`} variant="link" className="font-mono text-sm">
                      {shortenAddress(r.address, 6)}
                    </ButtonLink>
                  ),
                },
                {
                  key: "kind",
                  header: "Pathway",
                  cell: (r) => <Badge tone={r.kind === "STAFF" ? "brand" : "accent"}>{r.kind === "STAFF" ? "Staff" : "Student"}</Badge>,
                },
                { key: "submitted", header: "Submitted", align: "right", cell: (r) => formatRelative(r.createdAt, now) },
              ]}
            />
          )}
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title="Departments"
            action={
              <ButtonLink href="/admin/departments" variant="ghost" size="sm">
                View all
              </ButtonLink>
            }
          />
          {data.departments.status === "error" ? (
            <LoadError what="departments" />
          ) : (
            <DataTable
              caption="Departments and assigned staff"
              rows={data.departments.items.slice(0, 6)}
              rowKey={(d) => d.id}
              empty={<EmptyState icon={Building2} compact title="No departments yet" description="Departments are created by an institution administrator." />}
              columns={[
                {
                  key: "name",
                  header: "Department",
                  primary: true,
                  cell: (d) => (
                    <span>
                      <span className="font-medium text-ink">{d.name}</span> <span className="font-mono text-xs text-ink-tertiary">{d.code}</span>
                    </span>
                  ),
                },
                { key: "staff", header: "Staff", align: "right", cell: (d) => <span className="tabular">{d.staff}</span> },
                {
                  key: "status",
                  header: "Status",
                  align: "right",
                  cell: (d) => (d.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral">Inactive</Badge>),
                },
              ]}
            />
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Service performance" />
          <FeaturePending icon={Gauge} compact title="Turnaround by service" description="Median time from submission to decision, per service." />
        </Card>
        <Card>
          <CardHeader title="SLA compliance" />
          <FeaturePending icon={Hourglass} compact title="Targets met" description="Share of requests decided within each service's target time." />
        </Card>
        <Card>
          <CardHeader title="Recent activity" />
          <FeaturePending icon={Activity} compact title="Audit trail" description="Role grants, decisions and configuration changes, with who made them." />
        </Card>
      </div>
    </>
  );
}
