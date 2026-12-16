"use client";

import { CheckCircle2, Hourglass, Loader2, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ServiceForm } from "@/components/requests/service-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { useWallet } from "@/components/wallet/wallet-provider";
import { fetchJson, ApiRequestError } from "@/lib/http/fetch-json";
import { SERVICE_UI, type RequestServiceCode } from "@/lib/services/catalogue";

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
 */

type Stage =
  | { kind: "form" }
  | { kind: "saving" }
  | { kind: "signing"; id: string; commitment: string; chainAction: ChainAction; gasPrice: GasPrice }
  | { kind: "confirming"; id: string; commitment: string; txHash: string | null }
  | { kind: "done"; id: string; commitment: string }
  | { kind: "error"; id: string | null; commitment: string | null; chainAction?: ChainAction; recoverable: boolean; message: string; code?: string };

interface ChainAction { pkgPath: string; func: string; args: string[]; caller: string; }
interface GasPrice { amount: number; denom: string; gas: number; } // the realm's minimum, when available

interface SubmitResponse { id: string; commitment: string; chainAction: ChainAction | null; gasPrice: GasPrice | null; }
interface ConfirmResponse { chainAnchored: boolean; chainUpdatedSeq?: number; }

export function SubmissionWizard({
  serviceCode, resumeId,
}: { serviceCode: RequestServiceCode; resumeId?: string }) {
  const router = useRouter();
  const wallet = useWallet();
  const ui = SERVICE_UI[serviceCode];
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const navigatingAway = useRef(false);

  // A brief guard: a "submitted but not anchored" state means the student
  // navigated away mid-flow. We don't broadcast a new tx automatically.
  useEffect(() => {
    if (stage.kind === "done" && !navigatingAway.current) {
      navigatingAway.current = true;
      router.push(`/student/requests/${stage.id}`);
    }
  }, [stage, router]);

  const signAndConfirm = useCallback(async (id: string, commitment: string, chainAction: ChainAction, gasPrice: GasPrice | null) => {
    setStage({ kind: "signing", id, commitment, chainAction, gasPrice: gasPrice ?? { amount: 1, denom: "ugnot", gas: 1 } });
    // Use the chain's minimum gas price when known, otherwise let Adena estimate.
    const gasWanted = 1_000_000;
    const gasFee = gasPrice ? Math.max(1, Math.round((gasPrice.amount * gasWanted) / gasPrice.gas)) : 1;
    const outcome = await wallet.doContract({
      caller: chainAction.caller,
      pkgPath: chainAction.pkgPath,
      func: chainAction.func,
      args: chainAction.args,
      gasFee, gasWanted,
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
    setStage({ kind: "confirming", id, commitment, txHash: outcome.hash });
    try {
      let response: ConfirmResponse | null = null;
      // The server reads the chain; on freshly-broadcast transactions it may
      // not be visible yet. Retry a few times.
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          response = await fetchJson<ConfirmResponse>(`/api/requests/${id}/confirm`, {
            method: "POST", body: { txHash: outcome.hash ?? undefined },
          });
          if (response.chainAnchored) break;
        } catch (error) {
          if (error instanceof ApiRequestError && error.code === "CHAIN_STATE_MISMATCH") {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          throw error;
        }
      }
      if (!response?.chainAnchored) {
        setStage({
          kind: "error", id, commitment, chainAction, recoverable: true,
          message: "Your transaction was sent but the network hasn't confirmed it yet. You can retry from the request page.",
        });
        return;
      }
      setStage({ kind: "done", id, commitment });
    } catch (error) {
      setStage({
        kind: "error", id, commitment, chainAction, recoverable: true,
        message: error instanceof Error ? error.message : "Couldn't confirm anchoring.",
      });
    }
  }, [wallet]);

  const onSubmit = useCallback(async (payload: unknown) => {
    setStage({ kind: "saving" });
    try {
      const res = await fetchJson<SubmitResponse>("/api/requests", {
        method: "POST", body: { serviceCode, payload },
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
        setStage({
          kind: "error", id: null, commitment: null, recoverable: false,
          message: error.message, code: error.code,
        });
      } else {
        setStage({ kind: "error", id: null, commitment: null, recoverable: false, message: "Submission failed." });
      }
    }
  }, [serviceCode, signAndConfirm]);

  const retry = useCallback(() => {
    if (stage.kind !== "error" || !stage.id || !stage.commitment || !stage.chainAction) return;
    void signAndConfirm(stage.id, stage.commitment, stage.chainAction, null);
  }, [stage, signAndConfirm]);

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
            disabled={stage.kind !== "form"}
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

