import { describe, expect, it } from "vitest";
import {
  ACCESS_STATES,
  PERMISSION_MATRIX,
  PORTAL_ACCESS,
  can,
  canGrantRole,
  deriveAccessState,
  highestRole,
  homePortalFor,
  type AccessState,
} from "./access";
import { isProtectedPath, safeNextPath } from "./constants";

describe("deriveAccessState", () => {
  it("never grants more than CONNECTED to a bare wallet", () => {
    expect(deriveAccessState({ registryRole: null, accountStatus: "ACTIVE", onboardingStatus: "NONE" })).toBe("CONNECTED");
    expect(deriveAccessState({ registryRole: null, accountStatus: "ACTIVE", onboardingStatus: "REJECTED" })).toBe(
      "CONNECTED",
    );
  });

  it("reports pending verification", () => {
    expect(deriveAccessState({ registryRole: null, accountStatus: "ACTIVE", onboardingStatus: "PENDING" })).toBe(
      "PENDING_VERIFICATION",
    );
  });

  it("maps registry roles", () => {
    expect(deriveAccessState({ registryRole: "STUDENT", accountStatus: "ACTIVE", onboardingStatus: "NONE" })).toBe(
      "VERIFIED_STUDENT",
    );
    expect(
      deriveAccessState({ registryRole: "INSTITUTION_ADMIN", accountStatus: "ACTIVE", onboardingStatus: "NONE" }),
    ).toBe("INSTITUTION_ADMIN");
  });

  it("lets suspension and revocation override any role", () => {
    for (const accountStatus of ["SUSPENDED", "REVOKED"] as const) {
      expect(deriveAccessState({ registryRole: "INSTITUTION_ADMIN", accountStatus, onboardingStatus: "NONE" })).toBe(
        "SUSPENDED",
      );
    }
  });
});

describe("permission matrix", () => {
  it("gives suspended accounts nothing", () => {
    expect(can("SUSPENDED", "profile:read:own")).toBe(false);
    expect(can("SUSPENDED", "onboarding:submit")).toBe(false);
  });

  it("keeps students out of staff operations", () => {
    expect(can("VERIFIED_STUDENT", "requests:create")).toBe(true);
    expect(can("VERIFIED_STUDENT", "requests:transition")).toBe(false);
    expect(can("VERIFIED_STUDENT", "staff:grant")).toBe(false);
  });

  it("does not let unverified wallets create requests", () => {
    expect(can("CONNECTED", "requests:create")).toBe(false);
    expect(can("PENDING_VERIFICATION", "requests:create")).toBe(false);
  });

  it("reserves staff granting and configuration for institution admins", () => {
    expect(can("DEPARTMENT_ADMIN", "staff:grant")).toBe(false);
    expect(can("DEPARTMENT_ADMIN", "services:configure")).toBe(false);
    expect(can("INSTITUTION_ADMIN", "staff:grant")).toBe(true);
    expect(can("SERVICE_OFFICER", "requests:assign")).toBe(false);
    expect(can("DEPARTMENT_ADMIN", "requests:assign")).toBe(true);
  });

  it("matches the realm's request authorization: institution admins are not handlers or assigners", () => {
    // authz.gno mustRequestHandler: SERVICE_OFFICER / DEPARTMENT_ADMIN of the department only.
    // mustDepartmentAdminOf (AssignRequest/UnassignRequest): DEPARTMENT_ADMIN only.
    for (const permission of [
      "requests:transition",
      "requests:assign",
      "documents:review:assigned",
    ] as const) {
      expect(can("INSTITUTION_ADMIN", permission), permission).toBe(false);
    }
    expect(can("INSTITUTION_ADMIN", "requests:read:assigned")).toBe(true);
    expect(can("DEPARTMENT_ADMIN", "requests:transition")).toBe(true);
    expect(can("DEPARTMENT_ADMIN", "requests:assign")).toBe(true);
    // There is no claim function in the realm: the matrix has no claim permission.
    for (const state of ACCESS_STATES) {
      expect((PERMISSION_MATRIX[state] as readonly string[]).includes("requests:claim"), state).toBe(false);
    }
  });

  it("does not grant department processing permissions to officers or students", () => {
    expect(can("SERVICE_OFFICER", "requests:assign")).toBe(false);
    expect(can("SERVICE_OFFICER", "verification:review")).toBe(false);
    expect(can("SERVICE_OFFICER", "department:manage")).toBe(false);
    expect(can("VERIFIED_STUDENT", "requests:read:assigned")).toBe(false);
    expect(can("DEPARTMENT_ADMIN", "requests:read:own")).toBe(false);
  });
});

describe("canGrantRole", () => {
  const admin = { address: "g1admin", state: "INSTITUTION_ADMIN" as AccessState };
  const dept = { address: "g1dept", state: "DEPARTMENT_ADMIN" as AccessState };

  it("forbids self-grants for everyone", () => {
    expect(canGrantRole(admin, { address: "g1admin" }, "SERVICE_OFFICER")).toBe(false);
    expect(canGrantRole(dept, { address: "g1dept" }, "SERVICE_OFFICER")).toBe(false);
  });

  it("limits department admins to service officers", () => {
    expect(canGrantRole(dept, { address: "g1x" }, "SERVICE_OFFICER")).toBe(true);
    expect(canGrantRole(dept, { address: "g1x" }, "DEPARTMENT_ADMIN")).toBe(false);
    expect(canGrantRole(dept, { address: "g1x" }, "INSTITUTION_ADMIN")).toBe(false);
  });

  it("denies everyone else", () => {
    for (const state of ["CONNECTED", "PENDING_VERIFICATION", "VERIFIED_STUDENT", "SERVICE_OFFICER", "SUSPENDED"] as const) {
      expect(canGrantRole({ address: "g1a", state }, { address: "g1b" }, "SERVICE_OFFICER")).toBe(false);
    }
  });
});

describe("portal routing", () => {
  it("sends every non-suspended state to a portal that admits it", () => {
    for (const state of ACCESS_STATES) {
      const portal = homePortalFor(state);
      if (portal === "suspended") {
        expect(state).toBe("SUSPENDED");
      } else {
        expect(PORTAL_ACCESS[portal]).toContain(state);
      }
    }
  });
});

describe("highestRole", () => {
  it("picks the most privileged role", () => {
    expect(highestRole([])).toBeNull();
    expect(highestRole(["STUDENT", "SERVICE_OFFICER"])).toBe("SERVICE_OFFICER");
    expect(highestRole(["DEPARTMENT_ADMIN", "INSTITUTION_ADMIN", "SERVICE_OFFICER"])).toBe("INSTITUTION_ADMIN");
  });
});

describe("redirect safety", () => {
  it("only accepts relative protected paths", () => {
    expect(safeNextPath("/student/requests")).toBe("/student/requests");
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("https://evil.example/student")).toBeNull();
    expect(safeNextPath("/login")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });

  it("matches protected prefixes exactly", () => {
    expect(isProtectedPath("/admin")).toBe(true);
    expect(isProtectedPath("/admin/staff")).toBe(true);
    expect(isProtectedPath("/administrator")).toBe(false);
  });
});
