import { Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export const ONBOARDING_STEPS = [
  { n: 1, title: "Welcome", hint: "Install or open Adena" },
  { n: 2, title: "Connect wallet", hint: "Share your address" },
  { n: 3, title: "Establish identity", hint: "Sign a one-time message" },
  { n: 4, title: "Choose pathway", hint: "Student or staff" },
  { n: 5, title: "Your details", hint: "Private, off-chain" },
  { n: 6, title: "Register on chain", hint: "Sign your registration" },
  { n: 7, title: "Verification", hint: "Your institution approves" },
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]["n"];

/** Vertical stepper for the brand panel (large screens). */
export function OnboardingStepsRail({ current }: { current: OnboardingStep }) {
  return (
    <ol className="space-y-1" aria-label="Getting started">
      {ONBOARDING_STEPS.map((s) => {
        const done = s.n < current;
        const active = s.n === current;
        return (
          <li key={s.n} aria-current={active ? "step" : undefined} className={cn("flex gap-3 rounded-lg px-3 py-2.5", active && "bg-white/[0.07]")}>
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular",
                done && "bg-teal-400 text-navy-950",
                active && "bg-white text-navy-900",
                !done && !active && "border border-white/25 text-white/60",
              )}
            >
              {done ? <Check className="size-3.5" aria-hidden /> : s.n}
              {done && <span className="sr-only">Completed:</span>}
            </span>
            <span className="min-w-0">
              <span className={cn("block text-sm font-medium", active || done ? "text-white" : "text-white/60")}>{s.title}</span>
              <span className={cn("block text-xs", active ? "text-navy-200" : "text-white/40")}>{s.hint}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Compact progress for small screens. */
export function OnboardingStepsBar({ current }: { current: OnboardingStep }) {
  const step = ONBOARDING_STEPS[current - 1];
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-medium text-ink">{step.title}</span>
        <span className="text-ink-tertiary tabular">
          Step {current} of {ONBOARDING_STEPS.length}
        </span>
      </div>
      <div
        className="mt-2 grid grid-cols-7 gap-1"
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuemin={1}
        aria-valuemax={ONBOARDING_STEPS.length}
        aria-valuenow={current}
        aria-valuetext={`Step ${current} of ${ONBOARDING_STEPS.length}: ${step.title}`}
      >
        {ONBOARDING_STEPS.map((s) => (
          <span key={s.n} className={cn("h-1 rounded-full", s.n <= current ? "bg-teal-500" : "bg-gray-200")} />
        ))}
      </div>
    </div>
  );
}
