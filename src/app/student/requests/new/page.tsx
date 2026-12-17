import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { SubmissionWizard } from "@/components/requests/submission-wizard";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { portalPrincipal } from "@/lib/auth/portal";
import { SERVICE_CODE_PATTERN, type RequestServiceCode } from "@/lib/services/catalogue";
import { documentRequirementsFromUnknown } from "@/lib/services/requirements";
import { getIdentityStore } from "@/lib/identity/server";

export const metadata: Metadata = { title: "New request" };

export default async function NewRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ service?: string }>;
}) {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  const { service } = await searchParams;
  const code = service && SERVICE_CODE_PATTERN.test(service) ? (service as RequestServiceCode) : undefined;
  // The service must be active in the catalogue (and, via the realm, accepting requests).
  // The admin-configured catalogue is also the authority on required evidence.
  const services = code
    ? await getIdentityStore().listServices().then((rows) => rows, () => null)
    : null;
  const active = code ? services?.some((r) => r.code === code) ?? false : false;
  const chosen = code ? services?.find((r) => r.code === code) : undefined;
  const requirements = documentRequirementsFromUnknown(chosen);

  if (principal.accessState !== "VERIFIED_STUDENT") {
    return (
      <>
        <PageHeader title="New request" eyebrow="Student" />
        <Alert tone="warning" title="Verify your identity first">
          Only verified students can submit requests. <Link href="/onboarding" className="underline">Start verification</Link>.
        </Alert>
      </>
    );
  }

  if (!code || active === false) {
    return (
      <>
        <PageHeader
          title="Pick a service"
          eyebrow="New request"
          description="Choose the service you want to request. You can see what each one needs on the catalogue."
          actions={<ButtonLink href="/student/services" variant="secondary">See all services</ButtonLink>}
        />
        <Card>
          <CardBody>
            <p className="text-sm text-ink-secondary">No service selected. Pick one from the services catalogue.</p>
          </CardBody>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="New request"
        eyebrow="Student"
        description="Fill the form, review, and sign the on-chain transaction to anchor your request."
        actions={
          <ButtonLink href="/student/services" variant="ghost" leadingIcon={<ArrowLeft className="size-4" />}>
            Back to services
          </ButtonLink>
        }
      />
      <SubmissionWizard serviceCode={code} requirements={requirements} />
    </>
  );
}
