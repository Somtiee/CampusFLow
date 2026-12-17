import type { Metadata } from "next";
import { DepartmentsManager } from "@/components/admin/departments-manager";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { can } from "@/lib/auth/access";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Departments" };
export const instant = false;

export default async function AdminDepartmentsPage() {
  const principal = await portalPrincipal("admin");
  if (!principal || !can(principal.accessState, "departments:manage")) return null;

  const departments = await getIdentityStore().adminDepartments().then(
    (rows) => ({ ok: true as const, rows }),
    () => ({ ok: false as const }),
  );

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Departments"
        description="Offices that own services and employ service officers. Created and activated on the CampusFlow realm (CreateDepartment, SetDepartmentActive)."
      />
      {!departments.ok ? (
        <Alert tone="danger" title="Couldn't load departments">The identity service didn&apos;t respond. Reload to try again.</Alert>
      ) : (
        <DepartmentsManager departments={departments.rows} />
      )}
    </>
  );
}
