import {
  ArrowRight,
  BadgeCheck,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileStack,
  FileText,
  Hourglass,
  Info,
  ListOrdered,
  Megaphone,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { ActivityFeed, type ActivityItem } from "@/components/dashboard/activity-feed";
import { FeaturePending } from "@/components/dashboard/feature-pending";
import { StatCard, StatGrid } from "@/components/dashboard/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { CopyAddress } from "@/components/wallet/copy-address";
import { WalletAvatar } from "@/components/wallet/wallet-avatar";
import { statusMeta } from "@/lib/services/status";
import type { AccessState } from "@/lib/auth/access";

export interface StudentRequestSummary {
  id: string;
  status: string;
  serviceCode: string;
  serviceName: string;
  updatedAt: string;
  needsAction: boolean;
  chainAnchored: boolean;
}

export interface StudentDashboardData {
  firstName: string | null;
  address: string;
  networkName: string;
  chainId: string;
  activity: ActivityItem[];
  accessState: AccessState;
  requestsStats: { active: number; needsAction: number; completed: number; pendingAnchor: number };
  recentRequests: StudentRequestSummary[];
  requestsLoaded: boolean;
}

const shortcuts: { label: string; icon: LucideIcon; hint: string; service: string }[] = [
  { label: "Transcript", icon: ScrollText, hint: "Official academic record", service: "TRANSCRIPT" },
  { label: "Enrolment letter", icon: FileText, hint: "Proof of enrolment", service: "ENROLMENT_LETTER" },
  { label: "Clearance", icon: ClipboardCheck, hint: "Fee or library clearance", service: "FEE_CLEARANCE" },
  { label: "Enquiry", icon: BadgeCheck, hint: "Ask a department", service: "GENERAL_ENQUIRY" },
];

/** Student home. Presentational: all data comes in through props. */
export function StudentDashboard({ data }: { data: StudentDashboardData }) {
  const verified = data.accessState === "VERIFIED_STUDENT";
  return (
    <>
      <PageHeader
        eyebrow="Student"
        title={data.firstName ? `Welcome back, ${data.firstName}` : "Welcome back"}
        description="Submit, track and verify requests through CampusFlow."
        actions={
          verified ? (
            <ButtonLink href="/student/services" trailingIcon={<ArrowRight className="size-4" />}>
              New request
            </ButtonLink>
          ) : (
            <ButtonLink href="/onboarding" trailingIcon={<ArrowRight className="size-4" />}>
              Verify your identity
            </ButtonLink>
          )
        }
      />

      {!verified && (
        <Alert tone="info" title="Verification pending" className="mb-6">
          You can explore the catalogue and sign in, but you can only submit requests after an institution administrator
          verifies your record on-chain. If you&apos;ve already applied, you&apos;ll see the status under{" "}
          <Link href="/onboarding" className="underline">onboarding</Link>.
        </Alert>
      )}

      <StatGrid>
        <StatCard
          label="Active requests"
          value={data.requestsLoaded ? data.requestsStats.active : null}
          icon={FileStack}
          hint="Open requests that are being handled"
        />
        <StatCard
          label="Needs your action"
          value={data.requestsLoaded ? data.requestsStats.needsAction : null}
          icon={Hourglass}
          tone="warning"
          hint="Returned for more information or ready to collect"
        />
        <StatCard
          label="Pending on chain"
          value={data.requestsLoaded ? data.requestsStats.pendingAnchor : null}
          icon={Info}
          tone="pending"
          hint="Saved but not yet anchored on the realm"
        />
        <StatCard
          label="Completed"
          value={data.requestsLoaded ? data.requestsStats.completed : null}
          icon={CheckCircle2}
          tone="success"
          hint="Finished requests"
        />
      </StatGrid>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Start a request" description="Common services. The catalogue lists every office." />
            <ul className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
              {shortcuts.map(({ label, icon: Icon, hint, service }) => (
                <li key={label} className="bg-surface">
                  <Link
                    href={verified ? `/student/requests/new?service=${service}` : "/student/services"}
                    className="flex h-full flex-col gap-3 p-4 transition-colors hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none dark:hover:bg-surface-muted"
                  >
                    <span className="grid size-9 place-items-center rounded-lg bg-navy-50 text-navy-800 dark:bg-surface-muted dark:text-ink">
                      <Icon className="size-[1.125rem]" aria-hidden />
                    </span>
                    <span>
                      <span className="block text-sm font-medium text-ink">{label}</span>
                      <span className="block text-xs text-ink-tertiary">{hint}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="Recent requests"
              action={<ButtonLink href="/student/requests" variant="ghost" size="sm">View all</ButtonLink>}
            />
            {data.recentRequests.length === 0 ? (
              <FeaturePending
                icon={FileStack}
                compact
                title="No requests yet"
                description={verified ? "Start your first request from the catalogue." : "Once verified, your requests appear here."}
              />
            ) : (
              <ul className="divide-y divide-line">
                {data.recentRequests.map((r) => {
                  const m = statusMeta(r.status);
                  return (
                    <li key={r.id}>
                      <Link href={`/student/requests/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-muted">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-ink">{r.serviceName}</span>
                            <Badge tone={m.tone} dot>{m.label}</Badge>
                            {r.needsAction && <Badge tone="warning">Action needed</Badge>}
                            {!r.chainAnchored && <Badge tone="pending">Pending anchor</Badge>}
                          </div>
                          <div className="text-xs text-ink-tertiary">
                            <span className="font-mono">{r.id}</span>
                            <span className="mx-2">·</span>
                            <span>Updated {new Date(r.updatedAt).toLocaleString()}</span>
                          </div>
                        </div>
                        <ArrowRight className="size-4 text-ink-tertiary" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Recent activity" />
            <ActivityFeed items={data.activity} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Your wallet" />
            <CardBody className="space-y-4">
              <div className="flex items-center gap-3">
                <WalletAvatar address={data.address} className="size-11" />
                <div className="min-w-0">
                  <CopyAddress address={data.address} className="-ml-1.5" />
                  <div className="mt-1">
                    <Badge tone={verified ? "success" : "pending"} dot>
                      {verified ? "Verified student" : "Not verified"}
                    </Badge>
                  </div>
                </div>
              </div>
              <p className="text-xs text-ink-tertiary">
                Signed in on {data.networkName} (<span className="font-mono">{data.chainId}</span>)
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Announcements" />
            <CardBody className="space-y-3 text-sm">
              <Announcement
                icon={Megaphone}
                title="Semester end-of-term window"
                body="Transcript and clearance requests may take up to 10 working days in the week before graduation."
              />
              <Announcement
                icon={Info}
                title="Keep Adena unlocked for signing"
                body="Each submission asks for one on-chain signature. Your private payload is saved before the signature step, so a rejected signature is safe to retry."
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Queue" />
            <FeaturePending icon={ListOrdered} compact title="Digital queues" description="Take a ticket from your phone and see how many are ahead of you." />
          </Card>

          <Card>
            <CardHeader title="Appointments" />
            <FeaturePending icon={CalendarClock} compact title="Appointment booking" description="Book time with an officer instead of waiting outside the door." />
          </Card>

          <Card>
            <CardHeader title="Notifications" action={<ButtonLink href="/student/notifications" variant="ghost" size="sm">Open</ButtonLink>} />
            <CardBody>
              <p className="flex items-center gap-2 text-sm text-ink-secondary">
                <Bell className="size-4" />
                Your announcements and request updates.
              </p>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

function Announcement({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid size-8 place-items-center rounded-lg bg-info-soft text-info">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink">{title}</div>
        <div className="text-xs text-ink-secondary">{body}</div>
      </div>
    </div>
  );
}
