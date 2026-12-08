import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  ClipboardCheck,
  FileText,
  GraduationCap,
  ListOrdered,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { SiteHeader } from "@/components/layout/site-header";
import { Reveal } from "@/components/motion/reveal";

const modules = [
  { icon: FileText, title: "Transcript requests", body: "Request, track and collect official transcripts." },
  { icon: GraduationCap, title: "Enrollment verification", body: "Verifiable proof of enrollment, issued by authorised staff." },
  { icon: ClipboardCheck, title: "Student clearance", body: "Multi-department clearance with a clear status at every step." },
  { icon: ListOrdered, title: "Digital queues", body: "Take a ticket remotely and arrive when it's your turn." },
  { icon: CalendarClock, title: "Appointments", body: "Book time with the right office instead of waiting in line." },
  { icon: ShieldCheck, title: "Verifiable audit trail", body: "Every status change anchored on Gno.land; personal data stays private." },
];

const principles = [
  {
    title: "Your wallet is your identity",
    body: "Sign in with Adena. No passwords to leak, no shared accounts. Signing in is a signature, never a transaction.",
  },
  {
    title: "Verified by your institution",
    body: "A wallet alone proves nothing about who you are. Authorised staff verify every student and staff account.",
  },
  {
    title: "Private by design",
    body: "Names, student numbers and documents never touch the blockchain. Only salted commitments are anchored on-chain.",
  },
];

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-6 pt-20 pb-16">
          <Reveal>
            <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
              Built on Gno.land
            </p>
            <h1 className="mt-6 max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
              University services, without the queues.
            </h1>
            <p className="mt-6 max-w-2xl text-lg text-muted">
              CampusFlow connects students, service officers and administrators through transparent,
              trackable and accountable workflows, with a tamper-evident record of every decision.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link
                href="/connect"
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-5 py-3 font-medium text-brand-foreground transition hover:opacity-90"
              >
                <Wallet className="size-4" aria-hidden />
                Connect your wallet
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-5 py-3 font-medium transition hover:bg-brand-soft"
              >
                How it works
                <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
          </Reveal>
        </section>

        <section className="mx-auto max-w-6xl px-6 pb-20">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {modules.map(({ icon: Icon, title, body }, i) => (
              <Reveal key={title} delay={0.05 * i}>
                <article className="h-full rounded-2xl border border-border bg-surface p-6">
                  <Icon className="size-5 text-brand" aria-hidden />
                  <h2 className="mt-4 font-semibold">{title}</h2>
                  <p className="mt-2 text-sm text-muted">{body}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </section>

        <section id="how-it-works" className="border-t border-border bg-surface">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 md:grid-cols-3">
            {principles.map(({ title, body }) => (
              <div key={title}>
                <h2 className="font-semibold">{title}</h2>
                <p className="mt-2 text-sm text-muted">{body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto max-w-6xl px-6 py-8 text-sm text-muted">
          CampusFlow — University services, without the queues.
        </div>
      </footer>
    </>
  );
}
