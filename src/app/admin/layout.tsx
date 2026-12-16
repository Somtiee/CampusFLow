import { PortalFrame } from "@/components/layout/portal-frame";

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <PortalFrame portal="admin">{children}</PortalFrame>;
}
