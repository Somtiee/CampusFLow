// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { OTHER, connected, createFakeAdapter, installFakeSessionApi, signedInAs } from "@/test/fake-wallet";
import { WalletGuard } from "./wallet-guard";
import { WalletProvider } from "./wallet-provider";

vi.mock("next/navigation", () => ({ usePathname: () => "/student/requests" }));

const A = "g1sample0000000000000000000000000000qqqqqq";
const B = "g1sample1111111111111111111111111111zzzzzz";

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function renderGuard(adapter: ReturnType<typeof createFakeAdapter>["adapter"]) {
  return render(
    <ToastProvider>
      <WalletProvider adapter={adapter}>
        <WalletGuard>
          <p>protected content</p>
        </WalletGuard>
      </WalletProvider>
    </ToastProvider>,
  );
}

describe("WalletGuard", () => {
  it("replaces the page with a sign-in prompt when the session is gone", async () => {
    installFakeSessionApi({ authenticated: false });
    renderGuard(createFakeAdapter().adapter);
    expect(await screen.findByText("Your session has ended")).toBeInTheDocument();
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/login?next=%2Fstudent%2Frequests");
  });

  it("explains an account switch and hides the previous account's page", async () => {
    window.localStorage.setItem("campusflow.wallet.autoconnect", "1");
    installFakeSessionApi(signedInAs(A));
    const fake = createFakeAdapter({ probe: connected(A) });
    renderGuard(fake.adapter);
    expect(await screen.findByText("protected content")).toBeInTheDocument();

    fake.state.probe = connected(B);
    act(() => fake.emitAccountChange(B));
    expect(await screen.findByText("You switched accounts in Adena")).toBeInTheDocument();
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("warns about the wrong network without ending the session", async () => {
    window.localStorage.setItem("campusflow.wallet.autoconnect", "1");
    installFakeSessionApi(signedInAs(A));
    renderGuard(createFakeAdapter({ probe: connected(A, OTHER) }).adapter);
    await waitFor(() => expect(screen.getByText("Adena is on Gno Testnet 5")).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByRole("button", { name: "Switch to Gno Onyx Testnet" })).toBeInTheDocument();
    expect(screen.getByText("protected content")).toBeInTheDocument();
  });

  it("warns when Adena is locked", async () => {
    window.localStorage.setItem("campusflow.wallet.autoconnect", "1");
    installFakeSessionApi(signedInAs(A));
    renderGuard(createFakeAdapter({ probe: { kind: "locked" } }).adapter);
    await waitFor(() => expect(screen.getByText("Adena is locked")).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByText("protected content")).toBeInTheDocument();
  });
});
