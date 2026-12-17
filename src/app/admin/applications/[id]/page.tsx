import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApplicationReview, type ApplicationDetail } from "@/components/admin/application-review";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { authorize } from "@/lib/auth/authorize";
import { portalPrincipal } from "@/lib/auth/portal";
import { getAuthDeps } from "@/lib/auth/route-adapter";
import { audit } from "@/lib/auth/handler-kit";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "Application review" };
export const instant = false;

/** Reviewer console: one application's private details, documents and decision transaction. */
export default async function AdminApplicationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const principal = await portalPrincipal("admin");
  if (!principal) return null;
  const { id } = await params;
  const store = getIdentityStore();
  const app = await store.getApplication(id).catch(() => null);
  if (!app) notFound();

  // Same authorisation and audit as GET /api/admin/applications/[id].
  const requestedDepartment = app.kind === "STAFF" && typeof app.details.requestedDepartmentCode === "string"
    ? app.details.requestedDepartmentCode
    : null;
  const decision = authorize(principal, {
    type: "application:read", kind: app.kind, applicant: app.address, requestedDepartmentCode: requestedDepartment,
  });
  await audit(getAuthDeps(), principal, "application:read", "application", app.id, decision).catch(() => undefined);
  if (!decision.allowed) notFound();

  const [documents, history, departments] = await Promise.all([
    store.listApplicationDocuments(app.id).catch(() => []),
    store.applicationHistory(app.address).catch(() => []),
    store.listDepartments().catch(() => []),
  ]);
  const detail: ApplicationDetail = {
    id: app.id,
    kind: app.kind,
    address: app.address,
    status: app.status,
    details: app.details,
    chainRegistered: app.chain_registered_at !== null,
    reviewerAddress: app.reviewer_address,
    reviewerNote: app.reviewer_note,
    grantedRole: app.granted_role,
    grantedDepartmentCode: app.granted_department_code,
    createdAt: app.created_at.toISOString(),
    decidedAt: app.decided_at?.toISOString() ?? null,
    documents: documents.map((d) => ({
      id: d.id, original_name: d.original_name, mime_type: d.mime_type, size_bytes: d.size_bytes,
      created_at: d.created_at.toISOString(),
    })),
    history: history.map((h) => ({
      id: h.id, kind: h.kind, status: h.status, created_at: h.created_at.toISOString(),
      decided_at: h.decided_at?.toISOString() ?? null, reviewer_address: h.reviewer_address,
      reviewer_note: h.reviewer_note, granted_role: h.granted_role, granted_department_code: h.granted_department_code,
      chain_registered: h.chain_registered,
    })),
  };

  return (
    <>
      <PageHeader
        eyebrow="Institution administrator"
        title={app.kind === "STUDENT" ? "Student application" : "Staff application"}
        description={<span className="font-mono text-sm">{id}</span>}
        actions={
          <ButtonLink href={app.kind === "STUDENT" ? "/admin/verifications" : "/admin/applications"} variant="ghost" leadingIcon={<ArrowLeft className="size-4" />}>
            Back to list
          </ButtonLink>
        }
      />
      <ApplicationReview
        applicationId={id}
        detail={detail}
        departments={departments.map((d) => ({ code: d.code, name: d.name, active: d.active }))}
        canDecideStaff={principal.accessState === "INSTITUTION_ADMIN"}
        isInstitutionAdmin={principal.accessState === "INSTITUTION_ADMIN"}
      />
    </>
  );
}
