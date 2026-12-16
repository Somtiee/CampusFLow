import { Building2 } from "lucide-react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { DataTable } from "@/components/tables/data-table";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { can } from "@/lib/auth/access";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Departments" };

export default async function AdminDepartmentsPage() {
  const principal = await portalPrincipal("admin");
  if (!principal || !can(principal.accessState, "departments:manage")) return null;

  const store = getIdentityStore();
  const result = await Promise.all([store.listDepartments(), store.listStaff(500)]).then(
    ([departments, staff]) => ({ ok: true as const, departments, staff }),
    () => ({ ok: false as const }),
  );

  return (
    <>
      <PageHeader title="Departments" description="Offices that own services and employ service officers." />
      {!result.ok ? (
        <Alert tone="danger" title="Couldn't load departments">
          The identity service didn&apos;t respond. Reload the page to try again.
        </Alert>
      ) : (
        <Card>
          <DataTable
            caption="Departments"
            rows={result.departments.map((d) => ({
              ...d,
              officers: result.staff.filter((s) => s.department_code === d.code && s.role === "SERVICE_OFFICER").length,
              admins: result.staff.filter((s) => s.department_code === d.code && s.role === "DEPARTMENT_ADMIN").length,
            }))}
            rowKey={(d) => d.id}
            empty={
              <EmptyState
                icon={Building2}
                title="No departments yet"
                description="Department management arrives with the institution configuration tools. Until then departments are created in the database by an operator."
              />
            }
            columns={[
              { key: "name", header: "Department", primary: true, cell: (d) => <span className="font-medium text-ink">{d.name}</span> },
              { key: "code", header: "Code", cell: (d) => <span className="font-mono text-xs">{d.code}</span> },
              { key: "admins", header: "Administrators", align: "right", cell: (d) => <span className="tabular">{d.admins}</span> },
              { key: "officers", header: "Officers", align: "right", cell: (d) => <span className="tabular">{d.officers}</span> },
              {
                key: "status",
                header: "Status",
                align: "right",
                cell: (d) => (d.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral">Inactive</Badge>),
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}
