// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { axeViolations } from "@/test/axe";
import { feeFor } from "@/lib/wallet/fee";
import { RegistrationPanel } from "./registration-panel";
import type { RegistrationState } from "@/lib/onboarding/registration-state";
import type { PreparedRegistration, RegistrationStage } from "./use-registration";

/**
 * The registration panel is presentational, so these tests pin what the
 * applicant is told: a pending transaction is never called a success, and a
 * transaction reference is shown only when the server returned one.
 */

const ADDRESS = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const COMMITMENT = "a".repeat(64);
const GAS_PRICE = { amount: 1, denom: "ugnot", gas: 1 };

const prepared: PreparedRegistration = {
  applicationId: "6f1c3f4e-8a4b-4f6e-9f0e-2d1b3c4d5e6f",
  kind: "STUDENT",
  commitment: COMMITMENT,
  call: {
    pkgPath: "gno.land/r/campusflow/testonly",
    func: "RegisterStudent",
    args: [COMMITMENT],
    caller: ADDRESS,
  },
  gasPrice: GAS_PRICE,
};

function renderPanel(stage: RegistrationStage, state: RegistrationState = "AWAITING_SIGNATURE") {
  return render(
    <ToastProvider>
      <RegistrationPanel
        stage={stage}
        state={state}
        address={ADDRESS}
        networkName="Gno Onyx Testnet"
        chainId="onyx-1"
        onExpectedNetwork
        onSign={vi.fn()}
        onRecheck={vi.fn()}
        onRetry={vi.fn()}
        onReviewAgain={vi.fn()}
      />
    </ToastProvider>,
  );
}

describe("registration review", () => {
  it("shows the server-prepared call, network and fee, and no success yet", async () => {
    const fee = feeFor("RegisterStudent", GAS_PRICE);
    const { container } = renderPanel({ kind: "review", prepared, fee });

    expect(screen.getByText("Register your student wallet")).toBeInTheDocument();
    expect(screen.getByText("RegisterStudent")).toBeInTheDocument();
    expect(screen.getByText("Register this wallet as a student applicant")).toBeInTheDocument();
    expect(screen.getByText(/Gno Onyx Testnet/, { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/up to/)).toBeInTheDocument();
    expect(screen.getByText("None")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign registration in Adena" })).toBeEnabled();
    expect(screen.queryByText("Wallet registered on chain")).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("never opens the wallet with a guessed fee", () => {
    const fee = feeFor("RegisterStudent", null);
    renderPanel({ kind: "review", prepared, fee });
    expect(screen.getByRole("button", { name: "Sign registration in Adena" })).toBeDisabled();
    expect(screen.getByText(/guessed amount/)).toBeInTheDocument();
    expect(screen.queryByText(/up to/)).not.toBeInTheDocument();
  });
});

describe("pending and confirmed are different", () => {
  it("labels a broadcast transaction as pending, not confirmed", () => {
    renderPanel({ kind: "confirming", prepared, txHash: "ab".repeat(32) });
    expect(screen.getByText("Pending — waiting for the network")).toBeInTheDocument();
    expect(screen.getByText(/not a confirmation yet/)).toBeInTheDocument();
    expect(screen.queryByText("Wallet registered on chain")).not.toBeInTheDocument();
  });

  it("confirms registration but still asks for institutional verification", () => {
    renderPanel(
      {
        kind: "confirmed",
        prepared,
        txHash: "ab".repeat(32),
        txStatus: "VERIFIED",
      },
      "PENDING_INSTITUTIONAL_VERIFICATION",
    );
    expect(screen.getByText("Wallet registered on chain")).toBeInTheDocument();
    expect(screen.getByText("Pending institutional verification.")).toBeInTheDocument();
    expect(screen.getByText(/must approve your registration separately/)).toBeInTheDocument();
  });

  it("shows no invented transaction reference when the node returned none", () => {
    renderPanel({ kind: "confirmed", prepared, txHash: null, txStatus: "UNRECONCILED" });
    expect(screen.getByText(/hasn't returned the transaction reference yet/)).toBeInTheDocument();
    expect(screen.queryByText(/^Transaction /)).not.toBeInTheDocument();
  });
});

describe("changed wallet account", () => {
  it("blocks signing when Adena reports a different account than the session", () => {
    render(
      <ToastProvider>
        <RegistrationPanel
          stage={{ kind: "review", prepared, fee: feeFor("RegisterStudent", GAS_PRICE) }}
          state="AWAITING_SIGNATURE"
          address={ADDRESS}
          connectedAddress="g1anotherwalletaddress0000000000000000000000"
          networkName="Gno Onyx Testnet"
          chainId="onyx-1"
          onExpectedNetwork
          onSign={vi.fn()}
          onRecheck={vi.fn()}
          onRetry={vi.fn()}
          onReviewAgain={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(screen.getByText("Your wallet account changed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign registration in Adena" })).not.toBeInTheDocument();
    expect(screen.getByText("Different account connected")).toBeInTheDocument();
  });

  it("asks the applicant to reconnect when the wallet disconnects", () => {
    render(
      <ToastProvider>
        <RegistrationPanel
          stage={{ kind: "review", prepared, fee: feeFor("RegisterStudent", GAS_PRICE) }}
          state="WALLET_DISCONNECTED"
          address={ADDRESS}
          walletConnected={false}
          networkName="Gno Onyx Testnet"
          chainId="onyx-1"
          onExpectedNetwork={false}
          onSign={vi.fn()}
          onRecheck={vi.fn()}
          onRetry={vi.fn()}
          onReviewAgain={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(screen.getByText("Reconnect your wallet to continue")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign registration in Adena" })).not.toBeInTheDocument();
  });
});

describe("failures and recovery", () => {
  it("does not present a failure as success", () => {
    renderPanel({ kind: "failed", prepared, message: "You declined the transaction in Adena. Nothing was registered." });
    expect(screen.getByText("Registration not sent")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was registered/)).toBeInTheDocument();
    expect(screen.queryByText("Wallet registered on chain")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review and try again" })).toBeInTheDocument();
  });

  it("offers a realm check without broadcasting anything", () => {
    renderPanel({
      kind: "recovery",
      prepared,
      message: "The chain hasn't settled this request yet.",
      canResend: false,
      canRecheck: true,
      txHash: null,
    });
    expect(screen.getByRole("button", { name: "Check the realm" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign the same registration again" })).not.toBeInTheDocument();
    expect(screen.getByText(/No new transaction is sent automatically/)).toBeInTheDocument();
  });

  it("allows the same registration to be signed again only after an authoritative absence", () => {
    renderPanel({
      kind: "recovery",
      prepared,
      message: "The realm holds no registration for this wallet.",
      canResend: true,
      canRecheck: true,
      txHash: null,
    });
    expect(screen.getByRole("button", { name: "Sign the same registration again" })).toBeInTheDocument();
  });
});
