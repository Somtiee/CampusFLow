// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AdenaWallet } from "@adena-wallet/sdk";
import { WalletStatusPanel } from "./wallet-status-panel";

afterEach(() => {
  delete (window as { adena?: unknown }).adena;
});

describe("WalletStatusPanel", () => {
  it("asks users to update an Adena without SignArbitrary", async () => {
    window.adena = { version: "1.0.0" } as unknown as AdenaWallet;
    render(<WalletStatusPanel />);
    expect(await screen.findByText("Please update Adena")).toBeInTheDocument();
  });

  it("does not offer a working sign-in before it is implemented", async () => {
    window.adena = { version: "2.0.0", SignArbitrary: async () => ({}) } as unknown as AdenaWallet;
    render(<WalletStatusPanel />);
    expect(await screen.findByText("Adena 2.0.0 detected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in with Adena" })).toBeDisabled();
  });
});
