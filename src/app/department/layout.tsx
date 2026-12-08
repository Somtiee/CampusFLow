import { PortalShell } from "@/components/layout/portal-shell";

export default function DepartmentLayout({ children }: LayoutProps<"/department">) {
  return (
    <PortalShell portal="department" label="Department">
      {children}
    </PortalShell>
  );
}
