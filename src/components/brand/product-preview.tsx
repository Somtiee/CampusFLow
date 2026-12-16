import { Check, CircleDot, Clock3 } from "lucide-react";
import { LogoMark } from "./logo";

/**
 * Marketing illustration of a request's lifecycle. Static, decorative and
 * labelled as an illustration: it is not data and claims no on-chain state.
 */
export function ProductPreview() {
  return (
    <figure className="relative mx-auto w-full max-w-md lg:max-w-none">
      <div aria-hidden className="rounded-2xl border border-line bg-surface p-2 shadow-lg">
        <div className="rounded-xl border border-line bg-canvas">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-navy-900 dark:text-ink">
              <LogoMark className="size-6" /> Transcript request
            </div>
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-pending-soft px-2.5 text-xs font-medium text-pending ring-1 ring-pending-line ring-inset">
              <span className="size-1.5 rounded-full bg-pending" /> In review
            </span>
          </div>
          <div className="grid gap-4 p-4 sm:grid-cols-[1fr_0.9fr]">
            <ol className="space-y-0">
              <Step done title="Submitted" meta="Registry · Mon 09:12" />
              <Step done title="Documents checked" meta="Officer A. · Mon 14:40" />
              <Step current title="Registrar approval" meta="Expected within 2 working days" />
              <Step title="Issued" meta="Verifiable reference" last />
            </ol>
            <div className="space-y-3">
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="text-2xs font-medium tracking-wide text-ink-tertiary uppercase">Queue · Bursary</p>
                <p className="mt-1 text-2xl font-semibold text-navy-900 dark:text-ink tabular">B-042</p>
                <p className="mt-0.5 text-xs text-ink-secondary">4 ahead of you</p>
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
                  <div className="h-full w-3/4 rounded-full bg-teal-500" />
                </div>
              </div>
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="text-2xs font-medium tracking-wide text-ink-tertiary uppercase">Next appointment</p>
                <p className="mt-1 text-sm font-medium text-ink">Thu, 10:30</p>
                <p className="text-xs text-ink-secondary">Student Affairs</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-ink-tertiary">Illustration of a request in progress</figcaption>
    </figure>
  );
}

function Step({ title, meta, done, current, last }: { title: string; meta: string; done?: boolean; current?: boolean; last?: boolean }) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!last && <span className="absolute top-6 left-[11px] h-[calc(100%-1.25rem)] w-px bg-line-strong" />}
      <span
        className={
          done
            ? "relative grid size-6 shrink-0 place-items-center rounded-full bg-teal-600 text-white dark:bg-teal-500"
            : current
              ? "relative grid size-6 shrink-0 place-items-center rounded-full bg-pending-soft text-pending ring-1 ring-pending-line"
              : "relative grid size-6 shrink-0 place-items-center rounded-full bg-surface text-gray-400 ring-1 ring-line-strong dark:text-ink-tertiary"
        }
      >
        {done ? <Check className="size-3.5" /> : current ? <Clock3 className="size-3.5" /> : <CircleDot className="size-3.5" />}
      </span>
      <div className="min-w-0">
        <p className={current || done ? "text-sm font-medium text-ink" : "text-sm text-ink-tertiary"}>{title}</p>
        <p className="truncate text-xs text-ink-tertiary">{meta}</p>
      </div>
    </li>
  );
}
