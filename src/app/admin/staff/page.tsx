import type { Metadata } from "next";
import { StaffGovernance } from "@/components/admin/staff-governance";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { can } from "@/lib/auth/access";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Staff & roles" };
export const instant = false;

export default async function AdminStaffPage() {
  const principal = await portalPrincipal("admin");
  if (!principal || !can(principal.accessState, "staff:grant")) return null;

  const store = getIdentityStore();
  const loaded = await Promise.all([store.adminAccounts(300), store.listDepartments()]).then(
    ([accounts, departments]) => ({ ok: true as const, accounts, departments }),
    () => ({ ok: false as const }),
  );

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Staff & roles"
        description="Wallet accounts, their on-chain role and standing, and the governance actions the realm supports (grant, revoke, suspend, reactivate)."
      />
      {!loaded.ok ? (
        <Alert tone="danger" title="Couldn't load accounts">The identity service didn&apos;t respond. Reload to try again.</Alert>
      ) : (
        <StaffGovernance
          accounts={loaded.accounts}
          departments={loaded.departments.map((d) => ({ code: d.code, name: d.name, active: d.active }))}
          currentAddress={principal.address}
        />
      )}
    </>
  );
}
