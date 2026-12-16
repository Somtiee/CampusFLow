"use client";

import { ArrowRight, BadgeCheck, Briefcase, Clock3, GraduationCap, RefreshCw, ShieldOff, Undo2 } from "lucide-react";
import { useState } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { WalletGuard } from "@/components/wallet/wallet-guard";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ACCESS_STATE_LABELS } from "@/lib/auth/access";
import type { SessionSummary } from "@/lib/auth/principal";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { cn } from "@/lib/utils/cn";
import type { OnboardingStep } from "./onboarding-steps";
import { StaffVerificationForm, StudentVerificationForm } from "./verification-forms";

type Authenticated = Extract<SessionSummary, { authenticated: true }>;
type Pathway = "STUDENT" | "STAFF";

/**
 * Onboarding steps 4–6. The access state always comes from the server
 * session; the client never decides what the wallet may open.
 */
export function OnboardingFlow({ initial }: { initial: Authenticated }) {
  const { session } = useWallet();
  const summary = session.status === "ready" && session.summary.authenticated ? session.summary : initial;
  const [pathway, setPathway] = useState<Pathway | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  let step: OnboardingStep;
  let body: React.ReactNode;

  switch (summary.accessState) {
    case "CONNECTED":
      if (formOpen && pathway) {
        step = 5;
        body = <VerificationFormStep pathway={pathway} onBack={() => setFormOpen(false)} />;
      } else {
        step = 4;
        body = (
          <PathwayStep
            summary={summary}
            selected={pathway}
            onSelect={setPathway}
            onContinue={() => pathway && setFormOpen(true)}
          />
        );
      }
      break;
    case "PENDING_VERIFICATION":
      step = 5;
      body = <PendingStep summary={summary} />;
      break;
    case "SUSPENDED":
      step = 6;
      body = <SuspendedStep />;
      break;
    default:
      step = 6;
      body = <GrantedStep summary={summary} />;
  }

  return (
    <AuthShell step={step}>
      <WalletGuard compact>{body}</WalletGuard>
    </AuthShell>
  );
}

function StepHeading({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div>
      <p className="text-sm font-medium text-teal-700 dark:text-teal-300">{eyebrow}</p>
      <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {children && <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-secondary">{children}</p>}
    </div>
  );
}

// ── Step 4: choose a pathway ────────────────────────────────────────────────
function PathwayStep({
  summary,
  selected,
  onSelect,
  onContinue,
}: {
  summary: Authenticated;
  selected: Pathway | null;
  onSelect: (p: Pathway) => void;
  onContinue: () => void;
}) {
  const rejected = summary.onboarding.lastDecision?.status === "REJECTED" ? summary.onboarding.lastDecision : null;
  const options: { value: Pathway; icon: typeof GraduationCap; title: string; body: string }[] = [
    {
      value: "STUDENT",
      icon: GraduationCap,
      title: "I'm a student",
      body: "Request documents, join queues and book appointments. The registry confirms your enrolment.",
    },
    {
      value: "STAFF",
      icon: Briefcase,
      title: "I'm a staff member",
      body: "Handle requests for your office. An administrator confirms your role and department.",
    },
  ];

  return (
    <div>
      {rejected && (
        <Alert tone="danger" title="Your last verification request wasn't approved" className="mb-6">
          {rejected.note ? <>Reason given: {rejected.note}</> : "No reason was recorded."} You can correct your details and submit a new
          request.
        </Alert>
      )}
      <StepHeading eyebrow="Step 4 of 6" title="How will you use CampusFlow?">
        Your wallet is signed in but has no institutional access yet. Choose a pathway to ask your institution to verify you.
      </StepHeading>

      <fieldset className="mt-7">
        <legend className="sr-only">Pathway</legend>
        <div className="grid gap-3">
          {options.map(({ value, icon: Icon, title, body }) => {
            const active = selected === value;
            return (
              <label
                key={value}
                className={cn(
                  "relative flex cursor-pointer gap-4 rounded-xl border bg-surface p-4 shadow-xs transition-[border-color,box-shadow] has-[:focus-visible]:shadow-[var(--shadow-focus)]",
                  active ? "border-teal-500 ring-1 ring-teal-500" : "border-line hover:border-line-strong",
                )}
              >
                <input
                  type="radio"
                  name="pathway"
                  value={value}
                  checked={active}
                  onChange={() => onSelect(value)}
                  className="sr-only"
                />
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg", active ? "bg-teal-50 text-teal-700 dark:text-teal-300" : "bg-navy-50 text-navy-800 dark:text-ink")}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">{title}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-ink-secondary">{body}</span>
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "mt-1 grid size-5 shrink-0 place-items-center rounded-full border",
                    active ? "border-teal-600 bg-teal-600" : "border-line-strong bg-surface",
                  )}
                >
                  {active && <span className="size-2 rounded-full bg-white" />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <Button size="lg" fullWidth className="mt-6" disabled={!selected} onClick={onContinue} trailingIcon={<ArrowRight className="size-4" />}>
        Continue
      </Button>
      <p className="mt-5 text-sm text-ink-tertiary">
        Administrators don&apos;t choose a pathway: administrator access is recognised automatically from the institution&apos;s role
        registry when you sign in.
      </p>
    </div>
  );
}

// ── Step 5a: verification form ──────────────────────────────────────────────
function VerificationFormStep({ pathway, onBack }: { pathway: Pathway; onBack: () => void }) {
  const { refreshSession } = useWallet();
  const { toast } = useToast();

  async function submit(details: Record<string, unknown>): Promise<{ fields?: Record<string, string>; error?: string } | void> {
    try {
      await fetchJson("/api/onboarding/verification", { method: "POST", body: { kind: pathway, details } });
    } catch (error) {
      if (error instanceof ApiRequestError) {
        if (error.code === "REQUEST_ALREADY_OPEN" || error.code === "ALREADY_AFFILIATED") {
          await refreshSession();
          return;
        }
        return { fields: error.fields, error: error.fields ? undefined : error.message };
      }
      return { error: "Something went wrong. Try again." };
    }
    toast({ tone: "success", title: "Verification request sent", description: "We'll show the decision here when it's made." });
    await refreshSession();
  }

  return (
    <div>
      <StepHeading eyebrow="Step 5 of 6" title={pathway === "STUDENT" ? "Student verification" : "Staff verification"}>
        {pathway === "STUDENT"
          ? "The registry compares these details with its records. They're stored privately and never written to the blockchain."
          : "An administrator checks these details before granting a staff role. They're stored privately and never written to the blockchain."}
      </StepHeading>
      <div className="mt-7">
        {pathway === "STUDENT" ? <StudentVerificationForm onSubmit={submit} onBack={onBack} /> : <StaffVerificationForm onSubmit={submit} onBack={onBack} />}
      </div>
    </div>
  );
}

// ── Step 5b: pending ────────────────────────────────────────────────────────
function PendingStep({ summary }: { summary: Authenticated }) {
  const { refreshSession } = useWallet();
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = summary.onboarding.open;
  const staff = open?.kind === "STAFF";

  async function check() {
    setChecking(true);
    const next = await refreshSession();
    setChecking(false);
    if (next?.authenticated && next.accessState === "PENDING_VERIFICATION") {
      toast({ tone: "info", title: "Still under review", description: "No decision has been recorded yet." });
    }
  }

  async function withdraw() {
    setWithdrawing(true);
    setError(null);
    try {
      await fetchJson("/api/onboarding/verification", { method: "DELETE" });
      setConfirmWithdraw(false);
      toast({ tone: "info", title: "Request withdrawn" });
      await refreshSession();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't withdraw the request.");
    } finally {
      setWithdrawing(false);
    }
  }

  const submitted = open ? new Date(open.createdAt) : null;

  return (
    <div>
      <div className="grid size-12 place-items-center rounded-full bg-pending-soft text-pending">
        <Clock3 className="size-5" aria-hidden />
      </div>
      <StepHeading eyebrow="Step 5 of 6" title={staff ? "Staff verification pending" : "Verification pending"}>
        {staff
          ? "An administrator will confirm your role and department. Until then your wallet can't open the staff portal."
          : "The registry is checking your details. You'll be able to open the student portal as soon as they approve."}
      </StepHeading>

      <dl className="mt-6 divide-y divide-line rounded-xl border border-line bg-surface text-sm shadow-xs">
        <Row term="Pathway" value={staff ? "Staff member" : "Student"} />
        <Row term="Submitted" value={submitted ? submitted.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"} />
        <Row term="Status" value={<span className="font-medium text-pending">Awaiting review</span>} />
      </dl>

      <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
        <Button size="lg" variant="secondary" onClick={check} loading={checking} leadingIcon={<RefreshCw className="size-4" />} className="sm:flex-1">
          Check status
        </Button>
        <Button size="lg" variant="ghost" onClick={() => setConfirmWithdraw(true)} leadingIcon={<Undo2 className="size-4" />}>
          Withdraw request
        </Button>
      </div>

      <Dialog
        open={confirmWithdraw}
        onClose={() => !withdrawing && setConfirmWithdraw(false)}
        title="Withdraw your verification request?"
        description="The request is closed and nobody will review it. You can submit a new one afterwards."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmWithdraw(false)} disabled={withdrawing}>
              Keep request
            </Button>
            <Button variant="danger" onClick={withdraw} loading={withdrawing}>
              Withdraw
            </Button>
          </>
        }
      >
        {error && (
          <Alert tone="danger" title="Couldn't withdraw" live>
            {error}
          </Alert>
        )}
      </Dialog>
    </div>
  );
}

function Row({ term, value }: { term: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-ink-secondary">{term}</dt>
      <dd className="text-right text-ink">{value}</dd>
    </div>
  );
}

// ── Step 6 ──────────────────────────────────────────────────────────────────
function GrantedStep({ summary }: { summary: Authenticated }) {
  return (
    <div>
      <div className="grid size-12 place-items-center rounded-full bg-success-soft text-success">
        <BadgeCheck className="size-5" aria-hidden />
      </div>
      <StepHeading eyebrow="Step 6 of 6" title="Access granted">
        Your wallet is recognised as <span className="font-medium text-ink">{ACCESS_STATE_LABELS[summary.accessState]}</span>.
      </StepHeading>
      <ButtonLink href={summary.homePath} size="lg" fullWidth className="mt-7" trailingIcon={<ArrowRight className="size-4" />}>
        Open your portal
      </ButtonLink>
    </div>
  );
}

function SuspendedStep() {
  return (
    <div>
      <div className="grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
        <ShieldOff className="size-5" aria-hidden />
      </div>
      <StepHeading eyebrow="Access" title="Access suspended">
        Your institution has suspended access for this wallet. Contact the registry or student services if you think this is a
        mistake.
      </StepHeading>
    </div>
  );
}
