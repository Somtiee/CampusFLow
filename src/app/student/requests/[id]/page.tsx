import type { Metadata } from "next";
import { ArrowLeft, CheckCircle2, FileCheck2, Hourglass, Link as LinkIcon, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { AnchorRecovery } from "@/components/requests/anchor-recovery";
import { CancelPanel } from "@/components/requests/cancel-panel";
import { ResubmitPanel } from "@/components/requests/resubmit-panel";
import { DocumentPrivacyHint, RequestDocuments } from "@/components/documents/request-documents";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { portalPrincipal } from "@/lib/auth/portal";
import { syncRequestFromChain } from "@/lib/auth/request-sync";
import { reconcileAnchorTx } from "@/lib/auth/requests";
import { getAuthDeps } from "@/lib/auth/route-adapter";
import { getRealmReader } from "@/lib/gno/server";
import { getIdentityStore } from "@/lib/identity/server";
import { RealmUnavailableError, type ChainAuditEntry, type ChainRequest } from "@/lib/gno/realm-reader";
import { SERVICE_CODE_PATTERN, uiMetaFor, type RequestServiceCode } from "@/lib/services/catalogue";
import { documentRequirementsFromUnknown } from "@/lib/services/requirements";
import { actionLabel, MESSAGE_KIND_LABELS } from "@/lib/services/staff-actions";
import { statusMeta } from "@/lib/services/status";

export const metadata: Metadata = { title: "Request detail" };
export const instant = false;

export default async function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const principal = await portalPrincipal("student");
  if (!principal) return null;
  const { id } = await params;
  const store = getIdentityStore();
  let request = await store.getOwnRequest(principal.address, id);
  if (!request) notFound();

  let chain: ChainRequest | null = null;
  let chainHistory: ChainAuditEntry[] = [];
  let chainError: string | null = null;
  const realm = getRealmReader();
  if (realm && request.chain_confirmed_at) {
    // Staff decisions are realm transactions: project them before rendering.
    const sync = await syncRequestFromChain(getAuthDeps(), id, request.chain_updated_seq);
    if (!sync.ok) chainError = "unavailable";
    else {
      chain = sync.chain;
      chainHistory = sync.history;
      if (chain && !request.chain_tx) await reconcileAnchorTx(getAuthDeps(), id, chain.createdSeq);
      if (chain && (chain.updatedSeq > (request.chain_updated_seq ?? 0) || !request.chain_tx)) {
        request = (await store.getOwnRequest(principal.address, id)) ?? request;
      }
    }
  } else if (realm) {
    try {
      chain = await realm.getRequest(id);
    } catch (e) {
      chainError = e instanceof RealmUnavailableError ? "unavailable" : "unknown";
    }
  }

  const meta = statusMeta(request.status);
  const ui = uiMetaFor(request.service_code);
  const needsRecovery = !request.chain_confirmed_at;
  const payload = request.payload as Record<string, unknown> | null;
  const storeServices = await store.listServices().catch(() => []);
  const serviceRow = storeServices.find((s) => s.code === request.service_code);
  const requirements = documentRequirementsFromUnknown(serviceRow);
  const existingDocuments = request.documents
    .filter((d) => d.requirementCode)
    .map((d) => ({
      id: d.id,
      name: d.name,
      mimeType: d.mimeType,
      size: 0,
      serviceCode: request.service_code,
      requirementCode: d.requirementCode as string,
      uploadedAt: d.attachedAt.toISOString(),
    }));

  return (
    <>
      <PageHeader
        eyebrow="Request"
        title={ui?.title ?? request.service_name}
        description={<span className="font-mono text-sm">{request.id}</span>}
        actions={
          <ButtonLink href="/student/requests" variant="ghost" leadingIcon={<ArrowLeft className="size-4" />}>
            All requests
          </ButtonLink>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card>
            <CardBody className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={meta.tone} dot>{meta.label}</Badge>
                {request.chain_confirmed_at
                  ? <Badge tone="success"><ShieldCheck className="mr-1 inline size-3" />Anchored</Badge>
                  : <Badge tone="pending"><Hourglass className="mr-1 inline size-3" />Pending anchor</Badge>}
                <Badge tone="brand">{request.department_name}</Badge>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-ink-tertiary">Submitted</dt>
                  <dd className="text-ink">{new Date(request.created_at).toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-ink-tertiary">Last updated</dt>
                  <dd className="text-ink">{new Date(request.updated_at).toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-ink-tertiary">Revision</dt>
                  <dd className="text-ink">{request.current_revision}</dd>
                </div>
                <div>
                  <dt className="text-ink-tertiary">Transaction</dt>
                  <dd className="truncate text-ink">
                    {request.chain_tx
                      ? <code className="font-mono text-xs" title="Located on the node by the server">{request.chain_tx.slice(0, 20)}…</code>
                      : <span className="text-ink-tertiary">{request.chain_confirmed_at ? "Not located yet" : "—"}</span>}
                  </dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          {needsRecovery && (
            <AnchorRecovery
              id={request.id}
              commitment={request.commitment}
              serviceCode={request.service_code}
              caller={principal.address}
              realmPath={realm?.realmPath ?? null}
            />
          )}

          {request.status === "NEEDS_INFORMATION" && (
            <Alert tone="warning" title="A reviewer needs more information">
              {request.messages.filter((m) => m.kind === "INFORMATION_REQUEST").at(-1)?.body ?? "Resubmit the request with updated information."}
            </Alert>
          )}

          {chain?.status === "NEEDS_INFORMATION" && chain.owner === principal.address && isServiceCode(request.service_code) && (
            <ResubmitPanel
              requestId={request.id}
              serviceCode={request.service_code}
              pendingActionId={request.pending_action?.action === "RESUBMIT" ? request.pending_action.id : null}
              requirements={requirements}
              existingDocuments={existingDocuments}
            />
          )}

          {chain && chain.owner === principal.address && CANCELLABLE.includes(chain.status) && (
            <CancelPanel
              requestId={request.id}
              pendingActionId={request.pending_action?.action === "CANCEL" ? request.pending_action.id : null}
            />
          )}

          {request.messages.length > 0 && (
            <Card>
              <div className="border-b border-line px-5 pt-5 pb-3">
                <h3 className="text-sm font-semibold text-ink">Messages from {request.department_name}</h3>
              </div>
              <CardBody>
                <ol className="space-y-3">
                  {request.messages.map((m, i) => (
                    <li key={i} className="rounded-lg border border-line p-3 text-sm">
                      <p className="text-xs text-ink-tertiary">
                        {MESSAGE_KIND_LABELS[m.kind] ?? m.kind} · {new Date(m.at).toLocaleString()}
                        {m.chainSeq != null && <> · recorded on chain (#{m.chainSeq})</>}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-ink">{m.body}</p>
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          )}

          <Card>
            <div className="border-b border-line px-5 pt-5 pb-3">
              <h3 className="text-sm font-semibold text-ink">What you submitted</h3>
            </div>
            <CardBody>
              {payload && Object.keys(payload).length > 0 ? (
                <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
                  {Object.entries(payload).filter(([k]) => k !== "documentIds").map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs uppercase tracking-wide text-ink-tertiary">{k}</dt>
                      <dd className="truncate text-ink">{formatValue(v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-ink-secondary">No payload stored.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <div className="border-b border-line px-5 pt-5 pb-3">
              <h3 className="text-sm font-semibold text-ink">Progress</h3>
            </div>
            <CardBody>
              {request.activity.length === 0 ? (
                <p className="text-sm text-ink-secondary">No activity yet.</p>
              ) : (
                <ol className="space-y-3">
                  {request.activity.map((a, i) => (
                    <li key={i} className="flex gap-3 text-sm">
                      <span className="mt-0.5 grid size-6 place-items-center rounded-full bg-info-soft text-info">
                        <CheckCircle2 className="size-3" />
                      </span>
                      <div>
                        <div className="font-medium text-ink">{actionLabel(a.action)}</div>
                        <div className="text-xs text-ink-tertiary">
                          {new Date(a.at).toLocaleString()}
                          {a.fromStatus && a.toStatus && (
                            <span className="ml-2">{a.fromStatus} → {a.toStatus}</span>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <div className="border-b border-line px-5 pt-5 pb-3">
              <h3 className="text-sm font-semibold text-ink">On-chain audit</h3>
            </div>
            <CardBody className="space-y-3 text-sm">
              {chainError ? (
                <Alert tone="warning" title="Chain not reachable">
                  {chainError === "unavailable"
                    ? "The Gno network couldn't be reached. On-chain information is temporarily unavailable."
                    : "Couldn't read the realm."}
                </Alert>
              ) : chain ? (
                <>
                  <dl className="grid gap-2">
                    <KV label="On-chain status">{chain.status}</KV>
                    <KV label="Commitment match">{chain.commitment === request.commitment ? "Yes" : "No"}</KV>
                    <KV label="Created seq">{String(chain.createdSeq)}</KV>
                    <KV label="Updated seq">{String(chain.updatedSeq)}</KV>
                    <KV label="Audit entries">{String(chainHistory.length)}</KV>
                  </dl>
                  <div className="space-y-1">
                    <ButtonLink href={`/verify/${request.id}`} variant="secondary" size="sm" trailingIcon={<LinkIcon className="size-3" />}>
                      Public verification
                    </ButtonLink>
                  </div>
                </>
              ) : realm ? (
                <p className="text-ink-tertiary">Not yet visible on the realm.</p>
              ) : (
                <p className="text-ink-tertiary">The realm isn&apos;t configured on this server.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <div className="border-b border-line px-5 pt-5 pb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">Documents</h3>
              <FileCheck2 className="size-4 text-ink-tertiary" />
            </div>
            <CardBody className="space-y-3">
              <RequestDocuments
                documents={request.documents.map((d) => ({
                  id: d.id, name: d.name, mimeType: d.mimeType, purpose: d.purpose,
                  requirementCode: d.requirementCode, reviewStatus: d.reviewStatus,
                }))}
              />
              <DocumentPrivacyHint />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-xs text-ink-tertiary">{label}</dt>
      <dd className="font-mono text-xs text-ink">{children}</dd>
    </div>
  );
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v.length > 160 ? v.slice(0, 157) + "…" : v;
  if (Array.isArray(v)) return v.length === 0 ? "—" : `${v.length} items`;
  if (typeof v === "object") return "{ … }";
  return String(v);
}

// The realm's CancelRequest rule: before a decision.
const CANCELLABLE: readonly string[] = ["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION"];

function isServiceCode(code: string): code is RequestServiceCode {
  return SERVICE_CODE_PATTERN.test(code);
}
