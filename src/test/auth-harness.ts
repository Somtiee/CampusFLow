import { createHash } from "node:crypto";
import { expect } from "vitest";
import { handleSubmitVerification } from "@/lib/auth/applications";
import type { AuthDeps, RequestContext } from "@/lib/auth/handler-kit";
import { handleChallenge, handleVerify } from "@/lib/auth/handlers";
import type { Principal } from "@/lib/auth/principal";
import { resolvePrincipal } from "@/lib/auth/principal-resolver";
import { resolverDeps } from "@/lib/auth/handler-kit";
import { createIdentityStore } from "@/lib/identity/store";
import { FakeRealm } from "./fake-realm";
import { createMemoryStorage } from "./memory-storage";
import { createTestDatabase } from "./pglite";
import { createTestSigner } from "./wallet-signer";

/**
 * TEST-ONLY harness: real Postgres (PGlite with the real migrations and
 * seed), real secp256k1 signatures, the FakeRealm double and in-memory
 * storage, wired into the real handlers.
 */
export const APP = "http://localhost:3000";
export const CHAIN = "onyx-1";
export const PEPPER = Buffer.alloc(32, 9).toString("base64");

export const studentDetails = {
  fullName: "Ada Obi",
  preferredName: "Ada",
  studentNumber: "2026-00123",
  institutionalEmail: "ada.obi@uni.edu",
  programme: "BSc Computer Science",
  yearOfStudy: "2",
  consent: true,
};

export const staffDetails = (requestedDepartmentCode?: string, n = 1) => ({
  fullName: `Officer Number${n}`,
  staffNumber: `STF-${1000 + n}`,
  institutionalEmail: `officer${n}@uni.edu`,
  department: "Academic Registry",
  position: "Records officer",
  consent: true,
  ...(requestedDepartmentCode ? { requestedDepartmentCode } : {}),
});

export async function createHarness(overrides: Partial<AuthDeps> = {}) {
  const { db, rpc } = await createTestDatabase({ seed: true });
  const store = createIdentityStore(rpc);
  const realm = new FakeRealm(CHAIN);
  // The realm's own service registry (CreateService), mirrored from the seed.
  const services = await db.query<{ code: string; dept: string }>(
    "select s.code, d.code as dept from service_catalogue s join departments d on d.id = s.department_id",
  );
  for (const row of services.rows) realm.serviceDepartments.set(row.code, row.dept);
  // Departments and services also exist on the (fake) realm, as after
  // CreateDepartment / CreateService during deployment.
  const departments = await db.query<{ code: string }>("select code from departments order by code");
  for (const d of departments.rows) realm.seedDepartment(d.code);
  for (const row of services.rows) realm.seedService(row.code, row.dept);
  const memory = createMemoryStorage();
  const deps: AuthDeps = {
    store,
    realm,
    storage: memory.storage,
    pepper: PEPPER,
    challengeTtlSeconds: 300,
    idleTtlSeconds: 1800,
    absoluteTtlSeconds: 28800,
    roleCacheTtlSeconds: 60,
    signedUrlTtlSeconds: 60,
    maxDocumentBytes: 1024 * 1024,
    institutionEmailDomains: [],
    appUrl: APP,
    chainId: CHAIN,
    now: () => new Date(),
    ...overrides,
  };

  const baseCtx: RequestContext = { origin: APP, ip: "203.0.113.7", userAgent: "vitest", contentType: "application/json" };
  const as = (token: string | null, extra: Partial<RequestContext> = {}): RequestContext => ({
    ...baseCtx,
    sessionToken: token,
    ...extra,
  });

  async function signIn(seed: number, d: AuthDeps = deps) {
    const signer = await createTestSigner(seed);
    const challenge = await handleChallenge(d, baseCtx, { address: signer.address, chainId: CHAIN });
    expect(challenge.status).toBe(200);
    const { nonce, message } = challenge.body as { nonce: string; message: string };
    const proof = await signer.signArbitrary(CHAIN, message);
    const verified = await handleVerify(d, baseCtx, { nonce, proof });
    return { signer, nonce, message, proof, verified, token: verified.setSessionCookie?.token ?? "" };
  }

  async function principalOf(token: string, fresh = false): Promise<Principal | null> {
    return resolvePrincipal(resolverDeps(deps), token, { fresh });
  }

  /** An institution administrator that exists on the (fake) realm and is signed in. */
  async function admin(seed: number) {
    const s = await createTestSigner(seed);
    realm.bootstrapInstitutionAdmin(s.address);
    return signIn(seed);
  }

  /** A student who applied, registered on chain and was verified by `adminAddress`. */
  async function verifiedStudent(seed: number, adminAddress: string, details = studentDetails) {
    const user = await signIn(seed);
    const submitted = await handleSubmitVerification(deps, as(user.token), { kind: "STUDENT", details });
    expect(submitted.status).toBe(201);
    const { commitment } = submitted.body as { commitment: string };
    realm.register(user.signer.address, "STUDENT", commitment);
    realm.verifyStudent(adminAddress, user.signer.address);
    // The real confirm step re-reads the realm and refreshes the mirror; do the same.
    expect((await principalOf(user.token, true))?.accessState).toBe("VERIFIED_STUDENT");
    return { ...user, commitment, applicationId: (submitted.body as { id: string }).id };
  }

  /** A staff member holding `role` in `dept` on the (fake) realm, signed in. */
  async function staff(seed: number, adminAddress: string, role: "SERVICE_OFFICER" | "DEPARTMENT_ADMIN", dept: string) {
    const s = await createTestSigner(seed);
    realm.register(s.address, "STAFF", createHash("sha256").update(`staff:${seed}`).digest("hex"));
    realm.grant(adminAddress, s.address, role, dept);
    const session = await signIn(seed);
    expect((await principalOf(session.token, true))?.accessState).toBe(role);
    return session;
  }

  return { db, store, realm, memory, deps, ctx: baseCtx, as, signIn, principalOf, admin, verifiedStudent, staff };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

/** Minimal valid file bodies (magic bytes) for upload tests. */
export const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

export const file = (bytes: Uint8Array, name = "evidence.pdf") => ({
  name,
  size: bytes.length,
  bytes: async () => bytes,
});
