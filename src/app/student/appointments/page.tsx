import { CalendarClock } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Appointments" };

export default function StudentAppointmentsPage() {
  return (
    <FeaturePage
      title="Appointments"
      description="Book, reschedule or cancel time with an officer."
      icon={CalendarClock}
      pendingTitle="Appointment booking isn't open yet"
      pendingDescription="Offices will publish their available times here."
    />
  );
}
