import type { Metadata } from "next";
import { StudentDashboard } from "@/components/dashboard/student-dashboard";
import { portalPrincipal } from "@/lib/auth/portal";
import { loadStudentDashboard } from "@/lib/dashboard/loaders";

export const metadata: Metadata = { title: "Home" };

export default async function StudentHomePage() {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  return <StudentDashboard data={await loadStudentDashboard(principal)} />;
}
