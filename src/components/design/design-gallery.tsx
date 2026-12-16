"use client";

import { Bell, Inbox, MoreHorizontal, Settings, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { AccessDenied } from "@/components/auth/access-denied";
import { StatePanel } from "@/components/feedback/error-state";
import { Checkbox, Field, Input, Select, Textarea, describedBy } from "@/components/forms/field";
import { OnboardingStepsBar, OnboardingStepsRail } from "@/components/onboarding/onboarding-steps";
import { DataTable } from "@/components/tables/data-table";
import { Pagination } from "@/components/tables/pagination";
import { Alert } from "@/components/ui/alert";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button, ButtonLink, IconButton } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, Drawer } from "@/components/ui/dialog";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchField } from "@/components/ui/search-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { WalletFlowPanel, type WalletFlowHandlers } from "@/components/wallet/wallet-flow-panel";
import { gnoNetwork } from "@/lib/config/network";
import { SAMPLE_LOGIN_VIEWS } from "./sample-data";

const noop = () => {};
const handlers: WalletFlowHandlers = {
  onConnect: noop,
  onDisconnect: noop,
  onSwitchNetwork: noop,
  onAddNetwork: noop,
  onSignIn: noop,
  onRetrySignIn: noop,
  onContinue: noop,
  onSignOut: noop,
  onReload: noop,
};

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 border-t border-line pt-10">
      <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

const swatches: { name: string; className: string }[] = [
  { name: "navy-900 · brand", className: "bg-navy-900" },
  { name: "navy-700", className: "bg-navy-700" },
  { name: "navy-50", className: "bg-navy-50" },
  { name: "teal-600 · accent", className: "bg-teal-600" },
  { name: "teal-400", className: "bg-teal-400" },
  { name: "teal-50", className: "bg-teal-50" },
  { name: "canvas", className: "bg-canvas" },
  { name: "surface", className: "bg-surface" },
  { name: "line", className: "bg-line" },
  { name: "ink", className: "bg-ink" },
];

const tones: Tone[] = ["neutral", "info", "success", "warning", "danger", "pending", "brand", "accent"];

const rows = [
  { id: "1", ref: "CF-7K2M-9QXA", service: "Transcript", office: "Registry", status: "In review" },
  { id: "2", ref: "CF-2B8D-4LMN", service: "Enrolment letter", office: "Student Affairs", status: "Approved" },
  { id: "3", ref: "CF-9TQR-1ZXC", service: "Clearance", office: "Bursary", status: "Needs info" },
];

export function DesignGallery() {
  const { toast } = useToast();
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [page, setPage] = useState(2);
  const [query, setQuery] = useState("");
  const ids = { name: useId(), email: useId(), dept: useId(), notes: useId(), consent: useId() };

  return (
    <div className="space-y-12">
      <nav aria-label="Gallery sections" className="flex flex-wrap gap-2 text-sm">
        {[
          ["foundations", "Foundations"],
          ["controls", "Controls"],
          ["feedback", "Feedback"],
          ["data", "Data"],
          ["wallet", "Wallet states A–O"],
          ["onboarding", "Onboarding"],
          ["portals", "Portal previews"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-full border border-line bg-surface px-3 py-1.5 text-ink-secondary hover:text-ink">
            {label}
          </a>
        ))}
      </nav>

      <Section id="foundations" title="Foundations">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {swatches.map((s) => (
            <div key={s.name} className="overflow-hidden rounded-lg border border-line bg-surface">
              <div className={`h-14 ${s.className}`} />
              <p className="px-2.5 py-2 text-xs text-ink-secondary">{s.name}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 space-y-3">
          <p className="font-display text-3xl font-semibold tracking-tight text-navy-900">Display · Source Serif 4</p>
          <p className="text-2xl font-semibold tracking-tight text-ink">Page title · Geist 24/600</p>
          <p className="text-[0.9375rem] font-semibold text-ink">Card title · 15/600</p>
          <p className="text-[0.9375rem] text-ink-secondary">Body · 15/400 secondary ink for supporting copy.</p>
          <p className="text-xs text-ink-tertiary">Caption · 12/400 tertiary</p>
          <p className="font-mono text-sm text-ink">g1sample…qqqqqq · Geist Mono</p>
        </div>
      </Section>

      <Section id="controls" title="Controls">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="accent">Accent</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="link">Link</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <IconButton label="Settings">
            <Settings className="size-5" />
          </IconButton>
          <DropdownMenu
            triggerLabel="More actions"
            triggerClassName="grid size-10 place-items-center rounded-md border border-line-strong bg-surface"
            trigger={<MoreHorizontal className="size-5" />}
            items={[
              { key: "a", label: "Open", icon: <Inbox />, onSelect: noop },
              { key: "b", label: "Notify", icon: <Bell />, onSelect: noop },
              { key: "c", label: "Delete", icon: <Trash2 />, tone: "danger", onSelect: noop },
            ]}
          />
        </div>
        <div className="mt-8 grid max-w-2xl gap-4 sm:grid-cols-2">
          <Field id={ids.name} label="Full name" required hint="As it appears in university records">
            <Input id={ids.name} aria-describedby={describedBy(ids.name, { hint: "x" })} placeholder="Amara Okafor" />
          </Field>
          <Field id={ids.email} label="Institutional email" error="Use your institutional email address">
            <Input id={ids.email} invalid defaultValue="amara@gmail.com" aria-describedby={describedBy(ids.email, { error: "x" })} />
          </Field>
          <Field id={ids.dept} label="Department">
            <Select id={ids.dept} defaultValue="REG">
              <option value="REG">Registry</option>
              <option value="BUR">Bursary</option>
            </Select>
          </Field>
          <Field id={ids.notes} label="Notes" optional>
            <Textarea id={ids.notes} rows={2} />
          </Field>
          <Checkbox id={ids.consent} label="I confirm these details are accurate" description="Stored privately. Never written on-chain." className="sm:col-span-2" />
          <div className="sm:col-span-2">
            <SearchField label="Search requests" value={query} onValueChange={setQuery} placeholder="Search by reference or service" />
          </div>
        </div>
      </Section>

      <Section id="feedback" title="Feedback">
        <div className="flex flex-wrap gap-2">
          {tones.map((t) => (
            <Badge key={t} tone={t} dot>
              {t}
            </Badge>
          ))}
        </div>
        <div className="mt-6 grid gap-3 lg:grid-cols-2">
          <Alert tone="info" title="Information">Neutral, helpful context.</Alert>
          <Alert tone="success" title="Request approved">The registry approved your transcript request.</Alert>
          <Alert tone="warning" title="Adena is locked">Unlock it in its own window.</Alert>
          <Alert tone="danger" title="Couldn't load requests" action={<Button size="sm" variant="secondary">Retry</Button>}>
            The service didn&apos;t respond.
          </Alert>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => toast({ tone: "success", title: "Address copied", description: "g1sample…qqqqqq" })}>
            Success toast
          </Button>
          <Button variant="secondary" onClick={() => toast({ tone: "danger", title: "Sign-in failed", description: "The signature couldn't be verified." })}>
            Error toast
          </Button>
          <Button variant="secondary" onClick={() => setDialog(true)}>
            Open dialog
          </Button>
          <Button variant="secondary" onClick={() => setDrawer(true)}>
            Open drawer
          </Button>
          <span className="inline-flex items-center gap-2 text-sm text-ink-secondary">
            <Spinner className="size-4" /> Spinner
          </span>
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader title="Skeleton" />
            <CardBody className="space-y-3">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
            </CardBody>
          </Card>
          <Card>
            <EmptyState icon={Inbox} compact title="No requests yet" description="Requests you submit appear here." action={<Button size="sm">New request</Button>} />
          </Card>
          <Card>
            <StatePanel icon={Inbox} tone="danger" title="This page couldn't load" className="py-8">
              Something went wrong on our side.
            </StatePanel>
          </Card>
        </div>
        <Dialog
          open={dialog}
          onClose={() => setDialog(false)}
          title="Withdraw your verification request?"
          description="The request is closed and nobody will review it."
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(false)}>
                Keep request
              </Button>
              <Button variant="danger" onClick={() => setDialog(false)}>
                Withdraw
              </Button>
            </>
          }
        />
        <Drawer open={drawer} onClose={() => setDrawer(false)} title="Drawer" side="right">
          <p className="p-5 text-sm text-ink-secondary">Used for mobile navigation and detail panels.</p>
        </Drawer>
      </Section>

      <Section id="data" title="Data table (responsive) and pagination">
        <Card>
          <DataTable
            caption="Sample requests"
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "ref", header: "Reference", primary: true, cell: (r) => <span className="font-mono text-sm">{r.ref}</span> },
              { key: "service", header: "Service", cell: (r) => r.service },
              { key: "office", header: "Office", hideOnMobile: true, cell: (r) => r.office },
              {
                key: "status",
                header: "Status",
                align: "right",
                cell: (r) => (
                  <Badge tone={r.status === "Approved" ? "success" : r.status === "Needs info" ? "warning" : "pending"} dot>
                    {r.status}
                  </Badge>
                ),
              },
            ]}
          />
          <Pagination page={page} pageCount={7} onPageChange={setPage} totalLabel="64 requests" />
        </Card>
      </Section>

      <Section id="wallet" title="Wallet and identity states">
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {SAMPLE_LOGIN_VIEWS.map(({ code, label, view }, i) => (
            <figure key={`${code}-${i}`} className="flex flex-col">
              <figcaption className="mb-2 flex items-center gap-2 text-xs font-medium text-ink-secondary">
                <span className="grid size-5 place-items-center rounded bg-navy-900 text-2xs font-semibold text-white">{code}</span>
                {label}
              </figcaption>
              <div className="flex-1 rounded-2xl border border-line bg-surface p-6 shadow-sm">
                <WalletFlowPanel view={view} expected={gnoNetwork} handlers={handlers} />
              </div>
            </figure>
          ))}
          <figure className="flex flex-col">
            <figcaption className="mb-2 flex items-center gap-2 text-xs font-medium text-ink-secondary">
              <span className="grid size-5 place-items-center rounded bg-navy-900 text-2xs font-semibold text-white">N</span>
              Pending verification (onboarding step 5)
            </figcaption>
            <div className="flex-1 rounded-2xl border border-line bg-surface p-6 shadow-sm">
              <StatePanel icon={Inbox} tone="pending" title="Verification pending" className="py-6">
                The registry is checking your details. You&apos;ll be able to open the student portal as soon as they approve.
              </StatePanel>
            </div>
          </figure>
          <figure className="flex flex-col">
            <figcaption className="mb-2 flex items-center gap-2 text-xs font-medium text-ink-secondary">
              <span className="grid size-5 place-items-center rounded bg-navy-900 text-2xs font-semibold text-white">O</span>
              Access denied (wrong portal)
            </figcaption>
            <AccessDenied portalName="administration portal" stateLabel="Verified student" homePath="/student" />
          </figure>
        </div>
      </Section>

      <Section id="onboarding" title="Onboarding progress">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl bg-navy-900 p-6">
            <OnboardingStepsRail current={3} />
          </div>
          <div className="rounded-2xl border border-line bg-surface p-6">
            <OnboardingStepsBar current={3} />
            <div className="mt-6">
              <OnboardingStepsBar current={5} />
            </div>
          </div>
        </div>
      </Section>

      <Section id="portals" title="Portal previews">
        <p className="text-sm text-ink-secondary">Full portal frames with sample data. They open no real portal and carry no session.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href="/design/portal/student" variant="secondary">
            Student portal preview
          </ButtonLink>
          <ButtonLink href="/design/portal/staff" variant="secondary">
            Staff portal preview
          </ButtonLink>
          <ButtonLink href="/design/portal/admin" variant="secondary">
            Admin portal preview
          </ButtonLink>
          <Link href="/login" className="self-center text-sm text-accent underline-offset-4 hover:underline">
            Live sign-in page
          </Link>
        </div>
      </Section>
    </div>
  );
}
