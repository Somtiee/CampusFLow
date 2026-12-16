import { BarChart3 } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Analytics" };

export default function AdminAnalyticsPage() {
  return (
    <FeaturePage
      title="Analytics"
      description="Volumes, turnaround and service-level compliance across the institution."
      icon={BarChart3}
      pendingTitle="Analytics need request data"
      pendingDescription="Charts appear once requests, queues and appointments are recorded. Identity figures are on the overview page."
    />
  );
}
