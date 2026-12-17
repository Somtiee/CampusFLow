import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Access requests" };

/** One reviewer console: access requests are the staff applications page. */
export default function AdminAccessRequestsPage() {
  redirect("/admin/applications");
}
