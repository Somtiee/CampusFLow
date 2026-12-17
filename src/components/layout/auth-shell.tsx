import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { OnboardingStepsBar, OnboardingStepsRail, type OnboardingStep } from "@/components/onboarding/onboarding-steps";
import { gnoNetwork } from "@/lib/config/network";

/**
 * Frame for sign-in and onboarding: a navy brand rail with the seven-step
 * journey on large screens, a compact progress bar on small ones.
 */
export function AuthShell({ step, children, aside }: { step: OnboardingStep; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col lg:grid lg:grid-cols-[minmax(320px,400px)_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-navy-900 px-8 py-8 text-white lg:flex">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full border border-white/[0.06]" />
        <div aria-hidden className="pointer-events-none absolute -top-10 -right-10 size-44 rounded-full border border-white/[0.06]" />
        <div>
          <Logo inverted />
          <p className="mt-10 max-w-xs font-display text-2xl leading-snug font-semibold">Your wallet is your university account.</p>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-navy-200">
            No password. Your institution verifies who you are, and your roles decide what you can open.
          </p>
          <div className="mt-10">
            <OnboardingStepsRail current={step} />
          </div>
        </div>
        <div className="mt-10 space-y-3 text-xs text-navy-200">
          {aside}
          <p className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-teal-300" aria-hidden />
            CampusFlow never asks for your seed phrase or password.
          </p>
          <p className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-teal-400" aria-hidden />
            {gnoNetwork.networkName} · <span className="font-mono">{gnoNetwork.chainId}</span>
          </p>
        </div>
      </aside>

      <div className="flex flex-1 flex-col bg-canvas">
        <header className="border-b border-line bg-surface px-4 py-3 sm:px-6 lg:hidden">
          <Logo />
          <div className="mt-3">
            <OnboardingStepsBar current={step} />
          </div>
        </header>
        <main id="main" className="flex flex-1 items-start justify-center px-4 py-8 sm:px-6 sm:py-12 lg:items-center lg:py-16">
          <div className="w-full max-w-lg">{children}</div>
        </main>
      </div>
    </div>
  );
}
