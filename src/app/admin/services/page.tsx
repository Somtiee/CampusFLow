import type { Metadata } from "next";
import { ServicesManager } from "@/components/admin/services-manager";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { can } from "@/lib/auth/access";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Services" };
export const instant = false;

export default async function AdminServicesPage() {
  const principal = await portalPrincipal("admin");
  if (!principal || !can(principal.accessState, "services:configure")) return null;
  const store = getIdentityStore();
  const loaded = await Promise.all([
    store.adminServices(), store.adminServiceCategories(), store.adminDepartments(),
  ]).then(
    ([services, categories, departments]) => ({ ok: true as const, services, categories, departments }),
    () => ({ ok: false as const }),
  );

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title="Services"
        description="The catalogue students choose from: owning department, requirements, eligibility and availability. Creation and activation are recorded on the realm (CreateService, SetServiceActive)."
      />
      {!loaded.ok ? (
        <Alert tone="danger" title="Couldn't load the service catalogue">The identity service didn&apos;t respond. Reload to try again.</Alert>
      ) : (
        <ServicesManager
          services={loaded.services}
          categories={loaded.categories}
          departments={loaded.departments.map((d) => ({ code: d.code, name: d.name, active: d.active }))}
        />
      )}
    </>
  );
}
