"use client";

import { CheckCircle2, Clock3, Hourglass, Loader2, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyAddress } from "@/components/wallet/copy-address";
import { NetworkBadge } from "@/components/wallet/network-badge";
import { WalletAvatar } from "@/components/wallet/wallet-avatar";
import type { SessionSummary } from "@/lib/auth/principal";
import { gnoNetwork } from "@/lib/config/network";
import {
  REGISTRATION_STATE_LABELS,
  deriveRegistrationState,
  needsInstitutionalVerification,
  type RegistrationActivity,
  type RegistrationState,
} from "@/lib/onboarding/registration-state";
import { cn } from "@/lib/utils/cn";
import type { Fee } from "@/lib/wallet/fee";
import { useWallet } from "@/components/wallet/wallet-provider";
import {
  useRegistration,
  type PreparedRegistration,
  type RegistrationKind,
  type RegistrationStage,
} from "./use-registration";

type Authenticated = Extract<SessionSummary, { authenticated: true }>;

/** Maps the client transaction stage onto the registration-state model. */
function activityOf(stage: RegistrationStage): RegistrationActivity | null {
  switch (stage.kind) {
    case "preparing":
      return { kind: "submitting" };
    case "review":
    case "signing":
      return { kind: "awaiting-signature" };
    case "confirming":
      return { kind: "registration-pending" };
    case "confirmed":
      return { kind: "registration-confirmed" };
    case "recovery":
      return { kind: "recovery-required" };
    case "failed":
      return { kind: "failed" };
    default:
      return null;
  }
}

const STATE_TONE: Readonly<Record<RegistrationState, Tone>> = {
  WALLET_DISCONNECTED: "warning",
  AUTHENTICATED: "info",
  APPLICATION_IN_PROGRESS: "info",
  AWAITING_SIGNATURE: "info",
  REGISTRATION_PENDING: "pending",
  REGISTRATION_CONFIRMED: "success",
  PENDING_INSTITUTIONAL_VERIFICATION: "pending",
  VERIFIED: "success",
  REJECTED: "danger",
  FAILED: "danger",
  RECOVERY_REQUIRED: "warning",
};

const PURPOSE: Readonly<Record<RegistrationKind, string>> = {
  STUDENT: "Register this wallet as a student applicant",
  STAFF: "Register this wallet as a staff applicant",
};

/**
 * The on-chain registration step. It only ever shows the call the SERVER
 * prepared; success appears only after the server re-read the realm.
 */
export function RegistrationStep({
  initial,
  summary,
  onBack,
}: {
  initial?: PreparedRegistration | null;
  summary: Authenticated;
  onBack?: () => void;
}) {
  const { wallet } = useWallet();
  const registration = useRegistration(initial);
  const walletConnected = wallet.status === "connected" && Boolean(wallet.account);
  const connectedAddress =
    wallet.status === "connected" && wallet.account ? wallet.account.address : null;

  const state = deriveRegistrationState({
    walletConnected,
    authenticated: true,
    accessState: summary.accessState,
    open: summary.onboarding.open
      ? { kind: summary.onboarding.open.kind, chainRegistered: summary.onboarding.open.chainRegistered }
      : null,
    lastDecision: summary.onboarding.lastDecision,
    activity: activityOf(registration.stage),
  });

  return (
    <RegistrationPanel
      stage={registration.stage}
      state={state}
      address={summary.address}
      connectedAddress={connectedAddress}
      walletConnected={walletConnected}
      networkName={wallet.network?.networkName ?? gnoNetwork.networkName}
      chainId={wallet.network?.chainId ?? summary.chainId}
      onExpectedNetwork={(wallet.network?.chainId ?? summary.chainId) === summary.chainId}
      kind={summary.onboarding.open?.kind}
      onSign={() => void registration.sign()}
      onRecheck={() => void registration.recheck()}
      onRetry={registration.retry}
      onReviewAgain={registration.reviewAgain}
      onBack={onBack}
    />
  );
}

export function RegistrationPanel({
  stage,
  state,
  address,
  connectedAddress,
  walletConnected = true,
  networkName,
  chainId,
  onExpectedNetwork,
  kind,
  onSign,
  onRecheck,
  onRetry,
  onReviewAgain,
  onBack,
}: {
  stage: RegistrationStage;
  state: RegistrationState;
  address: string;
  /** The account Adena currently reports, when connected. */
  connectedAddress?: string | null;
  walletConnected?: boolean;
  networkName: string;
  chainId: string;
  onExpectedNetwork: boolean;
  kind?: RegistrationKind;
  onSign: () => void;
  onRecheck: () => void;
  onRetry: () => void;
  onReviewAgain: () => void;
  onBack?: () => void;
}) {
  const prepared = "prepared" in stage ? stage.prepared : null;
  const registrationKind = prepared?.kind ?? kind ?? "STUDENT";
  const fee: Fee | null = stage.kind === "review" ? stage.fee : null;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-teal-700 dark:text-teal-300">Step 6 of 7</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-ink">
            {registrationKind === "STUDENT" ? "Register your student wallet" : "Register your staff wallet"}
          </h1>
        </div>
        <Badge tone={STATE_TONE[state]} dot>
          {REGISTRATION_STATE_LABELS[state]}
        </Badge>
      </div>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-secondary">
        Your wallet is your CampusFlow identity. Registering it is one blockchain transaction on the test network. Your private
        details stay off-chain — only a private commitment (a one-way fingerprint) is written to your institution&apos;s
        registry.
      </p>

      <WalletIdentity
        address={address}
        connectedAddress={connectedAddress}
        walletConnected={walletConnected}
        networkName={networkName}
        chainId={chainId}
        matches={onExpectedNetwork}
      />

      <dl className="mt-5 divide-y divide-line rounded-xl border border-line bg-surface text-sm shadow-xs">
        <Row term="Purpose" value={PURPOSE[registrationKind]} />
        <Row
          term="Realm function"
          value={<code className="font-mono text-xs">{prepared?.call.func ?? (registrationKind === "STUDENT" ? "RegisterStudent" : "RegisterStaff")}</code>}
        />
        <Row
          term="Network"
          value={
            <>
              {networkName} <span className="font-mono text-xs text-ink-tertiary">({chainId})</span>
            </>
          }
        />
        <Row term="CampusFlow fee" value="None" />
        <Row term="Network fee (max)" value={fee ? <FeeValue fee={fee} /> : "Shown before you sign"} />
        <Row term="Institutional approval" value="Required separately" />
      </dl>

      <p className="mt-3 text-xs leading-relaxed text-ink-tertiary">
        Network fees are paid in testnet GNOT. The chain may also lock a small refundable deposit for the new record; Adena
        shows the exact amount before you approve. This is a test network: no real funds are involved.
      </p>

      <div className="mt-6">
        {!walletConnected ? (
          <Alert tone="warning" title="Reconnect your wallet to continue">
            Adena isn&apos;t connected to this page, so your registration can&apos;t be signed. Reconnect the same account
            you signed in with. Nothing has been sent.
          </Alert>
        ) : connectedAddress && connectedAddress !== address ? (
          <Alert tone="danger" title="Your wallet account changed">
            Adena is now signing with a different account than the one your session was created for. Sign in again with the
            account you want to register. Nothing has been sent.
          </Alert>
        ) : (
          <StageBody
            stage={stage}
            fee={fee}
            prepared={prepared}
            state={state}
            onSign={onSign}
            onRecheck={onRecheck}
            onRetry={onRetry}
            onReviewAgain={onReviewAgain}
            onBack={onBack}
          />
        )}
      </div>
    </div>
  );
}

function StageBody({
  stage,
  fee,
  prepared,
  state,
  onSign,
  onRecheck,
  onRetry,
  onReviewAgain,
  onBack,
}: {
  stage: RegistrationStage;
  fee: Fee | null;
  prepared: PreparedRegistration | null;
  state: RegistrationState;
  onSign: () => void;
  onRecheck: () => void;
  onRetry: () => void;
  onReviewAgain: () => void;
  onBack?: () => void;
}) {
  switch (stage.kind) {
    case "idle":
      return (
        <Alert tone="info" title="Nothing to sign yet">
          There&apos;s no open application for this wallet on this device. Reload the page to check again.
        </Alert>
      );
    case "loading":
      return <Working label="Loading your prepared registration…" />;
    case "preparing":
      return <Working label="Saving your details privately…" />;
    case "review":
      return (
        <div className="space-y-3">
          <p className="text-sm text-ink-secondary">
            Review the details above, then approve the transaction in Adena. Nothing is registered until the network
            confirms it.
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button
              size="lg"
              fullWidth
              leadingIcon={<Wallet className="size-4" />}
              onClick={onSign}
              disabled={!fee || !fee.known}
            >
              Sign registration in Adena
            </Button>
            {onBack && (
              <Button size="lg" variant="ghost" onClick={onBack}>
                Cancel
              </Button>
            )}
          </div>
          {fee && !fee.known && (
            <p className="text-sm text-danger">
              The network fee can&apos;t be established right now, so the wallet won&apos;t be opened with a guessed amount.
              Nothing was sent.
            </p>
          )}
        </div>
      );
    case "signing":
      return <Working label="Approve the registration in Adena…" />;
    case "confirming":
      return (
        <Alert tone="info" title="Pending — waiting for the network" live>
          <p>
            The transaction was sent. CampusFlow is reading the realm to confirm it was recorded — this is not a confirmation
            yet.
          </p>
          {stage.txHash ? (
            <p className="mt-1 font-mono text-xs text-ink-tertiary">Reference {stage.txHash.slice(0, 16)}…</p>
          ) : (
            <p className="mt-1 text-xs text-ink-tertiary">Adena didn&apos;t return a transaction reference.</p>
          )}
        </Alert>
      );
    case "confirmed":
      return (
        <Alert tone="success" title="Wallet registered on chain">
          <p className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              The realm recorded your registration. This confirms the <strong>blockchain step only</strong>.
            </span>
          </p>
          {stage.txHash ? (
            <p className="mt-1 font-mono text-xs">Transaction {stage.txHash.slice(0, 20)}…</p>
          ) : (
            <p className="mt-1 text-xs">The network hasn&apos;t returned the transaction reference yet; it is recorded when available.</p>
          )}
          {needsInstitutionalVerification(state) && (
            <p className="mt-2 flex items-start gap-2 text-sm">
              <Clock3 className="mt-0.5 size-4 shrink-0 text-pending" aria-hidden />
              <span>
                <strong className="text-ink">Pending institutional verification.</strong> Your institution must approve your
                registration separately. Being registered on-chain does not make you a verified student or staff member.
              </span>
            </p>
          )}
        </Alert>
      );
    case "recovery":
      return (
        <Alert tone="warning" title="Registration not confirmed yet">
          <p className="flex items-start gap-2">
            <Hourglass className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{stage.message}</span>
          </p>
          {stage.txHash && (
            <p className="mt-1 font-mono text-xs text-ink-tertiary">Reference {stage.txHash.slice(0, 16)}…</p>
          )}
          <p className="mt-2 text-xs text-ink-tertiary">
            No new transaction is sent automatically. Checking the realm never broadcasts anything.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {stage.canRecheck && (
              <Button size="sm" variant="secondary" leadingIcon={<RefreshCw className="size-4" />} onClick={onRecheck}>
                Check the realm
              </Button>
            )}
            {stage.canResend && (
              <Button size="sm" onClick={onRetry} leadingIcon={<Wallet className="size-4" />}>
                Sign the same registration again
              </Button>
            )}
          </div>
        </Alert>
      );
    case "failed":
      return (
        <Alert tone="danger" title="Registration not sent">
          <p>{stage.message}</p>
          {stage.fields && (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {Object.values(stage.fields).map((field) => (
                <li key={field}>{field}</li>
              ))}
            </ul>
          )}
          {prepared && (
            <div className="mt-3">
              <Button size="sm" variant="secondary" leadingIcon={<ShieldCheck className="size-4" />} onClick={onReviewAgain}>
                Review and try again
              </Button>
            </div>
          )}
        </Alert>
      );
  }
}

function WalletIdentity({
  address,
  connectedAddress,
  walletConnected,
  networkName,
  chainId,
  matches,
}: {
  address: string;
  connectedAddress?: string | null;
  walletConnected?: boolean;
  networkName: string;
  chainId: string;
  matches: boolean;
}) {
  const connectionLabel = !walletConnected
    ? "Wallet not connected"
    : connectedAddress && connectedAddress !== address
      ? "Different account connected"
      : "Wallet connected";
  return (
    <div className="mt-6 rounded-xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        <WalletAvatar address={address} />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-ink-tertiary">Signing wallet</p>
          <CopyAddress address={address} className="-ml-1.5" />
        </div>
        <NetworkBadge name={networkName} chainId={chainId} matches={matches} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-tertiary">
        <span
          aria-hidden
          className={cn(
            "size-1.5 rounded-full",
            connectionLabel === "Wallet connected" ? "bg-success" : "bg-warning",
          )}
        />
        {connectionLabel}
      </p>
    </div>
  );
}

function FeeValue({ fee }: { fee: Fee }) {
  if (!fee.known) {
    return <span className="text-warning">Unavailable — nothing can be sent</span>;
  }
  const denom = fee.denom === "ugnot" ? "GNOT" : fee.denom;
  const gnot = (fee.gasFee / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 6 });
  return (
    <span>
      up to {gnot} {denom}{" "}
      <span className="text-ink-tertiary">
        ({fee.gasFee.toLocaleString()} {fee.denom} for {fee.gasWanted.toLocaleString()} gas)
      </span>
    </span>
  );
}

function Row({ term, value }: { term: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className="shrink-0 text-ink-secondary">{term}</dt>
      <dd className="min-w-0 text-right text-ink">{value}</dd>
    </div>
  );
}

function Working({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-ink-secondary" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}
    </p>
  );
}
