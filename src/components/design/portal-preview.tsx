import { AdminDashboard } from "@/components/dashboard/admin-dashboard";
import { StaffDashboard } from "@/components/dashboard/staff-dashboard";
import { StudentDashboard } from "@/components/dashboard/student-dashboard";
import { PortalChrome } from "@/components/navigation/portal-chrome";
import type { PortalKind } from "@/components/navigation/portal-nav";
import { WalletAvatar } from "@/components/wallet/wallet-avatar";
import { shortenAddress } from "@/lib/wallet/address";
import { SAMPLE_ADDRESS, SAMPLE_ADMIN, SAMPLE_STAFF, SAMPLE_STUDENT } from "./sample-data";

/** Design gallery only: a portal frame with labelled sample data. No session, no access. */
export function PortalPreview({ portal }: { portal: PortalKind }) {
  const account = (
    <span className="flex h-10 items-center gap-2 rounded-full border border-line bg-surface pr-3 pl-1 shadow-xs">
      <WalletAvatar address={SAMPLE_ADDRESS} className="size-8" />
      <span className="hidden font-mono text-sm sm:inline">{shortenAddress(SAMPLE_ADDRESS, 4)}</span>
    </span>
  );
  return (
    <PortalChrome portal={portal} preview={{ path: `/${portal}`, account }}>
      {portal === "student" && <StudentDashboard data={SAMPLE_STUDENT} />}
      {portal === "staff" && <StaffDashboard data={SAMPLE_STAFF} />}
      {portal === "admin" && <AdminDashboard data={SAMPLE_ADMIN} />}
    </PortalChrome>
  );
}
