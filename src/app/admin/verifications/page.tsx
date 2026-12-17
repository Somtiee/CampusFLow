import { ClipboardCheck, GraduationCap } from "lucide-react";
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

export const metadata: Metadata = { title: "Student reviews" };
export const instant = false;

const STATUS_TONE: Record<string, "pending" | "info" | "success" | "danger" | "neutral"> = {
  PENDING: "pending", INFO_REQUESTED: "info", APPROVED: "success", REJECTED: "danger", WITHDRAWN: "neutral",
};

/** Reviewer console: student verification applications (open or decided). */
export default async function AdminVerificationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  const { status } = await searchParams;
  const open = status !== "decided";
  const result = await getIdentityStore()
    .listApplications({ kind: "STUDENT", open, departmentCode: null, limit: 200 })
    .then((rows) => ({ ok: true as const, rows }), () => ({ ok: false as const }));
  const now = new Date();

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Student verification"
        description="Applications to be recognised as a verified student. Approval signs VerifyStudent with your wallet."
        actions={
          <div className="flex gap-2">
            <Link href="/admin/verifications" className={open ? "rounded-md bg-brand px-3 py-1.5 text-sm text-ink-inverse" : "rounded-md border border-line px-3 py-1.5 text-sm text-ink"}>Open</Link>
            <Link href="/admin/verifications?status=decided" className={!open ? "rounded-md bg-brand px-3 py-1.5 text-sm text-ink-inverse" : "rounded-md border border-line px-3 py-1.5 text-sm text-ink"}>Decided</Link>
          </div>
        }
      />
      <Card>
        <CardHeader
          title={open ? "Pending student applications" : "Decided student applications"}
          description="Private details stay off-chain; reviews and decisions are audited."
          action={<Badge tone="accent"><GraduationCap className="mr-1 inline size-3" />{result.ok ? result.rows.length : 0}</Badge>}
        />
        {!result.ok ? (
          <div className="p-5"><Alert tone="danger" title="Couldn't load applications">Reload to try again.</Alert></div>
        ) : (
          <DataTable<ApplicationListItem>
            caption="Student applications"
            rows={result.rows}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={ClipboardCheck} title={open ? "No applications waiting" : "No decided applications"} description={open ? "New student verification requests will appear here." : "Decisions will be listed here once made."} />}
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
              { key: "studentNumber", header: "Student number", cell: (r) => <span className="font-mono text-xs">{String(r.details.studentNumber ?? "—")}</span> },
              {
                key: "status", header: "Status",
                cell: (r) => (
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone={STATUS_TONE[r.status] ?? "neutral"} dot>{r.status.replaceAll("_", " ").toLowerCase()}</Badge>
                    {r.chain_registered && <Badge tone="success">On chain</Badge>}
                  </span>
                ),
              },
              { key: "docs", header: "Documents", align: "right", cell: (r) => r.document_count },
              { key: "submitted", header: "Submitted", align: "right", cell: (r) => formatRelative(r.created_at, now) },
            ]}
          />
        )}
      </Card>
    </>
  );
}
