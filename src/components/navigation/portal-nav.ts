import {
  BarChart3,
  Bell,
  BriefcaseBusiness,
  ClipboardList,
  Building2,
  CalendarClock,
  FileStack,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  ListOrdered,
  Settings,
  UsersRound,
  UserCheck,
  type LucideIcon,
} from "lucide-react";

export type PortalKind = "student" | "staff" | "admin";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown in the student bottom bar on small screens. */
  mobile?: boolean;
}

export const PORTAL_LABELS: Record<PortalKind, string> = {
  student: "Student",
  staff: "Staff",
  admin: "Administration",
};

export const PORTAL_NAV: Record<PortalKind, { primary: NavItem[]; secondary: NavItem[] }> = {
  student: {
    primary: [
      { href: "/student", label: "Home", icon: LayoutDashboard, mobile: true },
      { href: "/student/services", label: "Services", icon: LayoutGrid, mobile: true },
      { href: "/student/requests", label: "Requests", icon: FileStack, mobile: true },
      { href: "/student/queue", label: "Queue", icon: ListOrdered, mobile: true },
      { href: "/student/appointments", label: "Appointments", icon: CalendarClock, mobile: true },
    ],
    secondary: [
      { href: "/student/notifications", label: "Notifications", icon: Bell },
      { href: "/student/settings", label: "Settings", icon: Settings },
    ],
  },
  staff: {
    primary: [
      { href: "/staff", label: "Overview", icon: LayoutDashboard },
      { href: "/staff/requests", label: "Requests", icon: Inbox },
      { href: "/staff/assignments", label: "Assignments", icon: ClipboardList },
      { href: "/staff/queue", label: "Queue", icon: ListOrdered },
      { href: "/staff/appointments", label: "Appointments", icon: CalendarClock },
    ],
    secondary: [
      { href: "/staff/notifications", label: "Notifications", icon: Bell },
      { href: "/staff/settings", label: "Settings", icon: Settings },
    ],
  },
  admin: {
    primary: [
      { href: "/admin", label: "Overview", icon: LayoutDashboard },
      { href: "/admin/verifications", label: "Student reviews", icon: UserCheck },
      { href: "/admin/applications", label: "Staff access", icon: ClipboardList },
      { href: "/admin/departments", label: "Departments", icon: Building2 },
      { href: "/admin/services", label: "Services", icon: LayoutGrid },
      { href: "/admin/staff", label: "Staff & roles", icon: UsersRound },
      { href: "/staff/requests", label: "Operations", icon: BriefcaseBusiness },
      { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
    ],
    secondary: [{ href: "/admin/settings", label: "Settings", icon: Settings }],
  },
};

export function isActive(pathname: string, href: string, root: string): boolean {
  return href === root ? pathname === root : pathname === href || pathname.startsWith(`${href}/`);
}
