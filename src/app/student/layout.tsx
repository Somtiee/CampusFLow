import { PortalShell } from "@/components/layout/portal-shell";

export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <PortalShell portal="student" label="Student">
      {children}
    </PortalShell>
  );
}
