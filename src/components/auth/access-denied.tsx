import { ShieldAlert } from "lucide-react";
import { StatePanel } from "@/components/feedback/error-state";
import { ButtonLink } from "@/components/ui/button";

/** State O: signed in, but this wallet's access state doesn't open this portal. */
export function AccessDenied({ portalName, stateLabel, homePath }: { portalName: string; stateLabel: string; homePath: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface shadow-xs">
      <StatePanel
        icon={ShieldAlert}
        tone="danger"
        eyebrow="Access denied"
        title={`Your wallet can't open the ${portalName}`}
        actions={
          <ButtonLink href={homePath} size="lg">
            Go to your portal
          </ButtonLink>
        }
      >
        This wallet is signed in as <span className="font-medium text-ink">{stateLabel}</span>. Access to each portal comes from
        roles your institution grants; it can&apos;t be changed from here.
      </StatePanel>
    </div>
  );
}
