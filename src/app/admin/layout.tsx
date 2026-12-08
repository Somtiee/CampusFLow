import { PortalShell } from "@/components/layout/portal-shell";

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <PortalShell portal="admin" label="Institution admin">
      {children}
    </PortalShell>
  );
}
