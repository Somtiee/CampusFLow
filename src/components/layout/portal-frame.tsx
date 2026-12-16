import { Suspense, type ReactNode } from "react";
import { PortalGate } from "@/components/auth/portal-gate";
import { PortalChrome } from "@/components/navigation/portal-chrome";
import type { PortalKind } from "@/components/navigation/portal-nav";
import { PageSkeleton } from "@/components/ui/skeleton";
import { WalletGuard } from "@/components/wallet/wallet-guard";

/**
 * Layout for an authenticated portal. The navigation frame is static and
 * prerendered; everything inside the gate is request-time and rendered only
 * once the server has authorised the session for this portal.
 */
export function PortalFrame({ portal, children }: { portal: PortalKind; children: ReactNode }) {
  return (
    <PortalChrome portal={portal}>
      <Suspense fallback={<PageSkeleton label="Checking your session" />}>
        <PortalGate portal={portal}>
          <WalletGuard>{children}</WalletGuard>
        </PortalGate>
      </Suspense>
    </PortalChrome>
  );
}
