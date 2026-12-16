import { ShieldOff } from "lucide-react";
import type { Metadata } from "next";
import { StatePanel } from "@/components/feedback/error-state";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Access suspended", robots: { index: false } };

/**
 * Public, static explanation page. It reveals nothing about any account:
 * the server sends suspended sessions here, but anyone can open it.
 */
export default function SuspendedPage() {
  return (
    <StatePanel
      icon={ShieldOff}
      tone="danger"
      eyebrow="Access"
      title="Access for this wallet is suspended"
      className="py-20"
      actions={
        <ButtonLink href="/" variant="secondary" size="lg">
          Back to home
        </ButtonLink>
      }
    >
      Your institution has suspended CampusFlow access for this wallet. Contact the registry or student services office if
      you believe this is a mistake.
    </StatePanel>
  );
}
