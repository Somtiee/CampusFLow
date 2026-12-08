import { PortalShell } from "@/components/layout/portal-shell";

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return (
    <PortalShell portal="staff" label="Staff">
      {children}
    </PortalShell>
  );
}
