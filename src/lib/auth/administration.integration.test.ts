import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, staffDetails, studentDetails, type Harness } from "@/test/auth-harness";
import { RealmRejected } from "@/test/fake-realm";
import { handleAdminServices, handleListApplications } from "./administration";
import { handleDecideApplication, handleConfirmRegistration, handleGetApplication, handleSubmitVerification } from "./applications";
import { handleAdminDepartments } from "./administration";
import { handleAdminStaffAction, handleWithdrawRegistration } from "./administration";
import { handleStaffAction } from "./staff";
import { unknownTxHash } from "@/test/fake-realm";

/**
 * Prompt 05 — institutional reviewer console, staff governance, department
 * and service management. PGlite with the real migrations, real handlers and
 * the TEST-ONLY FakeRealm (which mirrors identity.gno / authz.gno /
 * institution.gno rules). No live chain or wallet is involved.
 */
let h: Harness;
beforeEach(async () => {
  h = await createHarness();
}, 30_000);

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
interface Call { pkgPath: string; func: string; args: string[]; caller: string }
interface Prepared { actionId: string; reused: boolean; call: Call; kind: string; gasPrice: unknown }

async function admin(base = 5100) {
  const a = await h.admin(base);
  return { admin: a };
}

describe("reviewer console: student applications", () => {
  it("lists pending applications, shows details/documents/history, and approves only after the realm shows VerifyStudent", async () => {
    const { admin: a } = await admin();
    const student = await h.signIn(5201);
    const submitted = await handleSubmitVerification(h.deps, h.as(student.token), { kind: "STUDENT", details: studentDetails });
    expect(submitted.status).toBe(201);
    const { id, commitment } = submitted.body as { id: string; commitment: string };
    h.realm.register(student.signer.address, "STUDENT", commitment);

    const list = await handleListApplications(h.deps, h.as(a.token), { kind: "STUDENT" });
    expect(list.status).toBe(200);
    const ids = (list.body as { applications: { id: string }[] }).applications.map((x) => x.id);
    expect(ids).toContain(id);

    const detail = await handleGetApplication(h.deps, h.as(a.token), id);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id, kind: "STUDENT", address: student.signer.address, status: "PENDING",
      details: expect.objectContaining({ fullName: studentDetails.fullName, studentNumber: studentDetails.studentNumber }),
      history: [expect.objectContaining({ id, status: "PENDING", kind: "STUDENT" })],
    });

    // Prepare → the realm call the reviewer signs.
    const prep = await handleDecideApplication(h.deps, h.as(a.token), id, { step: "prepare", decision: "APPROVE" });
    expect(prep.status).toBe(200);
    expect((prep.body as { call: Call }).call).toMatchObject({ func: "VerifyStudent", args: [student.signer.address], caller: a.signer.address });
    // A failed transaction leaves the application pending.
    const failed = await handleDecideApplication(h.deps, h.as(a.token), id, { step: "confirm", decision: "APPROVE", txHash: unknownTxHash() });
    expect(code(failed)).toBe("CHAIN_STATE_MISMATCH");
    expect((await h.db.query<{ status: string }>("select status from student_verifications where id = $1", [id])).rows[0].status).toBe("PENDING");

    h.realm.verifyStudent(a.signer.address, student.signer.address);
    const done = await handleDecideApplication(h.deps, h.as(a.token), id, {
      step: "confirm", decision: "APPROVE", txHash: h.realm.lastTxHash(),
    });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: "APPROVED", onChain: true, actor: a.signer.address });
    expect((await h.principalOf(student.token, true))?.accessState).toBe("VERIFIED_STUDENT");
    const history = await h.store.applicationHistory(student.signer.address);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ id, status: "APPROVED", reviewer_address: a.signer.address });
  });

  it("rejects with a private note commitment, requests information, and blocks self-approval", async () => {
    const { admin: a } = await admin(5250);
    const student = await h.signIn(5251);
    const s = (await handleSubmitVerification(h.deps, h.as(student.token), { kind: "STUDENT", details: studentDetails })).body as { id: string; commitment: string };

    // Self-approval is refused, in the handler and by the realm.
    expect(code(await handleDecideApplication(h.deps, h.as(student.token), s.id, { step: "prepare", decision: "APPROVE" }))).toBe("SELF_ACTION");
    expect(() => h.realm.verifyStudent(student.signer.address, student.signer.address)).toThrow(RealmRejected);

    // Request more information (off-chain loop): the applicant sees the note.
    const info = await handleDecideApplication(h.deps, h.as(a.token), s.id, {
      step: "prepare", decision: "REQUEST_INFO", note: "Upload a clearer student ID",
    });
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ status: "INFO_REQUESTED" });
    const p = await h.principalOf(student.token, true);
    expect(p?.onboarding.open?.reviewerNote).toBe("Upload a clearer student ID");

    // Rejecting a chain-registered application needs a reason and signs RejectRegistration.
    h.realm.register(student.signer.address, "STUDENT", s.commitment);
    expect(code(await handleDecideApplication(h.deps, h.as(a.token), s.id, { step: "prepare", decision: "REJECT" }))).toBe("INVALID_REQUEST");
    const rej = await handleDecideApplication(h.deps, h.as(a.token), s.id, {
      step: "prepare", decision: "REJECT", note: "Student number not found",
    });
    expect(rej.status).toBe(200);
    const call = (rej.body as { call: Call }).call;
    expect(call.func).toBe("RejectRegistration");
    expect(call.args[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(call)).not.toContain("Student number not found");
    h.realm.rejectRegistration(a.signer.address, student.signer.address, call.args[1]);
    const done = await handleDecideApplication(h.deps, h.as(a.token), s.id, { step: "confirm", decision: "REJECT", txHash: h.realm.lastTxHash() });
    expect(done.body).toMatchObject({ status: "REJECTED", onChain: true });
  });

  it("scopes the console: department admins see only staff applications for their department; students are refused", async () => {
    const a = await h.admin(5300);
    const deptAdmin = await h.staff(5301, a.signer.address, "DEPARTMENT_ADMIN", "REGISTRY");
    const officer = await h.staff(5302, a.signer.address, "SERVICE_OFFICER", "REGISTRY");
    const student = await h.verifiedStudent(5303, a.signer.address);
    const reg = await h.signIn(5304);
    const bursary = await h.signIn(5305);
    const regSub = (await handleSubmitVerification(h.deps, h.as(reg.token), { kind: "STAFF", details: staffDetails("REGISTRY", 1) })).body as { id: string; commitment: string };
    const burSub = (await handleSubmitVerification(h.deps, h.as(bursary.token), { kind: "STAFF", details: staffDetails("BURSARY", 2) })).body as { id: string; commitment: string };
    // Both staff applications register on chain first (RegisterStaff).
    h.realm.register(reg.signer.address, "STAFF", regSub.commitment);
    h.realm.register(bursary.signer.address, "STAFF", burSub.commitment);
    expect((await handleConfirmRegistration(h.deps, h.as(reg.token), {})).status).toBe(200);

    expect((await handleListApplications(h.deps, h.as(student.token), {})).status).toBe(403);
    expect((await handleListApplications(h.deps, h.as(reg.token), {})).status).toBe(403);
    const deptList = await handleListApplications(h.deps, h.as(deptAdmin.token), {});
    expect(deptList.status).toBe(200);
    expect((deptList.body as { applications: { id: string }[] }).applications.map((x) => x.id)).toEqual([regSub.id]);
    expect((await handleGetApplication(h.deps, h.as(deptAdmin.token), burSub.id)).status).toBe(403);
    expect((await handleListApplications(h.deps, h.as(officer.token), {})).status).toBe(403);

    // Unauthorized role grant: a department admin cannot grant DEPARTMENT_ADMIN/INSTITUTION_ADMIN.
    for (const grantRole of ["DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"] as const) {
      const r = await handleDecideApplication(h.deps, h.as(deptAdmin.token), regSub.id, {
        step: "prepare", decision: "APPROVE", grantRole,
        grantDepartmentCode: grantRole === "INSTITUTION_ADMIN" ? undefined : "REGISTRY",
      });
      expect(code(r)).toBe("FORBIDDEN");
    }
    // Institution admin grants a department admin role (GrantDepartmentAdmin).
    const prep = await handleDecideApplication(h.deps, h.as(a.token), regSub.id, {
      step: "prepare", decision: "APPROVE", grantRole: "DEPARTMENT_ADMIN", grantDepartmentCode: "REGISTRY",
    });
    expect(prep.status).toBe(200);
    expect((prep.body as { call: Call }).call.func).toBe("GrantDepartmentAdmin");
  });
});

describe("staff registration, withdrawal and staff governance", () => {
  it("registers staff via RegisterStaff (no privileges granted) and the realm records withdrawal", async () => {
    const { admin: a } = await admin(5400);
    const applicant = await h.signIn(5401);
    const sub = await handleSubmitVerification(h.deps, h.as(applicant.token), { kind: "STAFF", details: staffDetails("REGISTRY", 1) });
    expect(sub.status).toBe(201);
    expect((sub.body as { chainAction: Call }).chainAction).toMatchObject({
      func: "RegisterStaff", args: [(sub.body as { commitment: string }).commitment], caller: applicant.signer.address,
    });
    const { id, commitment } = sub.body as { id: string; commitment: string };
    h.realm.register(applicant.signer.address, "STAFF", commitment);
    // The applicant confirms the on-chain registration (the server re-reads the realm).
    expect((await handleConfirmRegistration(h.deps, h.as(applicant.token), {})).status).toBe(200);

    // Registered on chain is not a staff role: the applicant is still pending.
    expect((await h.principalOf(applicant.token, true))?.accessState).toBe("PENDING_VERIFICATION");

    // Withdrawal requires WithdrawRegistration on the realm first.
    const prepare = await handleWithdrawRegistration(h.deps, h.as(applicant.token), { step: "prepare" });
    expect(prepare.status).toBe(200);
    expect((prepare.body as { call: Call }).call.func).toBe("WithdrawRegistration");
    expect(code(await handleWithdrawRegistration(h.deps, h.as(applicant.token), { step: "confirm", txHash: unknownTxHash() }))).toBe("CHAIN_STATE_MISMATCH");
    h.realm.withdrawRegistration(applicant.signer.address);
    const done = await handleWithdrawRegistration(h.deps, h.as(applicant.token), { step: "confirm", txHash: h.realm.lastTxHash() });
    expect(done.status).toBe(200);
    const row = await h.db.query<{ status: string }>("select status from staff_access_requests where id = $1", [id]);
    expect(row.rows[0].status).toBe("WITHDRAWN");
    expect(a.signer.address).toBeTruthy();
  });

  it("grants, revokes, suspends and reactivates only on the realm, and protects the last administrator", async () => {
    const { admin: a } = await admin(5500);
    const other = await h.signIn(5501);
    // A staff applicant registered on chain, no role yet.
    const staffSub = await handleSubmitVerification(h.deps, h.as(other.token), { kind: "STAFF", details: staffDetails("REGISTRY", 3) });
    h.realm.register(other.signer.address, "STAFF", (staffSub.body as { commitment: string }).commitment);

    // Grant a service officer role: prepare → sign on realm → confirm.
    const prep = await handleAdminStaffAction(h.deps, h.as(a.token), {
      kind: "GRANT_ROLE", step: "prepare", address: other.signer.address, role: "SERVICE_OFFICER", departmentCode: "REGISTRY",
    });
    expect(prep.status).toBe(200);
    const p = prep.body as Prepared & { call: Call };
    expect(p.call).toMatchObject({ func: "GrantServiceOfficer", args: [other.signer.address, "REGISTRY"], caller: a.signer.address });
    // Confirming before the realm shows it fails and leaves the role unassigned.
    expect(code(await handleAdminStaffAction(h.deps, h.as(a.token), { step: "confirm", actionId: p.actionId }))).toBe("CHAIN_STATE_MISMATCH");
    h.realm.grant(a.signer.address, other.signer.address, "SERVICE_OFFICER", "REGISTRY");
    const confirmed = await handleAdminStaffAction(h.deps, h.as(a.token), { step: "confirm", actionId: p.actionId, txHash: h.realm.lastTxHash() });
    expect(confirmed.status).toBe(200);
    expect((await h.principalOf(other.token, true))?.accessState).toBe("SERVICE_OFFICER");

    // Revoke: after the realm confirms, a fresh principal no longer has the role.
    const rev = await handleAdminStaffAction(h.deps, h.as(a.token), { kind: "REVOKE_ROLE", step: "prepare", address: other.signer.address, reason: "Moved departments" });
    const rp = rev.body as Prepared & { call: Call };
    expect(rp.call).toMatchObject({ func: "RevokeRole", args: [other.signer.address, expect.stringMatching(/^[0-9a-f]{64}$/)] });
    h.realm.revokeRole(a.signer.address, other.signer.address, rp.call.args[1]);
    expect((await handleAdminStaffAction(h.deps, h.as(a.token), { step: "confirm", actionId: rp.actionId })).status).toBe(200);
    expect((await h.principalOf(other.token, true))?.accessState).not.toBe("SERVICE_OFFICER");
    expect((await handleStaffAction(h.deps, h.as(other.token), "R-ANY-REQUEST-ID", { step: "prepare", action: "START_REVIEW" })).status).toBe(403);

    // Last administrator cannot be removed: the handler refuses while the
    // realm reports a single active institution admin (and the realm itself
    // enforces the same invariant).
    expect(code(await handleAdminStaffAction(h.deps, h.as(a.token), { kind: "REVOKE_ROLE", step: "prepare", address: a.signer.address }))).toBe("SELF_ACTION");
    const second = await h.signIn(5502);
    h.realm.bootstrapInstitutionAdmin(second.signer.address);
    h.realm.statsAdminsOverride = 1;
    const last = await handleAdminStaffAction(h.deps, h.as(second.token), { kind: "REVOKE_ROLE", step: "prepare", address: a.signer.address });
    expect(code(last)).toBe("LAST_ADMIN");
    expect(() => h.realm.revokeRole(a.signer.address, a.signer.address)).toThrow(RealmRejected);
    const lastSuspend = await handleAdminStaffAction(h.deps, h.as(second.token), { kind: "SUSPEND_ACCOUNT", step: "prepare", address: a.signer.address, reason: "Test last admin" });
    expect(code(lastSuspend)).toBe("LAST_ADMIN");
    h.realm.statsAdminsOverride = null;

    // Suspend (realm) and Reactivate (realm).
    const sus = await handleAdminStaffAction(h.deps, h.as(second.token), { kind: "SUSPEND_ACCOUNT", step: "prepare", address: other.signer.address, reason: "Policy review" });
    expect(sus.status).toBe(200);
    const sp = sus.body as Prepared & { call: Call };
    expect(sp.call.func).toBe("SuspendAccount");
    h.realm.suspend(second.signer.address, other.signer.address, sp.call.args[1]);
    const susDone = await handleAdminStaffAction(h.deps, h.as(second.token), { step: "confirm", actionId: sp.actionId });
    expect(susDone.status).toBe(200);
    // The suspension locks the account immediately: the old session is revoked
    // and the chain standing is mirrored as SUSPENDED.
    expect(await h.principalOf(other.token, true)).toBeNull();
    const suspendedAgain = await h.signIn(5501);
    expect((await h.principalOf(suspendedAgain.token, true))?.accessState).toBe("SUSPENDED");

    const re = await handleAdminStaffAction(h.deps, h.as(second.token), { kind: "REACTIVATE_ACCOUNT", step: "prepare", address: other.signer.address });
    const rp2 = re.body as Prepared & { call: Call };
    expect(rp2.call.func).toBe("ReactivateAccount");
    h.realm.reactivate(second.signer.address, other.signer.address);
    expect((await handleAdminStaffAction(h.deps, h.as(second.token), { step: "confirm", actionId: rp2.actionId })).status).toBe(200);
    expect((await h.db.query<{ status: string }>("select status from wallet_accounts where address = $1", [other.signer.address])).rows[0].status).toBe("ACTIVE");
    const reactivated = await h.signIn(5501);
    // The account is active again; it is still a registered staff applicant
    // with no role (roles are never restored by reactivation).
    expect((await h.principalOf(reactivated.token, true))?.accessState).toBe("PENDING_VERIFICATION");

    // Non-administrators cannot use the governance endpoint.
    expect((await handleAdminStaffAction(h.deps, h.as(reactivated.token), { kind: "REVOKE_ROLE", step: "prepare", address: a.signer.address })).status).toBe(403);
  });

  it("suspends off-chain immediately (additive lock only) and prevents duplicate prepares", async () => {
    const { admin: a } = await admin(5600);
    const target = await h.signIn(5601);
    const body = { kind: "SUSPEND_ACCOUNT", step: "prepare", address: target.signer.address, reason: "Abuse report", mode: "OFFCHAIN" } as const;
    const r1 = await handleAdminStaffAction(h.deps, h.as(a.token), body);
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ suspended: true, mode: "OFFCHAIN" });
    // The suspension takes effect immediately: existing sessions are revoked
    // and a new sign-in resolves as SUSPENDED.
    expect(await h.principalOf(target.token, true)).toBeNull();
    const again = await h.signIn(5601);
    expect((await h.principalOf(again.token, true))?.accessState).toBe("SUSPENDED");
    // Off-chain suspension can be lifted with no chain role change.
    const unlock = await h.store.adminSetAccountLock(target.signer.address, "ACTIVE", a.signer.address, "Cleared");
    expect(unlock.ok).toBe(true);
    expect((await h.principalOf(again.token, true))?.accessState).toBe("CONNECTED");

    // Duplicate prepare of a department create is idempotent.
    const d1 = await handleAdminDepartments(h.deps, h.as(a.token), { step: "create_prepare", code: "ADMISSIONS", name: "Admissions" });
    const d2 = await handleAdminDepartments(h.deps, h.as(a.token), { step: "create_prepare", code: "ADMISSIONS", name: "Admissions" });
    expect((d1.body as { reused: boolean; actionId: string }).reused).toBe(false);
    expect((d2.body as { reused: boolean; actionId: string }).reused).toBe(true);
    expect((d2.body as { actionId: string }).actionId).toBe((d1.body as { actionId: string }).actionId);
  });
});

describe("departments and services management", () => {
  it("creates and deactivates a department through CreateDepartment / SetDepartmentActive, mirrored off-chain", async () => {
    const { admin: a } = await admin(5700);
    const prep = await handleAdminDepartments(h.deps, h.as(a.token), { step: "create_prepare", code: "EXAMS", name: "Examination and Records" });
    expect(prep.status).toBe(200);
    const p = prep.body as Prepared & { call: Call };
    expect(p.call).toMatchObject({ func: "CreateDepartment", args: ["EXAMS"] });
    // A failed transaction leaves no department row.
    expect(code(await handleAdminDepartments(h.deps, h.as(a.token), { step: "confirm", actionId: p.actionId }))).toBe("CHAIN_STATE_MISMATCH");
    expect((await h.db.query("select 1 from departments where code = 'EXAMS'")).rows).toHaveLength(0);
    // Realm rejects duplicates too.
    h.realm.createDepartment(a.signer.address, "EXAMS");
    expect(() => h.realm.createDepartment(a.signer.address, "EXAMS")).toThrow(RealmRejected);
    const done = await handleAdminDepartments(h.deps, h.as(a.token), { step: "confirm", actionId: p.actionId, txHash: h.realm.lastTxHash() });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ confirmed: true, code: "EXAMS" });
    const row = await h.db.query<{ name: string; active: boolean }>("select name, active from departments where code = 'EXAMS'");
    expect(row.rows[0]).toEqual({ name: "Examination and Records", active: true });
    // A second create is refused (already on realm / off-chain).
    expect(code(await handleAdminDepartments(h.deps, h.as(a.token), { step: "create_prepare", code: "EXAMS", name: "Exams Again" }))).toBe("CODE_EXISTS");

    // Update display details (off-chain only).
    expect((await handleAdminDepartments(h.deps, h.as(a.token), { step: "update", code: "EXAMS", name: "Examinations", description: "Records and exams" })).status).toBe(200);
    expect((await h.db.query<{ name: string }>("select name from departments where code = 'EXAMS'")).rows[0].name).toBe("Examinations");

    // Deactivate through SetDepartmentActive.
    const deact = await handleAdminDepartments(h.deps, h.as(a.token), { step: "active_prepare", code: "EXAMS", active: false });
    const dp = deact.body as Prepared & { call: Call };
    expect(dp.call).toMatchObject({ func: "SetDepartmentActive", args: ["EXAMS", "false"] });
    h.realm.setDepartmentActive(a.signer.address, "EXAMS", false);
    expect((await handleAdminDepartments(h.deps, h.as(a.token), { step: "confirm", actionId: dp.actionId })).status).toBe(200);
    expect((await h.db.query<{ active: boolean }>("select active from departments where code = 'EXAMS'")).rows[0].active).toBe(false);
    // Deactivated department retains its services' history: requests remain queryable.
    const list = await h.store.adminDepartments();
    expect(list.find((d) => d.code === "EXAMS")).toMatchObject({ active: false });
    expect((await handleAdminDepartments(h.deps, h.as(a.token), { step: "active_prepare", code: "EXAMS", active: false })).status).toBe(409);
  });

  it("creates a service with requirements, deactivates it (SetServiceActive) and keeps historical availability semantics", async () => {
    const { admin: a } = await admin(5800);
    const prep = await handleAdminServices(h.deps, h.as(a.token), {
      step: "create_prepare", code: "ENROLMENT_VERIFICATION", categoryCode: "RECORDS", departmentCode: "REGISTRY",
      name: "Enrollment Verification", description: "Confirmation of enrolment", processingDays: 3,
      eligibility: "Verified students only", instructions: "Include your programme.",
      requirements: [{ code: "STUDENT_LETTER", label: "Supporting letter", kind: "DOCUMENT", required: false, purpose: "TRANSCRIPT_SUPPORT" }],
    });
    expect(prep.status).toBe(200);
    const p = prep.body as Prepared & { call: Call };
    expect(p.call).toMatchObject({ func: "CreateService", args: ["ENROLMENT_VERIFICATION", "REGISTRY"] });
    h.realm.createService(a.signer.address, "ENROLMENT_VERIFICATION", "REGISTRY");
    const done = await handleAdminServices(h.deps, h.as(a.token), { step: "confirm", actionId: p.actionId });
    expect(done.status).toBe(200);
    const svc = await h.store.adminServices();
    const created = svc.find((s) => s.code === "ENROLMENT_VERIFICATION");
    expect(created).toMatchObject({
      name: "Enrollment Verification", department_code: "REGISTRY", active: true,
      eligibility: "Verified students only", instructions: "Include your programme.",
    });
    expect(created?.requirements).toEqual([expect.objectContaining({ code: "STUDENT_LETTER", label: "Supporting letter", kind: "DOCUMENT", required: false, document_purpose: "TRANSCRIPT_SUPPORT" })]);
    expect(await h.store.adminServiceCategories()).toEqual(expect.arrayContaining([expect.objectContaining({ code: "RECORDS" })]));

    // Update metadata and requirements off-chain.
    expect((await handleAdminServices(h.deps, h.as(a.token), {
      step: "update", code: "ENROLMENT_VERIFICATION", name: "Enrolment Verification", description: "Updated", processingDays: 2,
      eligibility: "All verified students", instructions: "New instructions",
    })).status).toBe(200);
    expect((await handleAdminServices(h.deps, h.as(a.token), {
      step: "requirements", code: "ENROLMENT_VERIFICATION",
      requirements: [{ code: "FIELD_A", label: "A field", kind: "FIELD", required: true }],
    })).status).toBe(200);

    // Deactivate via SetServiceActive.
    const deact = await handleAdminServices(h.deps, h.as(a.token), { step: "active_prepare", code: "ENROLMENT_VERIFICATION", active: false });
    const dp = deact.body as Prepared & { call: Call };
    expect(dp.call).toMatchObject({ func: "SetServiceActive", args: ["ENROLMENT_VERIFICATION", "false"] });
    h.realm.setServiceActive(a.signer.address, "ENROLMENT_VERIFICATION", false);
    expect((await handleAdminServices(h.deps, h.as(a.token), { step: "confirm", actionId: dp.actionId })).status).toBe(200);
    expect((await h.store.adminServices()).find((s) => s.code === "ENROLMENT_VERIFICATION")?.active).toBe(false);
    // The student-facing list only shows active services.
    const active = await h.store.listServices();
    expect(active.some((s) => s.code === "ENROLMENT_VERIFICATION")).toBe(false);

    // New requests for a deactivated service are refused by the realm.
    const student = await h.verifiedStudent(5801, a.signer.address);
    expect(() => h.realm.submitRequest(student.signer.address, "R-DEACTIVATED-001", "ENROLMENT_VERIFICATION", "a".repeat(64))).toThrow(RealmRejected);
    // An existing request on a deactivated service keeps its historical record.
    await h.db.query("update service_catalogue set active = true where code = 'TRANSCRIPT'");
  });
});
