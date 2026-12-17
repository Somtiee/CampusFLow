import { AlarmClock, ArrowLeft, Link2, Lock, MessageSquare, NotebookPen, ShieldCheck, UserRound } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ActionPanel } from "@/components/staff/action-panel";
import { AssignmentPanel } from "@/components/staff/assignment-panel";
import { AuditVerifier, DocumentList, InternalNoteForm } from "@/components/staff/work-panels";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { portalPrincipal } from "@/lib/auth/portal";
import { getAuthDeps } from "@/lib/auth/route-adapter";
import { getFreshPrincipal } from "@/lib/auth/session";
import { loadStaffWorkspace } from "@/lib/auth/staff";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { uiMetaFor } from "@/lib/services/catalogue";
import { actionLabel, MESSAGE_KIND_LABELS } from "@/lib/services/staff-actions";
import { statusMeta } from "@/lib/services/status";
import { shortenAddress } from "@/lib/wallet/address";

export const metadata: Metadata = { title: "Request workspace" };
export const instant = false;

export default async function StaffRequestPage({ params }: PageProps<"/staff/requests/[id]">) {
  if (!(await portalPrincipal("staff"))) return null;
  // Private student data: re-read the role from the realm, so a revoked wallet loses access now.
  const principal = await getFreshPrincipal();
  if (!principal) return null;
  const { id } = await params;
  const ws = await loadStaffWorkspace(getAuthDeps(), principal, id);
  if (!ws) notFound();

  const r = ws.request;
  const meta = statusMeta(r.status);
  const ui = uiMetaFor(r.service_code);
  const oversight = principal.accessState === "INSTITUTION_ADMIN";
  const canWork = !oversight && r.owner_address !== principal.address;
  const overdue = r.due_at !== null && !meta.terminal && r.due_at.getTime() < new Date().getTime();
  const myPending = r.pending_actions.find((a) => a.actor === principal.address) ?? null;
  const allowed = (a: string) => ws.actions.find((x) => x.action === a)?.allowed ?? false;
  const payload = (r.payload ?? {}) as Record<string, unknown>;
  const name = (address: string | null) => (address === principal.address ? "You" : address ? shortenAddress(address, 5) : "—");

  return (
    <>
      <PageHeader
        eyebrow={`${r.department_name} · ${r.category_name}`}
        title={ui?.title ?? r.service_name}
        description={<span className="font-mono text-sm">{r.id}</span>}
        actions={<ButtonLink href="/staff/requests" variant="ghost" leadingIcon={<ArrowLeft className="size-4" />}>Inbox</ButtonLink>}
      />

      {ws.chainStatus === "UNAVAILABLE" && (
        <Alert tone="warning" title="The Gno network isn't reachable" className="mb-5">
          Showing the last status CampusFlow confirmed from the realm. Decisions are disabled until the realm can be read.
        </Alert>
      )}
      {ws.chainStatus === "UNCONFIGURED" && (
        <Alert tone="warning" title="The realm isn't configured on this server" className="mb-5">
          Requests can be read but not processed: every decision is a realm transaction.
        </Alert>
      )}

      <Card className="mb-5">
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={meta.tone} dot>{meta.label}</Badge>
            {ws.chain && <Badge tone="success"><Link2 className="mr-1 inline size-3" />Realm status: {statusMeta(ws.chain.status).label}</Badge>}
            {overdue && <Badge tone="danger"><AlarmClock className="mr-1 inline size-3" />Overdue</Badge>}
            {r.pending_actions.length > 0 && <Badge tone="pending">Transaction pending</Badge>}
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Submitted">{formatDateTime(r.created_at)}</Field>
            <Field label="Due">{r.due_at ? formatDate(r.due_at) : <span className="text-ink-tertiary">No target time</span>}</Field>
            <Field label="Assigned officer"><span className="font-mono text-xs">{name(r.assignee_address)}</span></Field>
            <Field label="Revision">{r.current_revision}</Field>
          </dl>
        </CardBody>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Decision" description="Each decision is a realm transaction you sign in Adena." />
            <CardBody>
              {ws.chainStatus === "OK" || oversight ? (
                <ActionPanel
                  requestId={r.id}
                  actions={ws.actions}
                  readOnly={oversight}
                  pending={myPending ? { id: myPending.id, action: myPending.action } : null}
                />
              ) : (
                <p className="text-sm text-ink-secondary">Unavailable while the realm can&apos;t be read.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Submitted information" description={`Revision ${r.current_revision}${r.revisions.length > 1 ? ` of ${r.revisions.length}` : ""}`} />
            <CardBody className="space-y-4">
              {r.student && (
                <div className="flex items-start gap-3 rounded-lg bg-surface-muted p-3 text-sm">
                  <UserRound className="mt-0.5 size-4 text-ink-tertiary" aria-hidden />
                  <div>
                    <p className="font-medium text-ink">{r.student.full_name}</p>
                    <p className="text-xs text-ink-secondary">
                      {[r.student.student_number, r.student.programme, r.student.year_of_study && `Year ${r.student.year_of_study}`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
              )}
              {Object.keys(payload).length > 0 ? (
                <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
                  {Object.entries(payload).filter(([k]) => k !== "documentIds").map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs uppercase tracking-wide text-ink-tertiary">{k.replace(/([A-Z])/g, " $1")}</dt>
                      <dd className="break-words text-ink">{formatValue(v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-ink-secondary">No form data.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Requirements & documents" description="Documents open through short-lived private links." />
            {r.requirements.length > 0 && (
              <ul className="divide-y divide-line border-b border-line">
                {r.requirements.map((q) => (
                  <li key={q.code} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
                    <span className="text-ink">{q.label}{q.required && <span className="ml-1 text-xs text-ink-tertiary">required</span>}</span>
                    {q.provided === null
                      ? <Badge tone="neutral">{q.kind === "FIELD" ? "Form field" : "Acknowledged in form"}</Badge>
                      : q.provided ? <Badge tone="success">Provided</Badge>
                      : <Badge tone={q.required ? "danger" : "neutral"}>{q.required ? "Missing" : "Not provided"}</Badge>}
                  </li>
                ))}
              </ul>
            )}
            {r.documents.length > 0 || r.requirements.some((q) => q.kind === "DOCUMENT") ? (
              <DocumentList
                requestId={r.id}
                canReview={canWork}
                requirements={r.requirements.map((q) => ({
                  code: q.code, label: q.label, kind: q.kind, required: q.required,
                  document_purpose: q.document_purpose, provided: q.provided,
                  missing_requested: q.missing_requested ?? null,
                }))}
                documents={r.documents.map((d) => ({
                  id: d.id, name: d.name, mime_type: d.mime_type, size_bytes: d.size_bytes, purpose: d.purpose,
                  requirement_code: d.requirement_code ?? null,
                  review: d.review ? { ...d.review, at: d.review.at.toISOString() } : null,
                }))}
              />
            ) : (
              <p className="px-5 py-4 text-sm text-ink-secondary">No documents attached.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Messages to the student" description="Released only when the realm confirms the decision they belong to." />
            <CardBody>
              {r.messages.length === 0 ? (
                <p className="text-sm text-ink-secondary">No messages sent.</p>
              ) : (
                <ol className="space-y-3">
                  {r.messages.map((m) => (
                    <li key={m.id} className="rounded-lg border border-line p-3 text-sm">
                      <p className="flex flex-wrap items-center gap-2 text-xs text-ink-tertiary">
                        <MessageSquare className="size-3.5" aria-hidden />
                        {MESSAGE_KIND_LABELS[m.kind] ?? m.kind} · {name(m.author)} · {formatDateTime(m.created_at)}
                        {m.chain_seq !== null && <Badge tone="success">anchored #{m.chain_seq}</Badge>}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-ink">{m.body}</p>
                    </li>
                  ))}
                </ol>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={<span className="flex items-center gap-2"><Lock className="size-4 text-ink-tertiary" aria-hidden />Internal notes</span>}
              description="Off-chain. Staff of this department only; never shown to the student."
            />
            <CardBody className="space-y-4">
              {r.internal_notes.length === 0 ? (
                <p className="text-sm text-ink-secondary">No internal notes.</p>
              ) : (
                <ol className="space-y-3">
                  {r.internal_notes.map((n) => (
                    <li key={n.id} className="text-sm">
                      <p className="text-xs text-ink-tertiary">{n.author_name ?? name(n.author)} · {formatDateTime(n.created_at)}</p>
                      <p className="whitespace-pre-wrap text-ink">{n.body}</p>
                    </li>
                  ))}
                </ol>
              )}
              {canWork && <InternalNoteForm requestId={r.id} />}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Timeline" description="On-chain entries come from the realm's audit log; block heights, not clock times, are what the chain records." />
            <CardBody>
              <ol className="space-y-3">
                {r.activity.map((a, i) => (
                  <li key={`${a.chain_seq ?? "x"}-${i}`} className="flex gap-3 text-sm">
                    <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${a.on_chain ? "bg-success-soft text-success" : "bg-gray-100 text-ink-tertiary"}`}>
                      {a.on_chain ? <Link2 className="size-3" aria-hidden /> : <NotebookPen className="size-3" aria-hidden />}
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium text-ink">
                        {actionLabel(a.action)}
                        {a.from && a.to && a.from !== a.to && (
                          <span className="ml-2 text-xs font-normal text-ink-tertiary">{statusMeta(a.from).label} → {statusMeta(a.to).label}</span>
                        )}
                      </p>
                      <p className="text-xs text-ink-tertiary">
                        {a.on_chain
                          ? <>On-chain #{a.chain_seq}{a.chain_height !== null && <> · block {a.chain_height}</>} · {name(a.actor)}{a.chain_tx && <> · tx <code className="font-mono">{a.chain_tx.slice(0, 12)}…</code></>} · recorded {formatDateTime(a.at)}</>
                          : <>Off-chain · {name(a.actor)} · {formatDateTime(a.at)}</>}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Assignment" />
            <CardBody className="space-y-4">
              <p className="text-sm">
                <span className="text-ink-tertiary">Currently: </span>
                <span className="font-mono text-xs text-ink">{r.assignee_address ? name(r.assignee_address) : "Unassigned"}</span>
              </p>
              {ws.officers && ws.chainStatus === "OK" ? (
                <AssignmentPanel
                  requestId={r.id}
                  assignee={r.assignee_address}
                  officers={ws.officers}
                  canAssign={allowed("ASSIGN")}
                  canUnassign={allowed("UNASSIGN")}
                />
              ) : (
                <p className="text-xs text-ink-tertiary">Only this department&apos;s administrators can assign requests (realm AssignRequest).</p>
              )}
              {r.assignments.length > 0 && (
                <ol className="space-y-1.5 border-t border-line pt-3 text-xs">
                  {r.assignments.map((a, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="font-mono text-ink">{name(a.officer)}</span>
                      <span className="text-ink-tertiary">
                        by {name(a.assigned_by)} · {formatDate(a.assigned_at)}{a.unassigned_at ? " · ended" : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="On-chain record" />
            <CardBody className="space-y-3 text-sm">
              {ws.chain ? (
                <dl className="grid gap-2 text-xs">
                  <KV label="Realm">{ws.realmPath}</KV>
                  <KV label="Network">{ws.chainId}</KV>
                  <KV label="Commitment">{ws.chain.commitment === r.commitment ? "matches submission" : "MISMATCH"}</KV>
                  <KV label="Audit entries">{`#${ws.chain.createdSeq} – #${ws.chain.updatedSeq}`}</KV>
                </dl>
              ) : (
                <p className="text-ink-tertiary">{ws.chainStatus === "UNAVAILABLE" ? "Realm not reachable." : "Not visible on the realm."}</p>
              )}
              {ws.chain && <AuditVerifier requestId={r.id} />}
              <p className="flex items-start gap-1.5 text-xs text-ink-tertiary">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                Only status changes, actors and commitment hashes are on chain. Notes, messages, documents and personal details stay in CampusFlow&apos;s private database.
              </p>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-tertiary">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-ink-tertiary">{label}</dt>
      <dd className="truncate font-mono text-ink">{children}</dd>
    </div>
  );
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number" || typeof v === "string") return String(v);
  if (Array.isArray(v)) return v.length === 0 ? "—" : v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ");
  return JSON.stringify(v);
}
