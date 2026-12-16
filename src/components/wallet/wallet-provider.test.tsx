// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveLoginView } from "@/lib/wallet/login-view";
import { OTHER, connected, createFakeAdapter, installFakeSessionApi, signedInAs } from "@/test/fake-wallet";
import { WalletProvider, useWallet } from "./wallet-provider";

const A = "g1sample0000000000000000000000000000qqqqqq";
const B = "g1sample1111111111111111111111111111zzzzzz";

function Probe() {
  const w = useWallet();
  const session = w.session.status === "ready" ? w.session.summary : null;
  const view = deriveLoginView({ wallet: w.wallet, onExpectedNetwork: w.onExpectedNetwork, auth: w.auth, session });
  return (
    <div>
      <p data-testid="view">{view.kind}</p>
      <p data-testid="session">{session ? (session.authenticated ? session.address : "anonymous") : "loading"}</p>
      <p data-testid="signout">{w.lastSignOut ?? "none"}</p>
      <button onClick={() => void w.connect()}>connect</button>
      <button onClick={() => void w.switchToExpectedNetwork()}>switch</button>
    </div>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("WalletProvider", () => {
  it("reports Adena as not installed after giving the extension time to inject", async () => {
    installFakeSessionApi({ authenticated: false });
    const fake = createFakeAdapter({ detection: { status: "not-installed" } });
    render(
      <WalletProvider adapter={fake.adapter}>
        <Probe />
      </WalletProvider>,
    );
    expect(screen.getByTestId("view")).toHaveTextContent("detecting");
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("not-installed"), { timeout: 4000 });
  });

  it("refuses the wrong chain until Adena switches to the expected one", async () => {
    installFakeSessionApi({ authenticated: false });
    const fake = createFakeAdapter({ probe: connected(A, OTHER) });
    render(
      <WalletProvider adapter={fake.adapter}>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("disconnected"));
    fireEvent.click(screen.getByText("connect"));
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("network-mismatch"));

    fake.state.probe = connected(A);
    fireEvent.click(screen.getByText("switch"));
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("ready"));
    expect(fake.adapter.switchNetwork).toHaveBeenCalledWith("onyx-1");
  });

  it("ends the server session when the active Adena account changes", async () => {
    window.localStorage.setItem("campusflow.wallet.autoconnect", "1");
    const api = installFakeSessionApi(signedInAs(A));
    const fake = createFakeAdapter({ probe: connected(A) });
    render(
      <WalletProvider adapter={fake.adapter}>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("signed-in"));

    fake.state.probe = connected(B);
    act(() => fake.emitAccountChange(B));

    await waitFor(() => expect(screen.getByTestId("signout")).toHaveTextContent("account-changed"));
    expect(screen.getByTestId("session")).toHaveTextContent("anonymous");
    expect(api.calls).toContain("POST /api/auth/logout");
    expect(screen.getByTestId("view")).toHaveTextContent("ready"); // F: new account, must sign in again
  });

  it("ends the server session when the wallet disconnects unexpectedly", async () => {
    window.localStorage.setItem("campusflow.wallet.autoconnect", "1");
    const api = installFakeSessionApi(signedInAs(A));
    const fake = createFakeAdapter({ probe: connected(A) });
    render(
      <WalletProvider adapter={fake.adapter}>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("signed-in"));

    fake.state.probe = { kind: "not-connected" };
    act(() => fake.emitConnection("disconnect"));

    await waitFor(() => expect(screen.getByTestId("signout")).toHaveTextContent("wallet-disconnected"));
    expect(api.calls).toContain("POST /api/auth/logout");
    expect(screen.getByTestId("view")).toHaveTextContent("disconnected");
  });

  it("does not treat a connected wallet as a session", async () => {
    installFakeSessionApi({ authenticated: false });
    const fake = createFakeAdapter({ probe: connected(A) });
    render(
      <WalletProvider adapter={fake.adapter}>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("disconnected"));
    fireEvent.click(screen.getByText("connect"));
    await waitFor(() => expect(screen.getByTestId("view")).toHaveTextContent("ready"));
    expect(screen.getByTestId("session")).toHaveTextContent("anonymous");
  });
});
