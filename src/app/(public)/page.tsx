import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  CalendarClock,
  ClipboardCheck,
  EyeOff,
  FileCheck2,
  FileText,
  Fingerprint,
  GraduationCap,
  Hash,
  KeyRound,
  Layers3,
  ListOrdered,
  ScrollText,
  ShieldCheck,
  Timer,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { ProductPreview } from "@/components/brand/product-preview";

export default function LandingPage() {
  return (
    <>
      <Hero />
      <Benefits />
      <StudentServices />
      <StaffCapabilities />
      <HowItWorks />
      <Transparency />
      <FinalCta />
    </>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-line bg-surface">
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-gray-100)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-gray-100)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pt-14 pb-16 sm:px-6 md:pt-20 lg:grid-cols-[1.05fr_1fr] lg:gap-10 lg:pb-24">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink-secondary shadow-xs">
            <span className="size-1.5 rounded-full bg-teal-500" aria-hidden />
            University services on Gno.land
          </p>
          <h1 className="mt-6 max-w-xl font-display text-[2.25rem] leading-[1.1] font-semibold tracking-tight text-navy-900 dark:text-ink sm:text-5xl">
            University services, without the queues.
          </h1>
          <p className="mt-5 max-w-lg text-[1.0625rem] leading-relaxed text-ink-secondary">
            Request transcripts, letters and clearances, join service queues and book appointments from one place.
            Your Adena wallet is your account, and every decision on your request leaves a record you can check.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/login" size="lg" trailingIcon={<ArrowRight className="size-4" />}>
              Sign in with Adena
            </ButtonLink>
            <ButtonLink href="#how-it-works" size="lg" variant="secondary">
              How wallet sign-in works
            </ButtonLink>
          </div>
          <dl className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-line pt-6 text-sm">
            <HeroFact term="Passwords" value="None" />
            <HeroFact term="Personal data on-chain" value="None" />
            <HeroFact term="Sign-in cost" value="Free" />
          </dl>
        </div>
        <ProductPreview />
      </div>
    </section>
  );
}

function HeroFact({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-tertiary">{term}</dt>
      <dd className="mt-1 font-semibold text-navy-900 dark:text-ink">{value}</dd>
    </div>
  );
}

function Section({
  id,
  eyebrow,
  title,
  intro,
  children,
  muted = false,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <section id={id} className={muted ? "scroll-mt-16 border-y border-line bg-surface" : "scroll-mt-16"}>
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-teal-700 dark:text-teal-300">{eyebrow}</p>
          <h2 className="mt-2 font-display text-[1.75rem] leading-tight font-semibold tracking-tight text-navy-900 dark:text-ink sm:text-[2rem]">
            {title}
          </h2>
          {intro && <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-secondary">{intro}</p>}
        </div>
        <div className="mt-10 md:mt-12">{children}</div>
      </div>
    </section>
  );
}

function Feature({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5 shadow-xs">
      <div className="grid size-10 place-items-center rounded-lg bg-navy-50 text-navy-800 dark:bg-white/5 dark:text-ink">
        <Icon className="size-5" aria-hidden />
      </div>
      <h3 className="mt-4 font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">{children}</p>
    </div>
  );
}

function Benefits() {
  return (
    <Section
      eyebrow="Why CampusFlow"
      title="One place for every request, with a clear answer at every step"
      intro="Students stop chasing offices. Staff stop chasing paperwork. Administrators see where work is waiting before it becomes a complaint."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Feature icon={Layers3} title="One front door">
          Transcripts, letters, clearances and verifications all start from the same catalogue.
        </Feature>
        <Feature icon={Timer} title="Visible progress">
          Every request shows its current stage, who holds it and how long the office says it should take.
        </Feature>
        <Feature icon={KeyRound} title="No passwords">
          You sign in by approving a free message in Adena. There is no password to reuse or reset.
        </Feature>
        <Feature icon={ShieldCheck} title="Checkable decisions">
          Approvals and issued documents leave a tamper-evident record anyone you share it with can verify.
        </Feature>
      </div>
    </Section>
  );
}

const studentServices: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: ScrollText, title: "Transcripts", body: "Request official transcripts and follow them from submission to issue." },
  { icon: FileText, title: "Letters", body: "Enrolment, attestation and recommendation letters from the right office." },
  { icon: ClipboardCheck, title: "Clearance", body: "Final-year and departmental clearance without walking between offices." },
  { icon: BadgeCheck, title: "Document verification", body: "Get documents checked once and share a verifiable result." },
  { icon: ListOrdered, title: "Service queues", body: "Take a ticket from your phone and arrive when you're close to the front." },
  { icon: CalendarClock, title: "Appointments", body: "Book time with an officer instead of waiting outside the door." },
];

function StudentServices() {
  return (
    <Section
      id="services"
      muted
      eyebrow="For students"
      title="The services you actually queue for"
      intro="Each service lists what it needs, which office handles it and how long it usually takes, before you submit anything."
    >
      <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
        {studentServices.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex gap-4 bg-surface p-5">
            <Icon className="mt-0.5 size-5 shrink-0 text-teal-600 dark:text-teal-300" aria-hidden />
            <div>
              <h3 className="font-semibold text-ink">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-ink-secondary">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function StaffCapabilities() {
  return (
    <Section
      id="staff"
      eyebrow="For staff and administrators"
      title="Run the office from a work queue, not an inbox"
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <RoleCard
          icon={FileCheck2}
          role="Service officers"
          points={["A single queue of assigned and unclaimed requests", "Review documents and record decisions with a reason", "Call the next ticket from today's service queue"]}
        />
        <RoleCard
          icon={UsersRound}
          role="Department administrators"
          points={["Assign work and balance load across officers", "Watch overdue requests against the department's targets", "Review student verification requests"]}
        />
        <RoleCard
          icon={BarChart3}
          role="Institution administrators"
          points={["Configure departments, services and staff roles", "Track service levels across the institution", "Read the audit trail of every privileged action"]}
        />
      </div>
      <p className="mt-6 text-sm text-ink-tertiary">
        Staff roles are granted by an administrator, never self-selected. Every grant is recorded.
      </p>
    </Section>
  );
}

function RoleCard({ icon: Icon, role, points }: { icon: LucideIcon; role: string; points: string[] }) {
  return (
    <div className="flex flex-col rounded-xl border border-line bg-surface p-6 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300">
          <Icon className="size-5" aria-hidden />
        </div>
        <h3 className="font-semibold text-ink">{role}</h3>
      </div>
      <ul className="mt-5 space-y-3 text-sm text-ink-secondary">
        {points.map((p) => (
          <li key={p} className="flex gap-2.5">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-navy-400 dark:bg-ink-tertiary" aria-hidden />
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

const steps: { title: string; body: string }[] = [
  { title: "Connect Adena", body: "Your wallet shares its public address with CampusFlow. Nothing is signed yet, and your keys never leave Adena." },
  { title: "Sign a one-time message", body: "CampusFlow sends a single-use message naming this site and the network. Signing it is free and is not a transaction." },
  { title: "Server verifies the signature", body: "The signature is checked on the server against your address before any session exists. A copied address alone gets nobody in." },
  { title: "Your role decides your portal", body: "New wallets ask to be verified as a student or staff member. The university approves; you can't grant yourself access." },
];

function HowItWorks() {
  return (
    <Section
      id="how-it-works"
      muted
      eyebrow="Wallet verification"
      title="How signing in with a wallet works"
      intro="Your Adena wallet replaces the username and password. Here is exactly what happens when you sign in."
    >
      <ol className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="relative">
            <div className="flex items-center gap-3">
              <span className="grid size-8 place-items-center rounded-full bg-navy-900 text-sm font-semibold text-white tabular dark:bg-teal-500">{i + 1}</span>
              {i < steps.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-line-strong lg:block" />}
            </div>
            <h3 className="mt-4 font-semibold text-ink">{s.title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">{s.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Transparency() {
  return (
    <Section
      id="transparency"
      eyebrow="Blockchain transparency"
      title="Public where it proves something. Private where it's personal."
      intro="CampusFlow records the facts that need to be checkable on Gno.land, and keeps everything about you as a person off-chain."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Hash className="size-4 text-teal-600 dark:text-teal-300" aria-hidden /> Recorded on-chain
          </div>
          <ul className="mt-4 space-y-2.5 text-sm text-ink-secondary">
            <li>Which wallets hold staff and administrator roles</li>
            <li>Request status changes and who made them</li>
            <li>Fingerprints (hashes) of issued documents, so copies can be verified</li>
          </ul>
        </div>
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <EyeOff className="size-4 text-navy-600 dark:text-ink-secondary" aria-hidden /> Never on-chain
          </div>
          <ul className="mt-4 space-y-2.5 text-sm text-ink-secondary">
            <li>Your name, student number, email or phone</li>
            <li>Uploaded documents or links to them</li>
            <li>Notes and reasons that identify you</li>
          </ul>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-4 rounded-xl border border-line bg-navy-900 p-6 text-white sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-3">
          <Fingerprint className="mt-0.5 size-5 shrink-0 text-teal-300" aria-hidden />
          <p className="text-sm leading-relaxed text-navy-100">
            Received a CampusFlow document? Check its reference against the public record without signing in.
          </p>
        </div>
        <ButtonLink href="/verify" variant="secondary" className="shrink-0 border-transparent">
          Verify a record
        </ButtonLink>
      </div>
    </Section>
  );
}

function FinalCta() {
  return (
    <section className="border-t border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-4 py-16 sm:px-6 md:flex-row md:items-center md:justify-between md:py-20">
        <div className="flex gap-4">
          <GraduationCap className="mt-1 size-6 shrink-0 text-teal-600" aria-hidden />
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-navy-900 dark:text-ink">Ready when you are</h2>
            <p className="mt-1.5 max-w-lg text-ink-secondary">
              Install Adena, connect, and ask to be verified. Your university confirms who you are; CampusFlow does the rest.
            </p>
          </div>
        </div>
        <ButtonLink href="/login" size="lg" trailingIcon={<ArrowRight className="size-4" />} className="w-full md:w-auto">
          Get started
        </ButtonLink>
      </div>
    </section>
  );
}
