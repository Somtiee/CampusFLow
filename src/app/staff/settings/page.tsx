import type { Metadata } from "next";
import { AccountSettings, accountSettingsData } from "@/components/settings/account-settings";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Settings" };

export default async function StaffSettingsPage() {
  const principal = await portalPrincipal("staff");
  if (!principal) return null;
  const departments = await getIdentityStore()
    .listDepartments()
    .then((all) => all.filter((d) => principal.departmentIds.includes(d.id)).map((d) => d.name))
    .catch(() => []);
  return <AccountSettings data={accountSettingsData(principal, departments)} />;
}
