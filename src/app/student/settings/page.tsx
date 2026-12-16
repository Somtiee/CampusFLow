import type { Metadata } from "next";
import { AccountSettings, accountSettingsData } from "@/components/settings/account-settings";
import { portalPrincipal } from "@/lib/auth/portal";

export const metadata: Metadata = { title: "Settings" };

export default async function StudentSettingsPage() {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  return <AccountSettings data={accountSettingsData(principal)} />;
}
