import type { Metadata } from "next";
import { StaffDashboard } from "@/components/dashboard/staff-dashboard";
import { portalPrincipal } from "@/lib/auth/portal";
import { loadStaffDashboard } from "@/lib/dashboard/loaders";

export const metadata: Metadata = { title: "Staff overview" };

export default async function StaffHomePage() {
  const principal = await portalPrincipal("staff");
  if (!principal) return null;
  return <StaffDashboard data={await loadStaffDashboard(principal)} />;
}
