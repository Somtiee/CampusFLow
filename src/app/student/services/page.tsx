import type { Metadata } from "next";
import {
  BadgeCheck,
  BookOpenText,
  CircuitBoard,
  ClipboardCheck,
  FileText,
  IdCard,
  Mail,
  Package,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { portalPrincipal } from "@/lib/auth/portal";
import { getIdentityStore } from "@/lib/identity/server";
import { SERVICE_UI, type RequestServiceCode, uiMetaFor } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: "Services" };

interface DbRequirement {
  code: string;
  label: string;
  kind: "FIELD" | "DOCUMENT" | "ACKNOWLEDGEMENT";
  required: boolean;
}

interface DbService {
  code: string;
  name: string;
  description: string;
  category_code: string;
  category_name: string;
  department_code: string;
  processing_days: number | null;
  requirements: DbRequirement[];
}

const ICONS: Record<RequestServiceCode, LucideIcon> = {
  TRANSCRIPT: ScrollText,
  ENROLMENT_LETTER: FileText,
  FEE_CLEARANCE: ClipboardCheck,
  LIBRARY_CLEARANCE: BookOpenText,
  ID_REPLACEMENT: IdCard,
  GENERAL_ENQUIRY: Mail,
  DOCUMENT_COLLECTION: Package,
};

async function loadServices(): Promise<{ status: "ok"; services: DbService[] } | { status: "error" }> {
  try {
    const raw = await getIdentityStore().listServices();
    return { status: "ok", services: raw as unknown as DbService[] };
  } catch {
    return { status: "error" };
  }
}

export default async function ServicesPage() {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  const loaded = await loadServices();

  return (
    <>
      <PageHeader
        eyebrow="Services"
        title="Catalogue"
        description="Pick a service to start a request. Every submission registers on the CampusFlow realm."
      />
      {loaded.status === "error" ? (
        <Alert tone="danger" title="Couldn't load services">
          The identity service didn&apos;t respond. Try again in a moment.
        </Alert>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {loaded.services
            .filter((s) => uiMetaFor(s.code) !== null)
            .map((s) => {
              const ui = SERVICE_UI[s.code as RequestServiceCode];
              const Icon = ICONS[s.code as RequestServiceCode];
              return <ServiceCard key={s.code} db={s} ui={ui} Icon={Icon} verified={principal.accessState === "VERIFIED_STUDENT"} />;
            })}
        </div>
      )}
    </>
  );
}

function ServiceCard({
  db, ui, Icon, verified,
}: {
  db: DbService;
  ui: ReturnType<typeof uiMetaFor> & object;
  Icon: LucideIcon;
  verified: boolean;
}) {
  return (
    <Card className="h-full">
      <div className="flex items-start gap-3 border-b border-line px-5 pt-5 pb-4">
        <div className="grid size-10 place-items-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-300">
          <Icon className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-base font-semibold text-ink">{db.name}</h3>
            <Badge tone="brand">{db.department_code}</Badge>
          </div>
          <p className="mt-0.5 text-sm text-ink-secondary">{db.description}</p>
        </div>
      </div>
      <CardBody className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 text-xs text-ink-secondary">
          <div>
            <dt className="font-medium text-ink">Category</dt>
            <dd>{db.category_name}</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Estimated days</dt>
            <dd>{db.processing_days ?? "—"}</dd>
          </div>
          <div className="col-span-2">
            <dt className="font-medium text-ink">Eligibility</dt>
            <dd>{ui.eligibility}</dd>
          </div>
        </dl>
        {db.requirements.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">What you&apos;ll need</h4>
            <ul className="mt-2 space-y-1 text-sm text-ink">
              {db.requirements.map((r) => (
                <li key={r.code} className="flex items-start gap-2">
                  {r.kind === "DOCUMENT" ? <BadgeCheck className="mt-0.5 size-4 text-info" /> : <CircuitBoard className="mt-0.5 size-4 text-pending" />}
                  <span>
                    {r.label}
                    {!r.required && <span className="ml-1 text-ink-tertiary">(optional)</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-xs text-ink-tertiary">
            Submission records a SubmitRequest transaction on {process.env.NEXT_PUBLIC_GNO_CHAIN_ID || "the realm"}.
          </p>
          <ButtonLink
            href={verified ? `/student/requests/new?service=${db.code}` : "/onboarding"}
            size="sm"
            variant={verified ? "primary" : "secondary"}
          >
            {verified ? "Start request" : "Verify first"}
          </ButtonLink>
        </div>
      </CardBody>
    </Card>
  );
}
