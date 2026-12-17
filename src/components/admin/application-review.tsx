"use client";

import { CheckCircle2, ExternalLink, FileText, Hourglass, XCircle } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea, Select } from "@/components/forms/field";
import { fetchJson } from "@/lib/http/fetch-json";
import { shortenAddress } from "@/lib/wallet/address";
import { AdminTxStatus } from "./admin-tx-status";
import { useApplicationDecision, type DecisionKind, type ReviewStage } from "./use-application-decision";

/** Renders the reviewer decision stage (prepare → Adena → confirm). */
function ReviewTxStatus({ stage, onSign, onRecheck, onReset }: { stage: ReviewStage; onSign: () => void; onRecheck: () => void; onReset: () => void }) {
  switch (stage.kind) {
    case "idle":
      return null;
    case "offchain_done":
      return <Alert tone="success" title="Application updated">{stage.message}</Alert>;
    case "review":
      return <AdminTxStatus
        stage={{ kind: "review", title: stage.decision === "APPROVE" ? "Approve application" : "Reject application", fee: stage.fee,
          prepared: { actionId: "", reused: false, kind: stage.decision, call: stage.call, gasPrice: null } }}
        onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
    case "signing":
      return <AdminTxStatus
        stage={{ kind: "signing", title: stage.decision === "APPROVE" ? "Approve application" : "Reject application", fee: stage.fee,
          prepared: { actionId: "", reused: false, kind: stage.decision, call: stage.call, gasPrice: null } }}
        onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
    case "confirming":
      return <AdminTxStatus stage={{ kind: "confirming", title: "Confirm decision", prepared: { actionId: "", reused: false, kind: stage.decision, call: stage.call, gasPrice: null } }} onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
    case "confirmed":
      return <AdminTxStatus
        stage={{ kind: "done", title: "Decision recorded", message: `The application is ${stage.status.toLowerCase()}${stage.txHash ? ` · tx ${stage.txHash.slice(0, 12)}…` : " · the transaction reference will appear when the node returns it"}.` }}
        onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
    case "failed":
      return <AdminTxStatus
        stage={{ kind: "failed", message: stage.message, pending: stage.pending ? { actionId: "", reused: false, kind: stage.pending.decision, call: { func: "", args: [], pkgPath: "", caller: "" }, gasPrice: null } : null }}
        onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
    case "preparing":
      return <AdminTxStatus stage={{ kind: "preparing" }} onSign={onSign} onCancel={onReset} onRecheck={onRecheck} onDismiss={onReset} />;
  }
}

export interface ApplicationSummary {
  id: string;
  kind: "STUDENT" | "STAFF";
  address: string;
  status: "PENDING" | "INFO_REQUESTED" | "APPROVED" | "REJECTED" | "WITHDRAWN";
  details: Record<string, unknown>;
  created_at: string;
  decided_at: string | null;
  reviewer_address: string | null;
  chain_registered: boolean;
  decision_tx: string | null;
  granted_role: string | null;
  granted_department_code: string | null;
  requested_department_code: string | null;
  document_count: number;
}

export interface ApplicationDetail {
  id: string;
  kind: "STUDENT" | "STAFF";
  address: string;
  status: ApplicationSummary["status"];
  details: Record<string, unknown>;
  chainRegistered: boolean;
  reviewerAddress: string | null;
  reviewerNote: string | null;
  grantedRole: string | null;
  grantedDepartmentCode: string | null;
  createdAt: string;
  decidedAt: string | null;
  documents: { id: string; original_name: string; mime_type: string; size_bytes: number; created_at: string }[];
  history: {
    id: string; kind: string; status: string; created_at: string; decided_at: string | null;
    reviewer_address: string | null; reviewer_note: string | null; granted_role: string | null;
    granted_department_code: string | null; chain_registered: boolean;
  }[];
}

const STATUS_TONE: Record<string, "pending" | "info" | "success" | "danger" | "neutral"> = {
  PENDING: "pending", INFO_REQUESTED: "info", APPROVED: "success", REJECTED: "danger", WITHDRAWN: "neutral",
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending review", INFO_REQUESTED: "Information requested", APPROVED: "Approved", REJECTED: "Rejected", WITHDRAWN: "Withdrawn",
};

const FIELD_LABELS: Record<string, string> = {
  fullName: "Full name", preferredName: "Preferred name", studentNumber: "Student number",
  staffNumber: "Staff number", institutionalEmail: "Institutional email", programme: "Programme",
  yearOfStudy: "Year of study", phone: "Phone", department: "Department / office", position: "Position",
  requestedDepartmentCode: "Requested department", consent: "Consent confirmed",
};

function formatValue(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function ApplicationReview({
  applicationId, detail, departments, canDecideStaff, isInstitutionAdmin,
}: {
  applicationId: string;
  /** Server-rendered detail (authorised, audited). Refreshed via router.refresh() after a decision. */
  detail: ApplicationDetail;
  departments: { code: string; name: string; active: boolean }[];
  canDecideStaff: boolean;
  isInstitutionAdmin: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [grantRole, setGrantRole] = useState<"SERVICE_OFFICER" | "DEPARTMENT_ADMIN" | "INSTITUTION_ADMIN">("SERVICE_OFFICER");
  const [grantDept, setGrantDept] = useState(departments[0]?.code ?? "");
  const [dialog, setDialog] = useState<DecisionKind | null>(null);
  const decision = useApplicationDecision(applicationId);

  const status = detail?.status ?? null;
  const decided = status === "APPROVED" || status === "REJECTED" || status === "WITHDRAWN";
  const isStaff = detail?.kind === "STAFF";
  const canDecide = canDecideStaff && !decided;

  const submitDecision = async (kind: DecisionKind) => {
    setDialog(null);
    const grantDepartmentCode = isStaff && kind === "APPROVE" && grantRole !== "INSTITUTION_ADMIN" ? grantDept : null;
    await decision.prepare(kind, {
      note: note.trim() || undefined,
      grantRole: isStaff && kind === "APPROVE" ? grantRole : undefined,
      grantDepartmentCode,
    });
  };

  async function openDocument(id: string) {
    const tab = window.open("about:blank", "_blank");
    try {
      const { url } = await fetchJson<{ url: string; expiresAt: string }>(`/api/documents/${id}`);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        // eslint-disable-next-line react-hooks/immutability
        window.location.href = url;
      }
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : "Couldn't open the document.");
    }
  }

  if (error) {
    return <Alert tone="danger" title="Something went wrong">{error}</Alert>;
  }

  const roleOptions = isInstitutionAdmin
    ? (["SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const)
    : (["SERVICE_OFFICER"] as const);

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title={<span className="flex flex-wrap items-center gap-2">{detail.kind === "STUDENT" ? "Student application" : "Staff application"} <Badge tone={STATUS_TONE[detail.status] ?? "neutral"}>{STATUS_LABEL[detail.status] ?? detail.status}</Badge></span>}
          description={<span className="font-mono text-xs">{detail.address}</span>}
          action={detail.chainRegistered ? <Badge tone="success">Registered on chain</Badge> : <Badge tone="warning">Not registered on chain</Badge>}
        />
        <CardBody className="space-y-4">
          {detail.reviewerNote && detail.status === "INFO_REQUESTED" && (
            <Alert tone="info" title="Information requested from the applicant">{detail.reviewerNote}</Alert>
          )}
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {Object.entries(detail.details).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs uppercase tracking-wide text-ink-tertiary">{FIELD_LABELS[k] ?? k.replace(/([A-Z])/g, " $1")}</dt>
                <dd className="break-words text-ink">{formatValue(v)}</dd>
              </div>
            ))}
          </dl>
          {detail.kind === "STAFF" && (
            <p className="text-xs text-ink-secondary">
              Requested department: <span className="font-mono">{String(detail.details.requestedDepartmentCode ?? "—")}</span>. When approved, the grant is
              signed by your wallet and the role is recorded on the realm.
            </p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Supporting documents" description="Private; opened through short-lived signed links." />
        {detail.documents.length === 0 ? (
          <CardBody><p className="text-sm text-ink-secondary">No documents were attached.</p></CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {detail.documents.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
                  <span className="truncate text-ink">{d.original_name}</span>
                  <span className="text-xs text-ink-tertiary">{Math.max(1, Math.round(d.size_bytes / 1024))} KB</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => void openDocument(d.id)} leadingIcon={<ExternalLink className="size-3.5" />}>Open</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {detail.history.length > 0 && (
        <Card>
          <CardHeader title="Previous decisions" description="Every application this wallet has submitted." />
          <ol className="divide-y divide-line">
            {detail.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span>
                  <Badge tone={STATUS_TONE[h.status] ?? "neutral"}>{STATUS_LABEL[h.status] ?? h.status}</Badge>
                  <span className="ml-2 text-xs text-ink-tertiary">
                    {new Date(h.created_at).toLocaleDateString()}
                    {h.decided_at ? <> · decided {new Date(h.decided_at).toLocaleDateString()}</> : null}
                    {h.reviewer_address ? <> · by <span className="font-mono">{shortenAddress(h.reviewer_address, 4)}</span></> : null}
                    {h.granted_role ? <> · role {h.granted_role}{h.granted_department_code ? ` (${h.granted_department_code})` : ""}</> : null}
                  </span>
                  {h.reviewer_note && <p className="mt-1 text-xs text-ink-secondary">{h.reviewer_note}</p>}
                </span>
                {h.chain_registered && <Badge tone="success">On chain</Badge>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {!decided && (
        <Card>
          <CardHeader title="Decision" description="Approval is a realm transaction signed in your wallet." />
          <CardBody className="space-y-4">
            {detail.kind === "STAFF" && canDecide && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="grant-role" label="Role to grant">
                  <Select id="grant-role" value={grantRole} onChange={(e) => setGrantRole(e.target.value as typeof grantRole)} disabled={!isInstitutionAdmin && grantRole !== "SERVICE_OFFICER"}>
                    {roleOptions.map((r) => <option key={r} value={r}>{r.replaceAll("_", " ").toLowerCase()}</option>)}
                  </Select>
                </Field>
                {grantRole !== "INSTITUTION_ADMIN" && (
                  <Field id="grant-dept" label="Department">
                    <Select id="grant-dept" value={grantDept} onChange={(e) => setGrantDept(e.target.value)}>
                      {departments.map((d) => <option key={d.code} value={d.code} disabled={!d.active}>{d.name} ({d.code})</option>)}
                    </Select>
                  </Field>
                )}
              </div>
            )}
            <Field id="review-note" label="Note to the applicant" hint="Required for a rejection or when requesting information. Stored privately.">
              <Textarea id="review-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} />
            </Field>
            {detail.status === "PENDING" && !detail.chainRegistered && (
              <Alert tone="warning" title="Not registered on chain yet">
                The applicant must first complete the on-chain registration step. You can still request information or reject off-chain.
              </Alert>
            )}
            {canDecide ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={decision.stage.kind === "preparing"} onClick={() => setDialog("APPROVE")} leadingIcon={<CheckCircle2 className="size-4" />}>
                  Approve
                </Button>
                <Button size="sm" variant="secondary" disabled={!note.trim() || decision.stage.kind === "preparing"} onClick={() => void submitDecision("REQUEST_INFO")} leadingIcon={<Hourglass className="size-4" />}>
                  Request information
                </Button>
                <Button size="sm" variant="danger" disabled={!note.trim() || decision.stage.kind === "preparing"} onClick={() => setDialog("REJECT")} leadingIcon={<XCircle className="size-4" />}>
                  Reject
                </Button>
              </div>
            ) : (
              <p className="text-sm text-ink-secondary">
                {decided ? "This application has been decided." : "Your role can view this application but not decide it."}
              </p>
            )}
            <ReviewTxStatus stage={decision.stage} onSign={() => void decision.sign()} onRecheck={() => void decision.recheck()} onReset={decision.reset} />
          </CardBody>
        </Card>
      )}

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog === "APPROVE" ? "Approve this application?" : "Reject this application?"}
        description={dialog === "APPROVE"
          ? (detail.kind === "STUDENT" ? "Your wallet signs VerifyStudent on the realm. Access is granted only once the realm confirms." : "Your wallet signs the role grant on the realm. The role is recorded only once the realm confirms.")
          : "The rejection is recorded on the realm with a commitment to your private note."}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant={dialog === "REJECT" ? "danger" : "primary"} onClick={() => dialog && void submitDecision(dialog)}>
              Continue
            </Button>
          </>
        }
      >
        {detail.kind === "STAFF" && dialog === "APPROVE" && (
          <p className="text-sm text-ink-secondary">
            Granting <strong className="text-ink">{grantRole.replaceAll("_", " ").toLowerCase()}</strong>
            {grantRole !== "INSTITUTION_ADMIN" ? <> in <strong className="text-ink">{grantDept}</strong></> : null}.
          </p>
        )}
        {dialog === "REJECT" && <p className="text-sm text-ink-secondary">Note: “{note.trim()}”</p>}
      </Dialog>
    </div>
  );
}
