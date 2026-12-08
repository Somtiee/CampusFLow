import { PortalShell } from "@/components/layout/portal-shell";

export default function OnboardingLayout({ children }: LayoutProps<"/onboarding">) {
  return (
    <PortalShell portal="onboarding" label="Onboarding">
      {children}
    </PortalShell>
  );
}
