import { LayoutGrid } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Services" };

export default function AdminServicesPage() {
  return (
    <FeaturePage
      title="Services"
      description="The catalogue students choose from: requirements, owning department and target turnaround."
      icon={LayoutGrid}
      pendingTitle="Service configuration isn't available yet"
      pendingDescription="Define services, required documents and service-level targets here once the request engine is built."
    />
  );
}
