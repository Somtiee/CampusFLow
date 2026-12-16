import { ArrowLeft, Check, CircleOff, Hourglass, SearchX, ShieldCheck, ShieldX, X } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { StatePanel } from "@/components/feedback/error-state";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { VerifyLookupForm } from "@/components/verify/verify-lookup-form";
import { gnoNetwork } from "@/lib/config/network";
import { getRealmReader } from "@/lib/gno/server";
import { RealmUnavailableError } from "@/lib/gno/realm-reader";
import { getIdentityStore } from "@/lib/identity/server";
import { statusMeta } from "@/lib/services/status";
import { normaliseReference } from "@/lib/verify/reference";

export const metadata: Metadata = { title: "Verify a record", robots: { index: false, follow: false } };

export default function VerifyReferencePage({ params }: PageProps<"/verify/[reference]">) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6 md:py-20">
      <ButtonLink href="/verify" variant="ghost" size="sm" leadingIcon={<ArrowLeft className="size-4" />} className="-ml-3">
        Check another reference
      </ButtonLink>
      <Suspense fallback={<ResultSkeleton />}>
        {params.then(({ reference }) => (
          <VerifyResult raw={safeDecode(reference)} />
        ))}
      </Suspense>
    </div>
  );
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function ResultSkeleton() {
  return (
    <div className="mt-8 space-y-3" role="status" aria-label="Checking reference">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

/**
 * Public, unauthenticated verification of a CampusFlow service request. Shows
 * only what the realm already exposes: status, service, department,
 * commitment match, audit sequence. It intentionally never returns the
 * student, the private payload, or document names.
 */
async function VerifyResult({ raw }: { raw: string }) {
  const reference = normaliseReference(raw);
  if (!reference) {
    return (
      <>
        <StatePanel icon={SearchX} tone="warning" title="That doesn't look like a CampusFlow reference" className="px-0">
          References are 5–64 letters, numbers or dashes, exactly as printed on the document.
        </StatePanel>
        <VerifyLookupForm />
      </>
    );
  }

  const summary = await getIdentityStore().publicRequestSummary(reference);
  const realm = getRealmReader();
  let chain: Awaited<ReturnType<NonNullable<typeof realm>["getRequest"]>> | null = null;
  let match: boolean | null = null;
  let chainError: "unavailable" | "error" | null = null;
  if (realm && summary) {
    try {
      chain = await realm.getRequest(reference);
      match = chain ? await realm.verifyRequestCommitment(reference, summary.commitment) : null;
    } catch (e) {
      chainError = e instanceof RealmUnavailableError ? "unavailable" : "error";
    }
  }

  if (!summary && !chain) {
    return (
      <div className="mt-6">
        <p className="text-sm text-ink-tertiary">Reference</p>
        <p className="mt-1 font-mono text-lg font-medium break-all text-navy-900 dark:text-ink">{reference}</p>
        <Card className="mt-6">
          <CardBody className="space-y-3">
            <p className="flex items-center gap-2 text-sm text-ink-secondary">
              <CircleOff className="size-4" />
              This reference isn&apos;t on record for this installation.
            </p>
            <p className="text-xs text-ink-tertiary">
              References are checked against the CampusFlow realm on {gnoNetwork.networkName}. A reference
              only appears here after its request has been anchored.
            </p>
          </CardBody>
        </Card>
      </div>
    );
  }

  const meta = summary ? statusMeta(summary.status) : null;
  return (
    <div className="mt-6 space-y-5">
      <div>
        <p className="text-sm text-ink-tertiary">Reference</p>
        <p className="mt-1 font-mono text-lg font-medium break-all text-navy-900 dark:text-ink">{reference}</p>
      </div>

      {summary && meta && (
        <Card>
          <CardBody className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={meta.tone} dot>{meta.label}</Badge>
              <Badge tone="brand">{summary.department_name}</Badge>
              {summary.chain_anchored
                ? <Badge tone="success"><ShieldCheck className="mr-1 inline size-3" />Anchored</Badge>
                : <Badge tone="pending"><Hourglass className="mr-1 inline size-3" />Pending</Badge>}
            </div>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
              <KV label="Service">{summary.service_name}</KV>
              <KV label="Category">{summary.category_code}</KV>
              <KV label="Revision">{String(summary.revision)}</KV>
              <KV label="Opened">{new Date(summary.created_at).toLocaleString()}</KV>
              <KV label="Last updated">{new Date(summary.updated_at).toLocaleString()}</KV>
              <KV label="Chain ID">{gnoNetwork.chainId}</KV>
            </dl>
          </CardBody>
        </Card>
      )}

      <Card>
        <div className="border-b border-line px-5 pt-5 pb-3">
          <h2 className="text-sm font-semibold text-ink">On-chain verification</h2>
        </div>
        <CardBody className="space-y-3 text-sm">
          {chainError ? (
            <Alert tone="warning" title="Chain not reachable">
              {chainError === "unavailable"
                ? "The Gno network couldn't be reached. Try again shortly."
                : "An unexpected error occurred."}
            </Alert>
          ) : !realm ? (
            <Alert tone="info" title="Off-chain record only">
              The CampusFlow realm isn&apos;t configured on this verifier. The record above comes from
              CampusFlow&apos;s database only.
            </Alert>
          ) : !chain ? (
            <p className="flex items-center gap-2 text-ink-secondary">
              <CircleOff className="size-4" />
              This reference is not on the realm. The request may not be anchored yet.
            </p>
          ) : (
            <>
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                <KV label="Realm">{realm.realmPath}</KV>
                <KV label="On-chain status">{chain.status}</KV>
                <KV label="Commitment match">
                  {match
                    ? <span className="text-success"><Check className="mr-1 inline size-3" />yes</span>
                    : <span className="text-danger"><X className="mr-1 inline size-3" />no</span>}
                </KV>
                <KV label="Realm revision">{String(chain.revision)}</KV>
                <KV label="Created seq">{String(chain.createdSeq)}</KV>
                <KV label="Updated seq">{String(chain.updatedSeq)}</KV>
              </dl>
              {match === false && (
                <Alert tone="danger" title="Commitments don't match">
                  The realm holds a different commitment for this reference. Someone may have shared an
                  unverified link, or the record has been altered.
                </Alert>
              )}
              {summary?.chain_tx && (
                <p className="text-xs text-ink-tertiary">
                  Transaction: <code className="font-mono">{summary.chain_tx}</code>
                </p>
              )}
            </>
          )}
        </CardBody>
      </Card>

      <p className="text-center text-xs text-ink-tertiary">
        <ShieldX className="mr-1 inline size-3" />
        Verification is public, but personal details are not. To read who a request belongs to, sign in
        with the owner&apos;s wallet.
      </p>
    </div>
  );
}

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-tertiary">{label}</dt>
      <dd className="font-mono text-sm text-ink break-all">{children}</dd>
    </div>
  );
}
