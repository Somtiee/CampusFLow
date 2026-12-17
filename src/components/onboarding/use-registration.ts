"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/wallet/wallet-provider";
import { ApiRequestError, fetchJson } from "@/lib/http/fetch-json";
import { feeFor, gasPriceFromErrorBody, signableFee, type Fee, type GasPrice } from "@/lib/wallet/fee";
import {
  decideRegistrationRecovery,
  recoveryStopMessage,
  recoveryWaitMessage,
  registrationResendMessage,
  walletFailureNeedsVerification,
} from "@/lib/wallet/recovery";

/**
 * The wallet-registration transaction (RegisterStudent / RegisterStaff), as
 * the applicant experiences it:
 *
 *   loading      an open application exists; asking the server for its prepared call
 *   preparing    the form details are being saved off-chain
 *   review       the server-issued call, network and fee are shown; nothing is sent
 *   signing      Adena is open
 *   confirming   broadcast; the server re-reads the realm (labelled pending)
 *   confirmed    the realm's own audit entry proves the registration; only now
 *                is success shown
 *   recovery     the outcome is uncertain. Nothing is ever re-signed
 *                automatically; only "check the realm" is offered.
 *   failed       definitively not sent (declined, wrong network, no fee, …)
 *
 * The call always comes from the server. The browser never builds a Gno call
 * and never supplies a role or an address argument.
 */

export interface RealmCall {
  pkgPath: string;
  func: string;
  args: string[];
  caller: string;
}

export type RegistrationKind = "STUDENT" | "STAFF";

export interface PreparedRegistration {
  applicationId: string;
  kind: RegistrationKind;
  commitment: string;
  call: RealmCall;
  gasPrice: GasPrice | null;
}

export type RegistrationStage =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "preparing" }
  | { kind: "review"; prepared: PreparedRegistration; fee: Fee }
  | { kind: "signing"; prepared: PreparedRegistration }
  | { kind: "confirming"; prepared: PreparedRegistration; txHash: string | null }
  | { kind: "confirmed"; prepared: PreparedRegistration; txHash: string | null; txStatus: "VERIFIED" | "UNRECONCILED" }
  | {
      kind: "recovery";
      prepared: PreparedRegistration;
      message: string;
      /** Authoritative absence: the same call may be signed again. */
      canResend: boolean;
      canRecheck: boolean;
      /** The last hash Adena returned; kept so a recheck can correlate it. */
      txHash: string | null;
    }
  | {
      kind: "failed";
      prepared: PreparedRegistration | null;
      message: string;
      fields?: Record<string, string>;
    };

interface SubmitResponse {
  id: string;
  kind: RegistrationKind;
  commitment: string;
  chainAction: RealmCall | null;
  gasPrice: GasPrice | null;
}

export interface DepartmentOption { code: string; name: string; active: boolean }

interface OpenApplicationResponse {
  open: {
    id: string;
    kind: RegistrationKind;
    commitment: string;
    chainRegistered: boolean;
    chainAction: RealmCall | null;
    gasPrice: GasPrice | null;
    reviewerNote?: string | null;
    withdrawalAction?: RealmCall | null;
    withdrawalGasPrice?: GasPrice | null;
  } | null;
  departments?: DepartmentOption[];
}

interface ConfirmResponse {
  chainRegistered: true;
  txHash: string | null;
  txStatus: "VERIFIED" | "UNRECONCILED";
}

export type PrepareResult =
  | { status: "prepared"; prepared: PreparedRegistration }
  /** The server already has an open application: resume it instead of a second one. */
  | { status: "already-open" }
  | { status: "invalid"; fields?: Record<string, string>; error?: string };

export const REGISTRY_UNCONFIGURED =
  "CampusFlow's on-chain registry isn't configured on this server, so no wallet can register right now. Your private details were saved; contact an administrator.";

export function preparedFrom(response: SubmitResponse | OpenApplicationResponse["open"]): PreparedRegistration | null {
  if (!response || !response.chainAction) return null;
  return {
    applicationId: response.id,
    kind: response.kind,
    commitment: response.commitment,
    call: response.chainAction,
    gasPrice: response.gasPrice,
  };
}

/** Saves the private details and returns the exact call the server prepared. */
export async function prepareRegistration(
  kind: RegistrationKind,
  details: Record<string, unknown>,
): Promise<PrepareResult> {
  try {
    const res = await fetchJson<SubmitResponse>("/api/onboarding/verification", {
      method: "POST",
      body: { kind, details },
    });
    const prepared = preparedFrom(res);
    return prepared ? { status: "prepared", prepared } : { status: "invalid", error: REGISTRY_UNCONFIGURED };
  } catch (error) {
    if (error instanceof ApiRequestError) {
      if (error.code === "REQUEST_ALREADY_OPEN" || error.code === "ALREADY_AFFILIATED") {
        return { status: "already-open" };
      }
      return {
        status: "invalid",
        fields: error.fields,
        error: error.fields ? undefined : error.message,
      };
    }
    return { status: "invalid", error: "Something went wrong while saving your details. Try again." };
  }
}

const WALLET_COPY: Record<string, string> = {
  rejected: "You declined the transaction in Adena. Nothing was registered and nothing changed.",
  "insufficient-balance": "The wallet doesn't have enough testnet GNOT for the network fee. Nothing was sent.",
  "network-mismatch": "Adena is on a different network. Switch to the CampusFlow network and try again.",
  unsupported: "This version of Adena can't send transactions. Update Adena and try again.",
};

const CONFIRM_ATTEMPTS = 7;

/** A registration whose call was prepared earlier (reload, another tab). */
export function useRegistration(initial?: PreparedRegistration | null) {
  const { doContract, refreshSession } = useWallet();
  const [stage, setStage] = useState<RegistrationStage>(() =>
    initial ? { kind: "review", prepared: initial, fee: feeFor(initial.call.func, initial.gasPrice) } : { kind: "loading" },
  );
  const loaded = useRef(Boolean(initial));

  const confirm = useCallback(
    async (prepared: PreparedRegistration, txHash: string | null) => {
      setStage({ kind: "confirming", prepared, txHash });
      for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt++) {
        try {
          const res = await fetchJson<ConfirmResponse>("/api/onboarding/verification/registration", {
            method: "POST",
            body: { txHash: txHash ?? undefined },
          });
          setStage({ kind: "confirmed", prepared, txHash: res.txHash, txStatus: res.txStatus });
          await refreshSession();
          return;
        } catch (error) {
          if (
            error instanceof ApiRequestError &&
            (error.code === "CHAIN_STATE_MISMATCH" || error.code === "CHAIN_UNAVAILABLE")
          ) {
            // The realm hasn't settled it yet. Keep checking; never re-sign.
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          if (error instanceof ApiRequestError) {
            const decision = decideRegistrationRecovery({ status: "failed", code: error.code });
            if (decision.action === "resend") {
              // The server proved nothing was recorded. Reuse the SAME call;
              // the user must explicitly approve signing it again.
              const gasPrice = gasPriceFromErrorBody(error.body) ?? prepared.gasPrice;
              setStage({
                kind: "recovery",
                prepared: { ...prepared, gasPrice },
                message: registrationResendMessage(decision.reason),
                canResend: true,
                canRecheck: true,
                txHash,
              });
              return;
            }
            setStage({
              kind: "recovery",
              prepared,
              message: decision.action === "stop" ? recoveryStopMessage(error.code) : recoveryWaitMessage(error.code),
              canResend: false,
              canRecheck: decision.action !== "stop",
              txHash,
            });
            return;
          }
          setStage({
            kind: "recovery",
            prepared,
            message: "CampusFlow couldn't verify the on-chain registration, so nothing new was sent. Check again shortly.",
            canResend: false,
            canRecheck: true,
            txHash,
          });
          return;
        }
      }
      setStage({
        kind: "recovery",
        prepared,
        // The transaction may still be processing: a new signature could only
        // duplicate the work, so none is offered.
        message: recoveryWaitMessage("CHAIN_STATE_MISMATCH"),
        canResend: false,
        canRecheck: true,
        txHash,
      });
    },
    [refreshSession],
  );

  const sign = useCallback(async () => {
    if (stage.kind !== "review") return;
    const { prepared, fee } = stage;
    // No verified limit or no readable gas price: never open the wallet with a guess.
    const signable = signableFee(fee);
    if (!signable.ok) {
      setStage({ kind: "failed", prepared, message: signable.message });
      return;
    }
    setStage({ kind: "signing", prepared });
    const outcome = await doContract({
      caller: prepared.call.caller,
      pkgPath: prepared.call.pkgPath,
      func: prepared.call.func,
      args: prepared.call.args,
      gasFee: signable.gasFee,
      gasWanted: signable.gasWanted,
    });
    if (!outcome.ok) {
      if (walletFailureNeedsVerification(outcome.reason)) {
        // The broadcast errored after it may have been submitted. Ask the
        // realm later; do not send a second transaction.
        setStage({
          kind: "recovery",
          prepared,
          message:
            "Adena reported an error after the transaction may have been sent. CampusFlow won't send another one automatically. Check the realm to find out whether it landed.",
          canResend: false,
          canRecheck: true,
          txHash: null,
        });
        return;
      }
      setStage({
        kind: "failed",
        prepared,
        message: WALLET_COPY[outcome.reason] ?? outcome.message ?? "The registration wasn't sent.",
      });
      return;
    }
    await confirm(prepared, outcome.hash ?? null);
  }, [confirm, doContract, stage]);

  const load = useCallback(async () => {
    try {
      const res = await fetchJson<OpenApplicationResponse>("/api/onboarding/verification");
      const open = res.open;
      if (!open) {
        setStage({ kind: "idle" });
        return;
      }
      if (open.chainRegistered) {
        // Already registered: the parent refresh re-renders the pending step.
        await refreshSession();
        setStage({ kind: "idle" });
        return;
      }
      const prepared = preparedFrom(open);
      if (!prepared) {
        setStage({ kind: "failed", prepared: null, message: REGISTRY_UNCONFIGURED });
        return;
      }
      setStage({ kind: "review", prepared, fee: feeFor(prepared.call.func, prepared.gasPrice) });
    } catch (error) {
      setStage({
        kind: "failed",
        prepared: null,
        message: error instanceof Error ? error.message : "Couldn't load your registration.",
      });
    }
  }, [refreshSession]);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void load();
  }, [load]);

  /** Explicit "check the realm": never auto-signs, never invents a hash. */
  const recheck = useCallback(async () => {
    if (stage.kind !== "recovery") return;
    await confirm(stage.prepared, stage.txHash);
  }, [confirm, stage]);

  /** Re-open the review panel for the SAME call (authoritative absence only). */
  const retry = useCallback(() => {
    if (stage.kind !== "recovery" || !stage.canResend) return;
    const prepared = stage.prepared;
    setStage({ kind: "review", prepared, fee: feeFor(prepared.call.func, prepared.gasPrice) });
  }, [stage]);

  /**
   * After a definite failure (declined, wrong network, insufficient balance)
   * nothing was broadcast, so the same prepared call can be reviewed again.
   */
  const reviewAgain = useCallback(() => {
    if (stage.kind !== "failed" || !stage.prepared) return;
    const prepared = stage.prepared;
    setStage({ kind: "review", prepared, fee: feeFor(prepared.call.func, prepared.gasPrice) });
  }, [stage]);

  return { stage, sign, recheck, retry, reviewAgain, load };
}
