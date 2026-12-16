import { ListOrdered } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Queue" };

export default function StaffQueuePage() {
  return (
    <FeaturePage
      title="Today's queue"
      description="Call the next ticket, mark no-shows and see who is waiting."
      icon={ListOrdered}
      pendingTitle="Service queues aren't open yet"
      pendingDescription="Queue operation for your desk will appear here."
    />
  );
}
