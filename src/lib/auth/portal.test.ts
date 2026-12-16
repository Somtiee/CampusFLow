import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessState } from "./access";
import type { Principal } from "./principal";

const getPrincipal = vi.fn<() => Promise<Principal | null>>();
vi.mock("./session", () => ({ getPrincipal: () => getPrincipal() }));

const { getPortalAccess, portalPrincipal } = await import("./portal");

function principal(accessState: AccessState): Principal {
  return {
    sessionId: "s",
    address: "g1sample0000000000000000000000000000qqqqqq" as Principal["address"],
    chainId: "onyx-1",
    accessState,
    roles: [],
    departmentIds: [],
    departmentCodes: [],
    chain: { status: "FRESH", observedAt: null, realmAccessState: null },
    onboarding: { open: null, lastDecision: null },
    sessionCreatedAt: "",
    sessionExpiresAt: "",
    sessionAbsoluteExpiresAt: "",
  };
}

beforeEach(() => getPrincipal.mockReset());

describe("getPortalAccess", () => {
  it("is unauthenticated without a resolved session", async () => {
    getPrincipal.mockResolvedValue(null);
    expect(await getPortalAccess("student")).toEqual({ kind: "unauthenticated" });
    expect(await portalPrincipal("student")).toBeNull();
  });

  it.each<[AccessState, "student" | "staff" | "admin" | "onboarding", "allowed" | "denied" | "suspended"]>([
    ["VERIFIED_STUDENT", "student", "allowed"],
    ["VERIFIED_STUDENT", "staff", "denied"],
    ["VERIFIED_STUDENT", "admin", "denied"],
    ["CONNECTED", "student", "denied"],
    ["PENDING_VERIFICATION", "student", "denied"],
    ["PENDING_VERIFICATION", "onboarding", "allowed"],
    ["SERVICE_OFFICER", "staff", "allowed"],
    ["SERVICE_OFFICER", "admin", "denied"],
    ["DEPARTMENT_ADMIN", "staff", "allowed"],
    ["DEPARTMENT_ADMIN", "admin", "denied"],
    ["INSTITUTION_ADMIN", "admin", "allowed"],
    // Read-only oversight of staff operations; the realm keeps decisions with department staff.
    ["INSTITUTION_ADMIN", "staff", "allowed"],
    ["INSTITUTION_ADMIN", "student", "denied"],
    ["SUSPENDED", "student", "suspended"],
    ["SUSPENDED", "admin", "suspended"],
  ])("%s → %s portal: %s", async (state, portal, outcome) => {
    getPrincipal.mockResolvedValue(principal(state));
    expect((await getPortalAccess(portal)).kind).toBe(outcome);
    expect((await portalPrincipal(portal)) !== null).toBe(outcome === "allowed");
  });
});
