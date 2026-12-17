"use client";

import { ArrowRight, BadgeCheck, Briefcase, Clock3, GraduationCap, RefreshCw, ShieldOff, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { RegistrationStep } from "./registration-panel";
import { prepareRegistration, type DepartmentOption, type PreparedRegistration } from "./use-registration";
import { StaffVerificationForm, StudentVerificationForm } from "./verification-forms";

type Authenticated = Extract<SessionSummary, { authenticated: true }>;
type Pathway = "STUDENT" | "STAFF";

/**
 * Onboarding steps 4–7. The access state always comes from the server
 * session; the client never decides what the wallet may open, and the
 * registration call always comes from the server.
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
        body = <VerificationFormStep pathway={pathway} summary={summary} onBack={() => setFormOpen(false)} />;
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
      // An open application whose registration transaction hasn't been
      // confirmed yet resumes the registration step, with the same call the
      // server prepared. Once it is confirmed, the applicant only waits for
      // the institution.
      if (summary.onboarding.open && !summary.onboarding.open.chainRegistered) {
        step = 6;
        body = <RegistrationStep summary={summary} />;
      } else {
        step = 7;
        body = <PendingStep summary={summary} />;
      }
      break;
    case "SUSPENDED":
      step = 7;
      body = <SuspendedStep />;
      break;
    default:
      step = 7;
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
      <StepHeading eyebrow="Step 4 of 7" title="How will you use CampusFlow?">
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
function VerificationFormStep({
  pathway,
  summary,
  onBack,
}: {
  pathway: Pathway;
  summary: Authenticated;
  onBack: () => void;
}) {
  const { refreshSession } = useWallet();
  const { toast } = useToast();
  /**
   * Once the server has saved the private details it returns the exact
   * RegisterStudent / RegisterStaff call. The same component then shows the
   * on-chain step, so the applicant doesn't lose their prepared transaction.
   */
  const [prepared, setPrepared] = useState<PreparedRegistration | null>(null);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);

  useEffect(() => {
    if (pathway !== "STAFF") return;
    let cancelled = false;
    fetchJson<{ departments?: DepartmentOption[] }>("/api/onboarding/verification")
      .then((res) => { if (!cancelled) setDepartments(res.departments ?? []); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [pathway]);

  async function submit(details: Record<string, unknown>): Promise<{ fields?: Record<string, string>; error?: string } | void> {
    const result = await prepareRegistration(pathway, details);
    if (result.status === "prepared") {
      setPrepared(result.prepared);
      toast({ tone: "success", title: "Details saved privately", description: "Next: register your wallet on the test network." });
      return;
    }
    if (result.status === "already-open") {
      // An application is already open (another tab, an earlier attempt).
      // Reload the session: the page resumes the same prepared registration.
      await refreshSession();
      return;
    }
    return { fields: result.fields, error: result.error };
  }

  if (prepared) return <RegistrationStep initial={prepared} summary={summary} />;

  return (
    <div>
      <StepHeading eyebrow="Step 5 of 7" title={pathway === "STUDENT" ? "Student verification" : "Staff verification"}>
        {pathway === "STUDENT"
          ? "The registry compares these details with its records. They're stored privately and never written to the blockchain."
          : "An administrator checks these details before granting a staff role. They're stored privately and never written to the blockchain."}
      </StepHeading>
      <p className="mt-3 rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm text-ink-secondary">
        Your role is never chosen here. A student or staff role is granted only by an authorised institutional reviewer.
      </p>
      <div className="mt-6">
        {pathway === "STUDENT" ? <StudentVerificationForm onSubmit={submit} onBack={onBack} /> : <StaffVerificationForm onSubmit={submit} onBack={onBack} departments={departments} />}
      </div>
    </div>
  );
}

// ── Step 5b: pending ────────────────────────────────────────────────────────
interface WithdrawCall { pkgPath: string; func: string; args: string[]; caller: string }

function PendingStep({ summary }: { summary: Authenticated }) {
  const { refreshSession, doContract } = useWallet();
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [withdrawing, setWithdrawing] = useState<"offchain" | "signing" | "confirming" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = summary.onboarding.open;
  const staff = open?.kind === "STAFF";
  const infoRequested = open?.status === "INFO_REQUESTED";
  const chainRegistered = Boolean(open?.chainRegistered);

  async function check() {
    setChecking(true);
    const next = await refreshSession();
    setChecking(false);
    if (next?.authenticated && next.accessState === "PENDING_VERIFICATION") {
      toast({ tone: "info", title: "Still under review", description: "No decision has been recorded yet." });
    }
  }

  /**
   * Withdraws the open application. Before an on-chain registration the
   * private application is simply withdrawn. After it, the realm's
   * WithdrawRegistration must be signed in Adena and confirmed from realm
   * state before the private record is closed (Prompt 04 transaction rules).
   */
  async function withdraw() {
    setError(null);
    if (!chainRegistered) {
      setWithdrawing("offchain");
      try {
        await fetchJson("/api/onboarding/verification", { method: "DELETE" });
        setConfirmWithdraw(false);
        toast({ tone: "info", title: "Request withdrawn" });
        await refreshSession();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't withdraw the request.");
      } finally {
        setWithdrawing(null);
      }
      return;
    }
    try {
      setWithdrawing("signing");
      const prep = await fetchJson<{ call: WithdrawCall; gasPrice: { amount: number; denom: string; gas: number } | null }>(
        "/api/onboarding/verification/withdrawal",
        { method: "POST", body: { step: "prepare" } },
      );
      // Lazy import keeps the fee engine out of the initial onboarding chunk.
      const { feeFor, signableFee } = await import("@/lib/wallet/fee");
      const fee = feeFor("WithdrawRegistration", prep.gasPrice);
      const signable = signableFee(fee);
      if (!signable.ok) {
        setWithdrawing(null);
        setError(signable.message);
        return;
      }
      setConfirmWithdraw(false);
      const outcome = await doContract({
        caller: prep.call.caller, pkgPath: prep.call.pkgPath, func: prep.call.func, args: prep.call.args,
        gasFee: signable.gasFee, gasWanted: signable.gasWanted,
      });
      if (!outcome.ok) {
        setWithdrawing(null);
        setError(outcome.reason === "rejected" ? "You declined the withdrawal in Adena. Nothing changed." : outcome.message ?? "The withdrawal wasn't sent.");
        return;
      }
      setWithdrawing("confirming");
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          await fetchJson("/api/onboarding/verification/withdrawal", {
            method: "POST", body: { step: "confirm", txHash: outcome.hash ?? undefined },
          });
          toast({ tone: "info", title: "Request withdrawn" });
          setWithdrawing(null);
          await refreshSession();
          return;
        } catch (e) {
          if (e instanceof ApiRequestError && (e.code === "CHAIN_STATE_MISMATCH" || e.code === "CHAIN_UNAVAILABLE")) {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          throw e;
        }
      }
      setWithdrawing(null);
      setError("The withdrawal was sent but the realm hasn't confirmed it yet. Check status in a moment.");
    } catch (e) {
      setWithdrawing(null);
      setError(e instanceof Error ? e.message : "Couldn't withdraw the request.");
    }
  }

  const submitted = open ? new Date(open.createdAt) : null;
  const busy = withdrawing !== null;

  return (
    <div>
      <div className="grid size-12 place-items-center rounded-full bg-pending-soft text-pending">
        <Clock3 className="size-5" aria-hidden />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone="success" dot>Registered on chain</Badge>
        {infoRequested
          ? <Badge tone="info" dot>Information requested</Badge>
          : <Badge tone="pending" dot>Pending institutional verification</Badge>}
      </div>
      <StepHeading
        eyebrow="Step 7 of 7"
        title={infoRequested ? "Your reviewer needs more information" : staff ? "Staff verification pending" : "Pending institutional verification"}
      >
        {infoRequested
          ? "Your application is still open. Read the reviewer's note below and respond with correct details to continue."
          : staff
            ? "Your wallet is registered on chain. An administrator will now confirm your role and department. Until they do, your wallet can't open the student or staff portal."
            : "Your wallet is registered on chain. Your institution now has to verify your enrolment. You'll be able to open the student portal once they approve."}
      </StepHeading>

      {infoRequested && open?.reviewerNote && (
        <Alert tone="info" title="Message from your reviewer" className="mt-5">
          {open.reviewerNote}
        </Alert>
      )}

      <Alert tone="info" title="Registration and verification are separate" className="mt-5">
        Registering on chain proves your wallet exists and records your application. It does not, on its own, make you a
        verified student or give staff access — an authorised reviewer at your institution makes that decision.
      </Alert>

      <dl className="mt-6 divide-y divide-line rounded-xl border border-line bg-surface text-sm shadow-xs">
        <Row term="Pathway" value={staff ? "Staff member" : "Student"} />
        <Row term="Submitted" value={submitted ? submitted.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"} />
        <Row term="On-chain registration" value={<span className="font-medium text-success">Confirmed</span>} />
        <Row term="Institutional decision" value={<span className={infoRequested ? "font-medium text-info" : "font-medium text-pending"}>{infoRequested ? "Information requested" : "Awaiting review"}</span>} />
      </dl>

      <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
        <Button size="lg" variant="secondary" onClick={check} loading={checking} leadingIcon={<RefreshCw className="size-4" />} className="sm:flex-1">
          Check status
        </Button>
        <Button size="lg" variant="ghost" onClick={() => setConfirmWithdraw(true)} leadingIcon={<Undo2 className="size-4" />} disabled={busy}>
          Withdraw request
        </Button>
      </div>

      <Dialog
        open={confirmWithdraw}
        onClose={() => !busy && setConfirmWithdraw(false)}
        title="Withdraw your verification request?"
        description={chainRegistered
          ? "This application is registered on chain. Withdrawing asks your wallet to sign WithdrawRegistration; the application closes once the realm confirms it. You can submit a new application afterwards."
          : "The request is closed and nobody will review it. You can submit a new one afterwards."}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmWithdraw(false)} disabled={busy}>Keep request</Button>
            <Button variant="danger" onClick={() => void withdraw()} loading={busy}>
              {chainRegistered ? "Withdraw on chain" : "Withdraw"}
            </Button>
          </>
        }
      >
        {error && <Alert tone="danger" title="Couldn't withdraw" live>{error}</Alert>}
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
      <StepHeading eyebrow="Step 7 of 7" title="Access granted">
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
