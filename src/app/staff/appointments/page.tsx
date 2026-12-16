import { CalendarClock } from "lucide-react";
import type { Metadata } from "next";
import { FeaturePage } from "@/components/layout/feature-page";

export const metadata: Metadata = { title: "Appointments" };

export default function StaffAppointmentsPage() {
  return (
    <FeaturePage
      title="Appointments"
      description="Your department's bookings and availability."
      icon={CalendarClock}
      pendingTitle="Appointment booking isn't open yet"
      pendingDescription="Set availability and see booked slots here."
    />
  );
}
