import { ListOrdered } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Queue" };

export default function StudentQueuePage() {
  return (
    <FeaturePage
      title="Queue"
      description="Take a ticket for an office's service queue and see how many people are ahead of you."
      icon={ListOrdered}
      pendingTitle="Digital queues aren't open yet"
      pendingDescription="When offices open their queues, you'll be able to join from your phone and arrive when you're near the front."
    />
  );
}
