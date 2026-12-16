import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { CopyAddress } from "@/components/wallet/copy-address";
import { WalletAvatar } from "@/components/wallet/wallet-avatar";
import { ACCESS_STATE_LABELS, type AccessState, type Role } from "@/lib/auth/access";
import { formatDateTime } from "@/lib/format/date";
import { WalletConnectionCard } from "./wallet-connection-card";

const ROLE_LABELS: Record<Role, string> = {
  STUDENT: "Student",
  SERVICE_OFFICER: "Service officer",
  DEPARTMENT_ADMIN: "Department administrator",
  INSTITUTION_ADMIN: "Institution administrator",
};

export interface AccountSettingsData {
  address: string;
  chainId: string;
  accessState: AccessState;
  roles: readonly Role[];
  departments: string[];
  sessionCreatedAt: string;
  sessionExpiresAt: string;
  sessionAbsoluteExpiresAt: string;
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <dt className="text-sm text-ink-secondary">{term}</dt>
      <dd className="text-sm text-ink sm:text-right">{children}</dd>
    </div>
  );
}

/** Account, role and session details. Everything shown comes from the server session. */
export function AccountSettings({ data }: { data: AccountSettingsData }) {
  return (
    <>
      <PageHeader title="Account & session" description="Your identity in CampusFlow is your wallet. There is no password to change." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Identity" description="Recognised by your institution." />
          <CardBody>
            <div className="mb-4 flex items-center gap-3">
              <WalletAvatar address={data.address} className="size-11" />
              <div className="min-w-0">
                <CopyAddress address={data.address} visible={8} className="-ml-1.5" />
                <p className="mt-0.5 text-xs text-ink-tertiary">Full address copies to your clipboard</p>
              </div>
            </div>
            <dl className="divide-y divide-line">
              <Row term="Access">
                <Badge tone="success" dot>
                  {ACCESS_STATE_LABELS[data.accessState]}
                </Badge>
              </Row>
              <Row term="Roles">{data.roles.length ? data.roles.map((r) => ROLE_LABELS[r]).join(", ") : "None"}</Row>
              {data.departments.length > 0 && <Row term="Departments">{data.departments.join(", ")}</Row>}
              <Row term="Network">
                <span className="font-mono">{data.chainId}</span>
              </Row>
            </dl>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="This session" description="Sessions end after inactivity and at a fixed maximum age." />
          <CardBody>
            <dl className="divide-y divide-line">
              <Row term="Signed in">{formatDateTime(data.sessionCreatedAt)}</Row>
              <Row term="Ends if inactive">{formatDateTime(data.sessionExpiresAt)}</Row>
              <Row term="Ends at the latest">{formatDateTime(data.sessionAbsoluteExpiresAt)}</Row>
            </dl>
          </CardBody>
        </Card>

        <div className="lg:col-span-2">
          <WalletConnectionCard />
        </div>
      </div>
      <p className="mt-6 text-xs text-ink-tertiary">
        CampusFlow never asks for your seed phrase, private key or wallet password. Roles are granted by your institution and
        can&apos;t be changed here.
      </p>
    </>
  );
}

export function accountSettingsData(
  p: {
    address: string;
    chainId: string;
    accessState: AccessState;
    roles: readonly Role[];
    sessionCreatedAt: string;
    sessionExpiresAt: string;
    sessionAbsoluteExpiresAt: string;
  },
  departments: string[] = [],
): AccountSettingsData {
  return {
    address: p.address,
    chainId: p.chainId,
    accessState: p.accessState,
    roles: p.roles,
    departments,
    sessionCreatedAt: p.sessionCreatedAt,
    sessionExpiresAt: p.sessionExpiresAt,
    sessionAbsoluteExpiresAt: p.sessionAbsoluteExpiresAt,
  };
}
