"use client";

import { CheckCircle2, Hourglass, Loader2, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ServiceForm } from "@/components/requests/service-form";
import type { UploadedDocument } from "@/components/documents/document-uploader";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { useWallet } from "@/components/wallet/wallet-provider";
import { fetchJson, ApiRequestError } from "@/lib/http/fetch-json";
import { serviceUiFor, type RequestServiceCode } from "@/lib/services/catalogue";
import type { DocumentRequirement } from "@/lib/services/requirements";
import { feeFor, signableFee, gasPriceFromErrorBody, type Fee, type GasPrice } from "@/lib/wallet/fee";
import {
  decideAnchorRecovery,
  recoveryStopMessage,
  recoveryWaitMessage,
} from "@/lib/wallet/recovery";

/**
 * The full on-chain request-submission flow:
 *
 *   validate → POST /api/requests (stores private payload, returns the
 *   SubmitRequest call) → ask Adena to sign + broadcast it → POST
 *   /api/requests/[id]/confirm (server re-reads the realm) → anchored.
 *
 * It only shows success once the SERVER has confirmed the realm state.
 * A failure after step 2 leaves the request in SUBMITTED+unanchored, so a
 * student can retry the SAME chain call later from /student/requests/[id].
 *
 * Retry never broadcasts blindly: it first asks the server to reconcile
 * against the realm, and only an authoritative "absent" / "failed on chain"
 * answer allows a new wallet prompt (src/lib/wallet/recovery.ts).
 */

type Stage =
  | { kind: "form" }
  | { kind: "saving" }
  | { kind: "signing"; id: string; commitment: string; chainAction: ChainAction; fee: Fee }
  | { kind: "confirming"; id: string; commitment: string; chainAction: ChainAction; txHash: string | null }
  | { kind: "done"; id: string; commitment: string }
  | {
      kind: "error"; id: string | null; commitment: string | null; chainAction?: ChainAction;
      txHash?: string | null; recoverable: boolean; message: string; code?: string;
    };

interface ChainAction { pkgPath: string; func: string; args: string[]; caller: string; }

interface SubmitResponse { id: string; commitment: string; chainAction: ChainAction | null; gasPrice: GasPrice | null; }
interface ConfirmResponse { chainAnchored: boolean; chainUpdatedSeq?: number; }

export function SubmissionWizard({
  serviceCode, resumeId, requirements = [],
}: { serviceCode: RequestServiceCode; resumeId?: string; requirements?: readonly DocumentRequirement[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const ui = serviceUiFor(serviceCode);
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const [documents, setDocuments] = useState<UploadedDocument[]>([]);
  const [uploading, setUploading] = useState(false);
  const navigatingAway = useRef(false);

  // A brief guard: a "submitted but not anchored" state means the student
  // navigated away mid-flow. We don't broadcast a new tx automatically.
  useEffect(() => {
    if (stage.kind === "done" && !navigatingAway.current) {
      navigatingAway.current = true;
      router.push(`/student/requests/${stage.id}`);
    }
  }, [stage, router]);

  const confirmOnce = useCallback(async (id: string, txHash: string | null) => {
    return fetchJson<ConfirmResponse>(`/api/requests/${id}/confirm`, {
      method: "POST", body: { txHash: txHash ?? undefined },
    });
  }, []);

  /** Reads the chain until the request is anchored, or gives up (still pending). */
  const pollConfirm = useCallback(async (id: string, txHash: string | null) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const response = await confirmOnce(id, txHash);
        if (response.chainAnchored) return true;
      } catch (error) {
        if (error instanceof ApiRequestError && (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        throw error;
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    return false;
  }, [confirmOnce]);

  const signAndConfirm = useCallback(async (id: string, commitment: string, chainAction: ChainAction, gasPrice: GasPrice | null) => {
    // Function-specific gas limit + the chain's own gas price. There is no
    // fallback fee: if either is unavailable, nothing is sent.
    const fee = feeFor(chainAction.func, gasPrice);
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({
        kind: "error", id, commitment, chainAction, recoverable: true,
        message: signable.message, code: fee.known ? undefined : fee.reason,
      });
      return;
    }
    setStage({ kind: "signing", id, commitment, chainAction, fee });
    const outcome = await wallet.doContract({
      caller: chainAction.caller,
      pkgPath: chainAction.pkgPath,
      func: chainAction.func,
      args: chainAction.args,
      gasFee: signable.gasFee,
      gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      const reasonCopy: Record<string, string> = {
        rejected: "You declined the transaction in Adena.",
        "insufficient-balance": "The wallet doesn't have enough testnet GNOT to pay the fee.",
        "network-mismatch": "Adena is on a different network. Switch networks and try again.",
        failed: outcome.message ?? "Adena couldn't broadcast the transaction.",
        unsupported: "This version of Adena can't broadcast transactions. Update Adena.",
      };
      setStage({
        kind: "error", id, commitment, chainAction, recoverable: outcome.reason !== "unsupported",
        message: reasonCopy[outcome.reason] ?? "Transaction failed.",
        code: outcome.reason,
      });
      return;
    }
    setStage({ kind: "confirming", id, commitment, chainAction, txHash: outcome.hash ?? null });
    try {
      const anchored = await pollConfirm(id, outcome.hash ?? null);
      if (!anchored) {
        setStage({
          kind: "error", id, commitment, chainAction, txHash: outcome.hash ?? null, recoverable: true,
          message: "Your transaction was sent but the network hasn't confirmed it yet. Check again from the request page; nothing new will be sent automatically.",
        });
        return;
      }
      setStage({ kind: "done", id, commitment });
    } catch (error) {
      setStage({
        kind: "error", id, commitment, chainAction, txHash: outcome.hash ?? null, recoverable: true,
        message: error instanceof Error ? error.message : "Couldn't confirm anchoring.",
      });
    }
  }, [wallet, pollConfirm]);

  const onSubmit = useCallback(async (payload: unknown, documentIds: string[]) => {
    setStage({ kind: "saving" });
    try {
      const res = await fetchJson<SubmitResponse>("/api/requests", {
        method: "POST", body: { serviceCode, payload, documentIds },
      });
      if (!res.chainAction) {
        setStage({
          kind: "error", id: res.id, commitment: res.commitment, recoverable: false,
          message: "The CampusFlow realm isn't configured on this server. Please contact an administrator.",
        });
        return;
      }
      await signAndConfirm(res.id, res.commitment, res.chainAction, res.gasPrice);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        if (error.code === "REQUEST_ALREADY_OPEN") {
          setStage({ kind: "error", id: null, commitment: null, recoverable: false, message: "You already have an open request for this service. Open it from Requests to continue." });
          return;
        }
        const missing = (error.body as { missing?: { label: string }[] } | undefined)?.missing;
        const withMissing = missing && missing.length > 0 ? ` Missing: ${missing.map((m) => m.label).join(", ")}.` : "";
        setStage({
          kind: "error", id: null, commitment: null, recoverable: false,
          message: `${error.message}${withMissing}`, code: error.code,
        });
      } else {
        setStage({ kind: "error", id: null, commitment: null, recoverable: false, message: "Submission failed." });
      }
    }
  }, [serviceCode, signAndConfirm]);

  /**
   * Retry: reconcile with the realm BEFORE any new wallet prompt. A request
   * that already landed is recorded and shown as done; only an authoritative
   * absence (or a transaction the node holds as failed) re-opens Adena, with
   * the SAME id and commitment.
   */
  const retry = useCallback(async () => {
    if (stage.kind !== "error" || !stage.id || !stage.commitment || !stage.chainAction) return;
    const { id, commitment, chainAction, txHash } = stage;
    setStage({ kind: "confirming", id, commitment, chainAction, txHash: txHash ?? null });
    let response: ConfirmResponse;
    try {
      response = await confirmOnce(id, txHash ?? null);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        const decision = decideAnchorRecovery({ status: "failed", code: error.code });
        if (decision.action === "resend") {
          const gasPrice = gasPriceFromErrorBody(error.body);
          await signAndConfirm(id, commitment, chainAction, gasPrice);
          return;
        }
        setStage({
          kind: "error", id, commitment, chainAction, txHash: txHash ?? null,
          recoverable: decision.action !== "stop",
          message: decision.action === "stop" ? recoveryStopMessage(error.code) : recoveryWaitMessage(error.code),
          code: error.code,
        });
        return;
      }
      setStage({
        kind: "error", id, commitment, chainAction, txHash: txHash ?? null, recoverable: true,
        message: "CampusFlow couldn't verify the on-chain state, so it didn't send anything new. Check again shortly.",
      });
      return;
    }
    if (response.chainAnchored) {
      setStage({ kind: "done", id, commitment });
      return;
    }
    setStage({
      kind: "error", id, commitment, chainAction, txHash: txHash ?? null, recoverable: true,
      message: recoveryWaitMessage("CHAIN_STATE_MISMATCH"),
    });
  }, [stage, confirmOnce, signAndConfirm]);

  const rightCol = useMemo(
    () => <SubmissionProgress stage={stage} resumeId={resumeId} onRetry={retry} />,
    [stage, resumeId, retry],
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <Card>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 pt-5 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">{ui.title}</h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Complete the form. Submission records a <code className="font-mono">SubmitRequest</code> transaction on the CampusFlow realm.
            </p>
          </div>
          <Badge tone="brand">{serviceCode}</Badge>
        </div>
        <CardBody>
          <ServiceForm
            serviceCode={serviceCode}
            requirements={requirements}
            documents={documents}
            onDocumentsChange={setDocuments}
            onDocumentsUploadingChange={setUploading}
            disabled={stage.kind !== "form" || uploading}
            onSubmit={onSubmit}
          />
        </CardBody>
      </Card>
      {rightCol}
    </div>
  );
}

function SubmissionProgress({ stage, resumeId, onRetry }: { stage: Stage; resumeId?: string; onRetry: () => void }) {
  const steps = [
    { key: "saving", label: "Save private payload", icon: ShieldCheck },
    { key: "signing", label: "Sign in Adena", icon: Wallet },
    { key: "confirming", label: "Confirm on chain", icon: Hourglass },
    { key: "done", label: "Anchored", icon: CheckCircle2 },
  ] as const;
  const order = ["form", "saving", "signing", "confirming", "done"] as const;
  const idx = order.indexOf(stage.kind as typeof order[number]);
  return (
    <Card>
      <div className="border-b border-line px-5 pt-5 pb-3">
        <h3 className="text-sm font-semibold text-ink">Submission steps</h3>
      </div>
      <CardBody className="space-y-3">
        {resumeId && stage.kind === "form" && (
          <Alert tone="info" title="Resume submission">
            You started this request earlier. Reopen it from the requests list.
          </Alert>
        )}
        {steps.map((s, i) => {
          const state = idx < 0 ? "pending" : i < idx ? "done" : i === idx ? "active" : "pending";
          return (
            <div key={s.key} className="flex items-center gap-3">
              <span
                className={
                  state === "done" ? "grid size-7 place-items-center rounded-full bg-success-soft text-success"
                  : state === "active" ? "grid size-7 place-items-center rounded-full bg-info-soft text-info"
                  : "grid size-7 place-items-center rounded-full bg-gray-100 text-ink-tertiary dark:bg-surface-muted"
                }
              >
                {state === "active" ? <Loader2 className="size-3.5 animate-spin" /> : <s.icon className="size-3.5" />}
              </span>
              <span className={state === "pending" ? "text-sm text-ink-tertiary" : "text-sm text-ink"}>{s.label}</span>
            </div>
          );
        })}
        {stage.kind === "signing" && (
          <Alert tone="info" title="Open Adena">
            Check the Adena popup, review the transaction and approve. Adena shows the gas fee it will charge.
          </Alert>
        )}
        {stage.kind === "confirming" && (
          <Alert tone="info" title="Waiting for the network">
            Transaction broadcast. Waiting for the chain to confirm. This takes a few seconds.
          </Alert>
        )}
        {stage.kind === "done" && (
          <Alert tone="success" title="Anchored on-chain">
            Your request was registered on the CampusFlow realm.
          </Alert>
        )}
        {stage.kind === "error" && (
          <Alert tone="warning" title="Submission didn't finish">
            <div className="space-y-2">
              <p>{stage.message}</p>
              {stage.id && (
                <p className="text-xs text-ink-secondary">
                  Reference: <code className="font-mono">{stage.id}</code>
                </p>
              )}
              <div className="flex gap-2">
                {stage.id && (
                  <ButtonLink href={`/student/requests/${stage.id}`} size="sm" variant="secondary">
                    Open request
                  </ButtonLink>
                )}
                {stage.recoverable && stage.chainAction && (
                  <Button size="sm" onClick={onRetry} variant="primary">
                    Retry registration
                  </Button>
                )}
              </div>
            </div>
          </Alert>
        )}
        <p className="text-xs text-ink-tertiary">
          Your private payload is already saved. If you close this page before the chain confirms,{" "}
          <Link href="/student/requests" className="underline">your requests list</Link> keeps it so you can retry the same transaction, not a new one.
        </p>
      </CardBody>
    </Card>
  );
}

