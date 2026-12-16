import { PortalFrame } from "@/components/layout/portal-frame";

export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return <PortalFrame portal="student">{children}</PortalFrame>;
}
