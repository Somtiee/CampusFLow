import type { Metadata } from "next";
import { AdminDashboard } from "@/components/dashboard/admin-dashboard";
import { portalPrincipal } from "@/lib/auth/portal";
import { loadAdminDashboard } from "@/lib/dashboard/loaders";

export const metadata: Metadata = { title: "Administration" };

export default async function AdminHomePage() {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  return <AdminDashboard data={await loadAdminDashboard(principal)} />;
}
