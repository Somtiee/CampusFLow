// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_LOGIN_VIEWS } from "@/components/design/sample-data";
import { ToastProvider } from "@/components/ui/toast";
import { axeViolations } from "@/test/axe";
import { WalletFlowPanel, type WalletFlowHandlers } from "./wallet-flow-panel";

const expected = { chainId: "onyx-1", networkName: "Gno Onyx Testnet" };

function handlers(): WalletFlowHandlers {
  return {
    onConnect: vi.fn(),
    onDisconnect: vi.fn(),
    onSwitchNetwork: vi.fn(),
    onAddNetwork: vi.fn(),
    onSignIn: vi.fn(),
    onRetrySignIn: vi.fn(),
    onContinue: vi.fn(),
    onSignOut: vi.fn(),
    onReload: vi.fn(),
  };
}

function renderPanel(view: (typeof SAMPLE_LOGIN_VIEWS)[number]["view"], h = handlers()) {
  const utils = render(
    <ToastProvider>
      <WalletFlowPanel view={view} expected={expected} handlers={h} />
    </ToastProvider>,
  );
  return { ...utils, h };
}

describe("WalletFlowPanel", () => {
  it.each(SAMPLE_LOGIN_VIEWS.map((s) => [s.code, s.label, s.view] as const))(
    "state %s (%s) renders a titled, accessible panel with a way forward",
    async (_code, _label, view) => {
      const { container } = renderPanel(view);
      expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
      // Every state except "authenticating" (which waits on Adena with a visible
      // step list) offers at least one action.
      if (view.kind !== "authenticating") expect(screen.getAllByRole("button").length + screen.queryAllByRole("link").length).toBeGreaterThan(0);
      expect(await axeViolations(container)).toEqual([]);
    },
  );

  it("never shows an unbounded spinner without explanatory text", () => {
    renderPanel({ kind: "connecting" });
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for Adena");
  });

  it("wires the primary action of each step", async () => {
    const { h, rerender } = renderPanel({ kind: "disconnected", lost: false });
    fireEvent.click(screen.getByRole("button", { name: "Connect with Adena" }));
    expect(h.onConnect).toHaveBeenCalledOnce();

    rerender(
      <ToastProvider>
        <WalletFlowPanel
          view={{ kind: "network-mismatch", current: { chainId: "test5", networkName: "Gno Testnet 5", rpcUrl: "" }, switchStatus: "idle" }}
          expected={expected}
          handlers={h}
        />
      </ToastProvider>,
    );
    // The panel crossfades between states, so the new state mounts after the old one exits.
    fireEvent.click(await screen.findByRole("button", { name: "Switch to Gno Onyx Testnet" }));
    expect(h.onSwitchNetwork).toHaveBeenCalledOnce();
  });

  it("names both networks on a mismatch and never offers sign-in there", () => {
    renderPanel({ kind: "network-mismatch", current: { chainId: "test5", networkName: "Gno Testnet 5", rpcUrl: "" }, switchStatus: "idle" });
    expect(screen.getByText("onyx-1")).toBeInTheDocument();
    expect(screen.getByText("test5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
  });

  it("offers adding the network when Adena doesn't know it", () => {
    const { h } = renderPanel({ kind: "network-mismatch", current: { chainId: "test5", networkName: "Gno Testnet 5", rpcUrl: "" }, switchStatus: "unadded" });
    fireEvent.click(screen.getByRole("button", { name: "Add Gno Onyx Testnet to Adena" }));
    expect(h.onAddNetwork).toHaveBeenCalledOnce();
  });

  it("shows the error code when authentication fails", () => {
    renderPanel({ kind: "auth-failed", code: "INVALID_SIGNATURE", message: "The wallet signature couldn't be verified.", account: null });
    expect(screen.getByText(/INVALID_SIGNATURE/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
