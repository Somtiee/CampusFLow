import { Bell, Link2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { formatRelative } from "@/lib/format/date";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Notifications" };

const KIND_COPY: Record<string, string> = {
  NEW_SUBMISSION: "New request submitted",
  OFFICER_ASSIGNED: "Request assigned to you",
  STATUS_CHANGED: "Student resubmitted",
  INFORMATION_REQUESTED: "Information requested from student",
  REQUEST_APPROVED: "Request approved",
  REQUEST_REJECTED: "Request rejected",
  READY_FOR_COLLECTION: "Ready for collection",
  REQUEST_COMPLETED: "Request completed",
};

/**
 * The staff side of the notification outbox (notification_events). Events are
 * written by the database when a realm-confirmed change is projected, so each
 * one corresponds to an on-chain audit entry. Delivery channels (email, push)
 * and read state arrive with the notification centre.
 */
export default async function StaffNotificationsPage() {
  const principal = await portalPrincipal("staff");
  if (!principal) return null;
  const now = new Date();
  const events = await getIdentityStore().staffNotifications(principal.address, 50).catch(() => null);

  return (
    <>
      <PageHeader eyebrow="Staff" title="Notifications" description="New submissions in your department, assignments to you and students' resubmissions." />
      <Card>
        <CardHeader title="Recent" />
        {events === null ? (
          <div className="p-5"><Alert tone="danger" title="Couldn't load notifications">Reload to try again.</Alert></div>
        ) : events.length === 0 ? (
          <EmptyState icon={Bell} title="No notifications" description="You'll see new submissions and assignments here once they're confirmed on the realm." />
        ) : (
          <ul className="divide-y divide-line">
            {events.map((e) => (
              <li key={e.id}>
                <Link href={`/staff/requests/${e.request_id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-surface-muted">
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{KIND_COPY[e.kind] ?? e.kind}</span>
                    <span className="ml-2 font-mono text-xs text-ink-tertiary">{e.request_id}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {e.personal && <Badge tone="accent">For you</Badge>}
                    {e.chain_seq !== null && <Badge tone="success"><Link2 className="mr-1 inline size-3" />#{e.chain_seq}</Badge>}
                    <span className="text-xs text-ink-tertiary">{formatRelative(e.at, now)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
