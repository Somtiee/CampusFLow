import type { Metadata } from "next";
import { ArrowRight, FileStack } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";
import { statusMeta } from "@/lib/services/status";
import { uiMetaFor } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: "Requests" };

export default async function RequestsPage() {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  let requests: Awaited<ReturnType<ReturnType<typeof getIdentityStore>["listOwnRequests"]>> | null = null;
  let errored = false;
  try {
    requests = await getIdentityStore().listOwnRequests(principal.address, 200);
  } catch {
    errored = true;
  }

  return (
    <>
      <PageHeader
        eyebrow="Student"
        title="My requests"
        description="Every request you have submitted through CampusFlow."
        actions={
          <ButtonLink href="/student/services" trailingIcon={<ArrowRight className="size-4" />}>
            New request
          </ButtonLink>
        }
      />
      {errored ? (
        <Alert tone="danger" title="Couldn't load requests">Try again in a moment.</Alert>
      ) : requests && requests.length > 0 ? (
        <Card>
          <ul className="divide-y divide-line">
            {requests.map((r) => {
              const meta = statusMeta(r.status);
              const ui = uiMetaFor(r.service_code);
              return (
                <li key={r.id}>
                  <Link
                    href={`/student/requests/${r.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-surface-muted"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-ink">{ui?.title ?? r.service_name}</span>
                        <Badge tone={meta.tone} dot>{meta.label}</Badge>
                        {r.needs_action && <Badge tone="warning">Action needed</Badge>}
                        {!r.chain_anchored && <Badge tone="pending">Pending anchor</Badge>}
                      </div>
                      <div className="mt-1 text-xs text-ink-tertiary">
                        <span className="font-mono">{r.id}</span>
                        <span className="mx-2">·</span>
                        <span>{r.department_code}</span>
                        <span className="mx-2">·</span>
                        <span>Updated {new Date(r.updated_at).toLocaleString()}</span>
                      </div>
                    </div>
                    <ArrowRight className="size-4 text-ink-tertiary" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <Card>
          <CardBody>
            <EmptyState
              icon={FileStack}
              title="No requests yet"
              description="Browse the services catalogue and start your first request."
              action={<ButtonLink href="/student/services">See services</ButtonLink>}
            />
          </CardBody>
        </Card>
      )}
    </>
  );
}
