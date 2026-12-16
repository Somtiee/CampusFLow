import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import { Skeleton } from "@/components/ui/skeleton";
import { PORTAL_ACCESS } from "@/lib/auth/access";
import { toSessionSummary } from "@/lib/auth/principal";
import { getPrincipal } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Get verified" };

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <AuthShell step={4}>
          <div className="space-y-4" role="status" aria-label="Checking your session">
            <Skeleton className="h-7 w-1/2" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </AuthShell>
      }
    >
      <OnboardingGate />
    </Suspense>
  );
}

/**
 * Server gate: only wallets without institutional access may onboard.
 * Wallets that already hold a role (including administrators, who are
 * recognised from the role registry and never choose a pathway) go home.
 */
async function OnboardingGate() {
  const principal = await getPrincipal();
  if (!principal) redirect("/login?next=/onboarding");
  if (principal.accessState === "SUSPENDED") redirect("/suspended");
  const summary = toSessionSummary(principal);
  if (!summary.authenticated) redirect("/login?next=/onboarding");
  if (!PORTAL_ACCESS.onboarding.includes(principal.accessState)) redirect(summary.homePath);
  return <OnboardingFlow initial={summary} />;
}
