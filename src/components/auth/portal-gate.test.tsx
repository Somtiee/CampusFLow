// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalAccess } from "@/lib/auth/portal";
import type { Principal } from "@/lib/auth/principal";

const getPortalAccess = vi.fn<() => Promise<PortalAccess>>();
vi.mock("@/lib/auth/portal", () => ({ getPortalAccess: () => getPortalAccess() }));

const { PortalGate } = await import("./portal-gate");

const student = { accessState: "VERIFIED_STUDENT" } as Principal;

beforeEach(() => getPortalAccess.mockReset());

describe("PortalGate", () => {
  it("redirects visitors without a session to sign-in, keeping the destination", async () => {
    getPortalAccess.mockResolvedValue({ kind: "unauthenticated" });
    await expect(PortalGate({ portal: "admin", children: "secret" })).rejects.toMatchObject({
      digest: expect.stringContaining("/login?next=%2Fadmin"),
    });
  });

  it("sends suspended wallets to the suspension page", async () => {
    getPortalAccess.mockResolvedValue({ kind: "suspended", principal: { accessState: "SUSPENDED" } as Principal });
    await expect(PortalGate({ portal: "student", children: "secret" })).rejects.toMatchObject({
      digest: expect.stringContaining("/suspended"),
    });
  });

  it("renders Access denied (state O) instead of the portal for the wrong role", async () => {
    getPortalAccess.mockResolvedValue({ kind: "denied", principal: student });
    render(await PortalGate({ portal: "admin", children: <p>secret admin data</p> }));
    expect(screen.getByText("Access denied")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to your portal" })).toHaveAttribute("href", "/student");
    expect(screen.queryByText("secret admin data")).not.toBeInTheDocument();
  });

  it("renders the portal only when allowed", async () => {
    getPortalAccess.mockResolvedValue({ kind: "allowed", principal: student });
    render(await PortalGate({ portal: "student", children: <p>student home</p> }));
    expect(screen.getByText("student home")).toBeInTheDocument();
  });
});
