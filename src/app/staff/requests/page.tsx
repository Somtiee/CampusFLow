import { AlarmClock, ChevronLeft, ChevronRight, Hourglass, Inbox, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { parseInboxQuery } from "@/lib/auth/staff";
import { formatDate, formatRelative } from "@/lib/format/date";
import { getIdentityStore } from "@/lib/identity/server";
import type { StaffInboxItem } from "@/lib/identity/store";
import { REQUEST_SERVICE_CODES, uiMetaFor } from "@/lib/services/catalogue";
import { REQUEST_STATUSES, statusMeta } from "@/lib/services/status";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Requests" };

const PAGE_SIZE = 25;
const select =
  "h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

export default async function StaffRequestsPage({ searchParams }: PageProps<"/staff/requests">) {
  const principal = await portalPrincipal("staff");
  if (!principal) return null;
  const raw = await searchParams;
  const query = parseInboxQuery(raw);
  const store = getIdentityStore();
  const oversight = principal.accessState === "INSTITUTION_ADMIN";

  let result: Awaited<ReturnType<typeof store.staffListRequests>> | null = null;
  let failed = false;
  if (query) {
    try {
      result = await store.staffListRequests(principal.address, { pageSize: PAGE_SIZE, ...query });
    } catch {
      failed = true;
    }
  }
  const departments = await store.listDepartments().then(
    (all) => all.filter((d) => oversight || principal.departmentIds.includes(d.id)),
    () => [],
  );

  const now = new Date();
  const page = result?.page ?? 1;
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const linkFor = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v && k !== "page") params.set(k, v);
    params.set("page", String(p));
    return `/staff/requests?${params.toString()}`;
  };
  const value = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : "");

  return (
    <>
      <PageHeader
        eyebrow={oversight ? "Institution oversight · read-only" : "Staff"}
        title="Requests"
        description="Requests registered on the CampusFlow realm for your scope. Status comes from the realm; nothing here changes without a signed transaction."
      />

      <Card className="mb-5">
        <form method="get" className="flex flex-wrap items-end gap-3 p-4" role="search" aria-label="Filter requests">
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-ink-tertiary">
            Reference
            <span className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-tertiary" aria-hidden />
              <input
                name="q"
                defaultValue={value("q")}
                placeholder="e.g. TRN-2026-…"
                maxLength={64}
                pattern="[A-Za-z0-9\-]*"
                className={`${select} w-full pl-8 font-mono uppercase placeholder:normal-case`}
              />
            </span>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            Service
            <select name="service" defaultValue={value("service")} className={select}>
              <option value="">All services</option>
              {REQUEST_SERVICE_CODES.map((s) => <option key={s} value={s}>{uiMetaFor(s)?.title ?? s}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            Status
            <select name="status" defaultValue={value("status")} className={select}>
              <option value="">Any status</option>
              {REQUEST_STATUSES.map((s) => <option key={s} value={s}>{statusMeta(s).label}</option>)}
            </select>
          </label>
          {departments.length > 1 && (
            <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
              Department
              <select name="department" defaultValue={value("department")} className={select}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            Assignment
            <select name="assignment" defaultValue={value("assignment")} className={select}>
              <option value="">Anyone</option>
              {!oversight && <option value="ME">Assigned to me</option>}
              <option value="UNASSIGNED">Unassigned</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            Sort
            <select name="sort" defaultValue={value("sort")} className={select}>
              <option value="">Newest first</option>
              <option value="submitted_asc">Oldest first</option>
              <option value="updated_desc">Recently updated</option>
            </select>
          </label>
          <label className="flex items-center gap-2 self-center pt-4 text-sm text-ink-secondary">
            <input type="checkbox" name="open" value="1" defaultChecked={value("open") === "1"} className="size-4 rounded border-line-strong" />
            Open only
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm">Apply</Button>
            <ButtonLink href="/staff/requests" variant="ghost" size="sm">Reset</ButtonLink>
          </div>
        </form>
        <p className="border-t border-line px-4 py-2 text-xs text-ink-tertiary">
          Requests have no priority field on the realm, so the inbox orders by submission date. Overdue uses each service&apos;s published processing time.
        </p>
      </Card>

      {!query ? (
        <Alert tone="warning" title="Those filters aren't valid">
          A reference can only contain letters, digits and dashes. <Link href="/staff/requests" className="underline">Clear the filters</Link>.
        </Alert>
      ) : failed ? (
        <Alert tone="danger" title="Couldn't load requests">
          The request service didn&apos;t respond. Nothing is shown rather than out-of-date data. Reload to try again.
        </Alert>
      ) : (
        <Card>
          <DataTable<StaffInboxItem>
            caption="Requests in your scope"
            rows={result?.items ?? []}
            rowKey={(r) => r.id}
            empty={
              <EmptyState
                icon={Inbox}
                title="No requests match"
                description="New requests appear here once the student's SubmitRequest transaction is confirmed on the realm."
              />
            }
            columns={[
              {
                key: "ref", header: "Reference", primary: true,
                cell: (r) => (
                  <Link href={`/staff/requests/${r.id}`} className="font-mono text-sm font-medium text-ink hover:underline">
                    {r.id}
                  </Link>
                ),
              },
              { key: "service", header: "Service", cell: (r) => uiMetaFor(r.service_code)?.title ?? r.service_name },
              { key: "dept", header: "Department", hideOnMobile: true, cell: (r) => r.department_name },
              {
                key: "status", header: "Status",
                cell: (r) => {
                  const m = statusMeta(r.status);
                  return (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={m.tone} dot>{m.label}</Badge>
                      {r.overdue && <Badge tone="danger"><AlarmClock className="mr-1 inline size-3" />Overdue</Badge>}
                      {r.pending_transaction && <Badge tone="pending"><Hourglass className="mr-1 inline size-3" />Tx pending</Badge>}
                    </span>
                  );
                },
              },
              {
                key: "assignee", header: "Assigned", hideOnMobile: true,
                cell: (r) => r.assignee_address
                  ? <span className="font-mono text-xs">{r.assignee_address === principal.address ? "You" : shortenAddress(r.assignee_address, 5)}</span>
                  : <span className="text-ink-tertiary">—</span>,
              },
              {
                key: "submitted", header: "Submitted", align: "right",
                cell: (r) => (
                  <span title={formatDate(r.created_at)}>
                    {formatRelative(r.created_at, now)}
                    {r.due_at && <span className="block text-xs text-ink-tertiary">due {formatDate(r.due_at)}</span>}
                  </span>
                ),
              },
            ]}
          />
          {result && result.total > 0 && (
            <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-5 py-3 text-sm">
              <span className="text-ink-secondary">
                {(page - 1) * result.pageSize + 1}–{Math.min(page * result.pageSize, result.total)} of {result.total}
              </span>
              <span className="flex gap-2">
                {page > 1
                  ? <ButtonLink href={linkFor(page - 1)} variant="secondary" size="sm" leadingIcon={<ChevronLeft className="size-4" />}>Previous</ButtonLink>
                  : null}
                {page < pages
                  ? <ButtonLink href={linkFor(page + 1)} variant="secondary" size="sm" trailingIcon={<ChevronRight className="size-4" />}>Next</ButtonLink>
                  : null}
              </span>
            </nav>
          )}
        </Card>
      )}
    </>
  );
}
