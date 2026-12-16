import type { Metadata } from "next";
import { Bell, CheckCircle2, Hourglass, Megaphone } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";
import { statusMeta } from "@/lib/services/status";

export const metadata: Metadata = { title: "Notifications" };

/**
 * Student notifications: a feed of the student's own request updates plus a short
 * list of institutional announcements. Announcements are hand-authored here because
 * CampusFlow does not yet have an announcements table — once it does, swap the
 * static list for a store query.
 */
export default async function NotificationsPage() {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  let requests: Awaited<ReturnType<ReturnType<typeof getIdentityStore>["listOwnRequests"]>> = [];
  try {
    requests = await getIdentityStore().listOwnRequests(principal.address, 20);
  } catch {
    requests = [];
  }
  const actionable = requests.filter((r) => r.needs_action);
  const recent = requests.slice(0, 8);

  return (
    <>
      <PageHeader eyebrow="Student" title="Notifications" description="Request updates and institutional announcements." />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Requires your attention" />
            <CardBody>
              {actionable.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-ink-secondary">
                  <CheckCircle2 className="size-4 text-success" />
                  Nothing is waiting on you right now.
                </p>
              ) : (
                <ul className="space-y-3">
                  {actionable.map((r) => {
                    const m = statusMeta(r.status);
                    return (
                      <li key={r.id}>
                        <Link href={`/student/requests/${r.id}`} className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-surface-muted">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-ink">{r.service_name}</span>
                              <Badge tone={m.tone} dot>{m.label}</Badge>
                            </div>
                            <div className="text-xs text-ink-tertiary">
                              <span className="font-mono">{r.id}</span>
                              <span className="mx-2">·</span>
                              <span>Updated {new Date(r.updated_at).toLocaleString()}</span>
                            </div>
                          </div>
                          <Hourglass className="size-4 text-warning" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Recent request updates" />
            <CardBody>
              {recent.length === 0 ? (
                <EmptyState icon={Bell} compact title="No updates yet" description="Your request updates will appear here." />
              ) : (
                <ul className="space-y-3">
                  {recent.map((r) => {
                    const m = statusMeta(r.status);
                    return (
                      <li key={r.id} className="flex items-start gap-3">
                        <span className="mt-0.5 grid size-8 place-items-center rounded-lg bg-info-soft text-info">
                          <Bell className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={`/student/requests/${r.id}`} className="text-sm font-medium text-ink underline-offset-2 hover:underline">
                              {r.service_name}
                            </Link>
                            <Badge tone={m.tone} dot>{m.label}</Badge>
                          </div>
                          <div className="text-xs text-ink-tertiary">Updated {new Date(r.updated_at).toLocaleString()}</div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-6">
          <Card>
            <CardHeader title="Announcements" />
            <CardBody className="space-y-4 text-sm">
              <Announcement
                title="New service: Document Collection"
                body="Use Document Collection to schedule a hand-off window with the issuing office after your request is ready."
              />
              <Announcement
                title="Gas fees are paid once per request"
                body="CampusFlow does not add any platform fee. Every signature you see in Adena shows the actual network fee."
              />
            </CardBody>
          </Card>
        </aside>
      </div>
    </>
  );
}

function Announcement({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid size-8 place-items-center rounded-lg bg-brand-soft text-brand">
        <Megaphone className="size-4" />
      </span>
      <div>
        <div className="text-sm font-medium text-ink">{title}</div>
        <div className="text-xs text-ink-secondary">{body}</div>
      </div>
    </div>
  );
}
