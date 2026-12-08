import { Suspense, type ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { PortalGate } from "@/components/auth/portal-gate";
import type { Portal } from "@/lib/auth/access";

/**
 * Layout frame for an authenticated portal. The static frame (header) is
 * prerendered; everything inside the gate is request-time and only rendered
 * once the session has been authorised for this portal.
 */
export function PortalShell({
  portal,
  label,
  children,
}: {
  portal: Exclude<Portal, "suspended">;
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-6">
          <Logo />
          <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">{label}</span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
        <Suspense fallback={<PortalSkeleton />}>
          <PortalGate portal={portal}>{children}</PortalGate>
        </Suspense>
      </main>
    </>
  );
}

function PortalSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Checking your session">
      <div className="h-8 w-64 animate-pulse rounded-lg bg-border" />
      <div className="h-32 animate-pulse rounded-2xl bg-border" />
    </div>
  );
}
