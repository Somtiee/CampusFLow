import { PortalFrame } from "@/components/layout/portal-frame";

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return <PortalFrame portal="staff">{children}</PortalFrame>;
}
