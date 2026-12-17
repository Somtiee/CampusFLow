import {
  AlarmClock,
  ArrowRight,
  ClipboardList,
  Hourglass,
  Inbox,
  Link2,
  ListOrdered,
  MessageSquareWarning,
  NotebookPen,
  RotateCcw,
  ShieldCheck,
  UserCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { ActivityFeed, type ActivityItem } from "@/components/dashboard/activity-feed";
import { FeaturePending } from "@/components/dashboard/feature-pending";
import { StatCard, StatGrid } from "@/components/dashboard/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRelative } from "@/lib/format/date";
import { actionLabel } from "@/lib/services/staff-actions";
import { shortenAddress } from "@/lib/wallet/address";

export interface StaffOperations {
  status: "ok";
  counts: {
    submitted: number;
    underReview: number;
    needsInformation: number;
    approved: number;
    ready: number;
    assignedToMe: number;
    overdue: number;
    resubmitted: number;
    myPendingTransactions: number;
    completed7d: number;
  };
  workload: { code: string; name: string; open: number; unassigned: number; officers: { address: string; name: string | null; open: number }[] }[];
  recent: {
    requestId: string; action: string; from: string | null; to: string | null; actor: string | null;
    chainSeq: number | null; onChain: boolean; at: string;
  }[];
}

export interface StaffDashboardData {
  firstName: string | null;
  role: "SERVICE_OFFICER" | "DEPARTMENT_ADMIN" | "INSTITUTION_ADMIN";
  isDepartmentAdmin: boolean;
  departments: { id: string; code: string; name: string }[];
  activity: ActivityItem[];
  /** Student verifications awaiting review (institution administrators only: VerifyStudent on the realm). */
  pendingVerifications:
    | { status: "ok"; items: { id: string; address: string; createdAt: string }[] }
    | { status: "error" }
    | null;
  operations: StaffOperations | { status: "error" };
  now: string;
}

const ROLE_EYEBROW: Record<StaffDashboardData["role"], string> = {
  SERVICE_OFFICER: "Service officer",
  DEPARTMENT_ADMIN: "Department administrator",
  INSTITUTION_ADMIN: "Institution oversight · read-only",
};

export function StaffDashboard({ data }: { data: StaffDashboardData }) {
  const deptNames = data.departments.map((d) => d.name).join(", ");
  const ops = data.operations.status === "ok" ? data.operations : null;
  const c = ops?.counts ?? null;
  const oversight = data.role === "INSTITUTION_ADMIN";
  const now = new Date(data.now);
  return (
    <>
      <PageHeader
        eyebrow={ROLE_EYEBROW[data.role]}
        title={data.firstName ? `Good to see you, ${data.firstName}` : "Service operations"}
        description={
          oversight
            ? "Every department's requests. Decisions and assignments are made by department staff on the realm."
            : data.departments.length > 0 ? (
              <>Working in <span className="font-medium text-ink">{deptNames}</span></>
            ) : (
              "You haven't been assigned to a department yet. An administrator can add you to one."
            )
        }
        actions={<ButtonLink href="/staff/requests" trailingIcon={<ArrowRight className="size-4" />}>Open inbox</ButtonLink>}
      />

      {data.operations.status === "error" && (
        <Alert tone="danger" title="Couldn't load live request figures" className="mb-6">
          The request service didn&apos;t respond. Figures are hidden rather than shown out of date. Reload to try again.
        </Alert>
      )}

      <StatGrid>
        <StatCard label="Pending" value={c?.submitted ?? null} icon={Inbox} hint="Submitted, not yet in review" />
        <StatCard label="Under review" value={c?.underReview ?? null} icon={Hourglass} tone="pending" hint={c ? `${c.resubmitted} resubmitted by students` : undefined} />
        <StatCard
          label={oversight ? "Waiting on students" : "Assigned to me"}
          value={c ? (oversight ? c.needsInformation : c.assignedToMe) : null}
          icon={ClipboardList}
          tone="accent"
          hint={oversight ? "Information requested" : "Open requests you're handling"}
        />
        <StatCard label="Overdue" value={c?.overdue ?? null} icon={AlarmClock} tone="danger" hint="Past the service's processing time" />
      </StatGrid>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {c && <NeedsAttention c={c} oversight={oversight} />}
          {data.role === "INSTITUTION_ADMIN" && data.pendingVerifications && <VerificationQueue pv={data.pendingVerifications} now={now} />}

          <Card>
            <CardHeader
              title="Recent administrative activity"
              description="On-chain entries come from the realm's audit log; notes and document reviews are private records."
            />
            {ops && ops.recent.length > 0 ? (
              <ul className="divide-y divide-line">
                {ops.recent.map((a, i) => (
                  <li key={`${a.requestId}-${a.chainSeq ?? i}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <div className="min-w-0">
                      <Link href={`/staff/requests/${a.requestId}`} className="font-mono text-xs text-ink-secondary hover:text-ink hover:underline">
                        {a.requestId}
                      </Link>
                      <p className="font-medium text-ink">
                        {actionLabel(a.action)}
                        {a.actor && <span className="ml-2 font-mono text-xs font-normal text-ink-tertiary">{shortenAddress(a.actor, 5)}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {a.onChain
                        ? <Badge tone="success"><Link2 className="mr-1 inline size-3" />On-chain #{a.chainSeq}</Badge>
                        : <Badge tone="neutral"><NotebookPen className="mr-1 inline size-3" />Off-chain</Badge>}
                      <span className="text-xs text-ink-tertiary">{formatRelative(a.at, now)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={ShieldCheck} compact title="No request activity yet" description="Submissions and staff decisions will appear here as they're recorded." />
            )}
          </Card>

          <Card>
            <CardHeader title="Your sign-in activity" />
            <ActivityFeed items={data.activity} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={oversight ? "Department workload" : data.isDepartmentAdmin ? "Team workload" : "Department workload"} />
            {ops && ops.workload.length > 0 ? (
              <ul className="divide-y divide-line">
                {ops.workload.map((d) => (
                  <li key={d.code} className="space-y-2 px-5 py-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium text-ink">{d.name}</span>
                      <span className="text-ink-secondary">{d.open} open · {d.unassigned} unassigned</span>
                    </div>
                    {d.officers.length > 0 && (
                      <ul className="space-y-1">
                        {d.officers.map((o) => (
                          <li key={o.address} className="flex items-center justify-between text-xs">
                            <span className="truncate text-ink-secondary">{o.name ?? shortenAddress(o.address, 5)}</span>
                            <span className="tabular-nums text-ink-tertiary">{o.open}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={UsersRound} compact title="No workload to show" description={ops ? "No departments in your scope have open requests." : "Unavailable right now."} />
            )}
          </Card>
          {c && (
            <Card>
              <CardHeader title="Pipeline" />
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-xl bg-line text-sm">
                {[
                  ["Waiting on students", c.needsInformation],
                  ["Approved", c.approved],
                  ["Ready to collect", c.ready],
                  ["Completed · 7 days", c.completed7d],
                ].map(([label, value]) => (
                  <div key={label as string} className="bg-surface px-4 py-3">
                    <dt className="text-xs text-ink-tertiary">{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}
          <Card>
            <CardHeader title="Today's queue" />
            <FeaturePending icon={ListOrdered} compact title="Service queues" description="Calling tickets and desk queues arrive in the next release." />
          </Card>
        </div>
      </div>
    </>
  );
}

function NeedsAttention({ c, oversight }: { c: StaffOperations["counts"]; oversight: boolean }) {
  const items = [
    c.overdue > 0 && { icon: AlarmClock, text: `${c.overdue} overdue request${c.overdue === 1 ? "" : "s"}`, href: "/staff/requests?open=1&sort=submitted_asc", tone: "danger" as const },
    c.resubmitted > 0 && { icon: RotateCcw, text: `${c.resubmitted} resubmitted by students, back in review`, href: "/staff/requests?status=UNDER_REVIEW", tone: "warning" as const },
    c.submitted > 0 && { icon: Inbox, text: `${c.submitted} new submission${c.submitted === 1 ? "" : "s"} to start`, href: "/staff/requests?status=SUBMITTED&sort=submitted_asc", tone: "info" as const },
    !oversight && c.myPendingTransactions > 0 && {
      icon: MessageSquareWarning, text: `${c.myPendingTransactions} of your transactions not yet confirmed on chain`, href: "/staff/assignments", tone: "pending" as const,
    },
  ].filter(Boolean) as { icon: typeof Inbox; text: string; href: string; tone: "danger" | "warning" | "info" | "pending" }[];
  return (
    <Card>
      <CardHeader title="Needs attention" />
      {items.length === 0 ? (
        <EmptyState icon={ShieldCheck} compact title="Nothing urgent" description="No overdue, resubmitted or unstarted requests in your scope." />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((it) => (
            <li key={it.text}>
              <Link href={it.href} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-surface-muted">
                <span className="flex items-center gap-2 text-ink">
                  <it.icon className="size-4 text-ink-tertiary" aria-hidden />
                  {it.text}
                </span>
                <ArrowRight className="size-4 text-ink-tertiary" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function VerificationQueue({ pv, now }: { pv: NonNullable<StaffDashboardData["pendingVerifications"]>; now: Date }) {
  return (
    <Card>
      <CardHeader
        title="Student verifications awaiting review"
        description="Wallets asking to be recognised as students."
        action={pv.status === "ok" ? <Badge tone="pending">{pv.items.length}</Badge> : undefined}
      />
      {pv.status === "error" ? (
        <div className="p-5">
          <Alert tone="danger" title="Couldn't load verification requests">
            The identity service didn&apos;t respond. Reload the page to try again.
          </Alert>
        </div>
      ) : (
        <DataTable
          caption="Student verification requests awaiting review"
          rows={pv.items}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={UserCheck} compact title="Nothing to review" description="New student verification requests will appear here." />}
          columns={[
            { key: "wallet", header: "Wallet", primary: true, cell: (r) => <span className="font-mono text-sm">{shortenAddress(r.address, 6)}</span> },
            { key: "submitted", header: "Submitted", cell: (r) => formatRelative(r.createdAt, now) },
            { key: "status", header: "Status", align: "right", cell: () => <Badge tone="pending" dot>Awaiting review</Badge> },
          ]}
        />
      )}
    </Card>
  );
}
