import { describe, expect, it } from "vitest";
import type { StoredDocument } from "@/lib/identity/store";
import type { AccessState } from "./access";
import { authorize } from "./authorize";
import type { Principal } from "./principal";

const p = (accessState: AccessState, address = "g1me", departmentCodes: string[] = []): Principal => ({
  sessionId: "s",
  address: address as Principal["address"],
  chainId: "onyx-1",
  accessState,
  roles: [],
  departmentIds: [],
  departmentCodes,
  chain: { status: "FRESH", observedAt: null, realmAccessState: null },
  onboarding: { open: null, lastDecision: null },
  sessionCreatedAt: "",
  sessionExpiresAt: "",
  sessionAbsoluteExpiresAt: "",
});

const doc = (over: Partial<StoredDocument>): StoredDocument => ({
  id: "d",
  owner_address: "g1owner",
  purpose: "CLEARANCE",
  bucket: "clearance-documents",
  object_path: "g1owner/x.pdf",
  original_name: "x.pdf",
  mime_type: "application/pdf",
  size_bytes: 1,
  sha256: "a".repeat(64),
  created_at: new Date(),
  service_code: null,
  requirement_code: null,
  review_status: null,
  application_kind: null,
  application_department_code: null,
  request_department_codes: [],
  ...over,
});

const decide = (over: object) => ({
  type: "application:decide" as const,
  kind: "STAFF" as const,
  applicant: "g1applicant",
  decision: "APPROVE" as const,
  requestedDepartmentCode: "REGISTRY",
  grantRole: "SERVICE_OFFICER" as const,
  grantDepartmentCode: "REGISTRY",
  chainRegistered: true,
  ...over,
});

describe("authorize", () => {
  it("denies without a session and for suspended principals", () => {
    expect(authorize(null, { type: "application:submit" })).toMatchObject({ allowed: false, status: 401 });
    expect(authorize(p("SUSPENDED"), { type: "document:read", document: doc({ owner_address: "g1me" }) })).toMatchObject({
      allowed: false,
      code: "ACCOUNT_INACTIVE",
    });
  });

  it("applies the realm's review rules", () => {
    expect(authorize(p("INSTITUTION_ADMIN"), decide({ kind: "STUDENT" })).allowed).toBe(true);
    expect(authorize(p("DEPARTMENT_ADMIN", "g1me", ["REGISTRY"]), decide({ kind: "STUDENT" })).allowed).toBe(false);
    expect(authorize(p("DEPARTMENT_ADMIN", "g1me", ["REGISTRY"]), decide({})).allowed).toBe(true);
    expect(authorize(p("DEPARTMENT_ADMIN", "g1me", ["REGISTRY"]), decide({ grantRole: "DEPARTMENT_ADMIN" }))).toMatchObject({ allowed: false });
    expect(authorize(p("DEPARTMENT_ADMIN", "g1me", ["BURSARY"]), decide({}))).toMatchObject({ allowed: false, code: "OUT_OF_SCOPE" });
    expect(authorize(p("DEPARTMENT_ADMIN", "g1me", ["REGISTRY"]), decide({ decision: "REJECT" }))).toMatchObject({ allowed: false });
    expect(authorize(p("SERVICE_OFFICER", "g1me", ["REGISTRY"]), decide({})).allowed).toBe(false);
    expect(authorize(p("INSTITUTION_ADMIN", "g1applicant"), decide({}))).toMatchObject({ allowed: false, code: "SELF_ACTION" });
    expect(authorize(p("INSTITUTION_ADMIN"), decide({ grantRole: "INSTITUTION_ADMIN", grantDepartmentCode: "REGISTRY" })).allowed).toBe(false);
  });

  it("scopes document reads", () => {
    const officer = p("SERVICE_OFFICER", "g1me", ["REGISTRY"]);
    expect(authorize(officer, { type: "document:read", document: doc({ request_department_codes: ["REGISTRY"] }) }).allowed).toBe(true);
    expect(authorize(officer, { type: "document:read", document: doc({ request_department_codes: ["BURSARY"] }) }).allowed).toBe(false);
    expect(authorize(officer, { type: "document:read", document: doc({ purpose: "VERIFICATION", application_kind: "STUDENT" }) }).allowed).toBe(false);
    expect(authorize(p("INSTITUTION_ADMIN"), { type: "document:read", document: doc({ purpose: "VERIFICATION" }) }).allowed).toBe(true);
    expect(authorize(p("VERIFIED_STUDENT", "g1other"), { type: "document:read", document: doc({}) }).allowed).toBe(false);
  });

  it("limits uploads by purpose", () => {
    expect(authorize(p("CONNECTED"), { type: "document:upload", purpose: "VERIFICATION" }).allowed).toBe(true);
    expect(authorize(p("CONNECTED"), { type: "document:upload", purpose: "CLEARANCE" }).allowed).toBe(false);
    expect(authorize(p("VERIFIED_STUDENT"), { type: "document:upload", purpose: "ADMIN_ATTACHMENT" }).allowed).toBe(false);
  });
});
