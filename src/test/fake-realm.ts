import { createHash } from "node:crypto";
import type { ChainAccount, ChainAuditEntry, ChainRequest, ChainTxLookup, GasPrice, RealmReader, RealmTxEvent } from "@/lib/gno/realm-reader";
import { normalizeTxHash, RealmUnavailableError } from "@/lib/gno/realm-reader";

/**
 * TEST-ONLY in-memory double of the CampusFlow realm.
 *
 * It implements the read interface the server uses (RealmReader) and
 * simulates the effect of the realm transactions the tests need, applying
 * the same rules as chain/campusflow (identity.gno, authz.gno): only
 * institution admins verify students and reject registrations; department
 * admins grant service officers of their own department only; nobody acts on
 * their own account. It is NOT a representation of real on-chain state and
 * must never be wired into the application (see docs/AUTH_DATA_ARCHITECTURE.md
 * §5: local development uses a real gnodev chain).
 */
export class RealmRejected extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export class FakeRealm implements RealmReader {
  readonly realmPath = "gno.land/r/campusflow/testonly";
  readonly chainId: string;
  available = true;
  reads = 0;
  private readonly accounts = new Map<string, Mutable<ChainAccount>>();
  private readonly audit: ChainAuditEntry[] = [];
  private readonly requests = new Map<string, Mutable<ChainRequest> & { history: number[] }>();
  private readonly usedCommitments = new Set<string>();
  /** Service code → department code, as the realm's CreateService recorded it. */
  readonly serviceDepartments = new Map<string, string>();
  /** Departments created on the (fake) realm: code → active. */
  private readonly departments = new Map<string, { code: string; active: boolean; createdSeq: number; updatedSeq: number }>();
  /** Services created on the (fake) realm: code → department + active. */
  private readonly services = new Map<string, { code: string; department: string; active: boolean; createdSeq: number; updatedSeq: number }>();
  private activeInstitutionAdmins = 0;
  private auditHead = "";
  /** Lets a test make the realm answer for another address (tampering). */
  impersonate: { asked: string; answer: string } | null = null;

  constructor(chainId = "onyx-1") {
    this.chainId = chainId;
  }

  // ── RealmReader ───────────────────────────────────────────────────────────
  async getAccount(address: string): Promise<ChainAccount | null> {
    this.ensureUp();
    this.reads++;
    const key = this.impersonate?.asked === address ? this.impersonate.answer : address;
    const a = this.accounts.get(key);
    return a ? { ...a } : null;
  }

  async verifyAccountCommitment(address: string, commitment: string): Promise<boolean> {
    this.ensureUp();
    return this.accounts.get(address)?.commitment === commitment;
  }

  async getAuditEntry(seq: number): Promise<ChainAuditEntry | null> {
    this.ensureUp();
    return this.audit.find((e) => e.seq === seq) ?? null;
  }

  /** Test switch: when set, getGasPrice() answers with this chain price (null = no fee market). */
  gasPrice: GasPrice | null = null;

  async getGasPrice(): Promise<GasPrice | null> {
    this.ensureUp();
    return this.gasPrice;
  }

  async getRequest(id: string): Promise<ChainRequest | null> {
    this.ensureUp();
    const r = this.requests.get(id);
    if (!r) return null;
    // Return a snapshot without the internal history field.
    const { history: _h, ...out } = r;
    void _h;
    return { ...out };
  }

  async verifyRequestCommitment(id: string, commitment: string): Promise<boolean> {
    this.ensureUp();
    return this.requests.get(id)?.commitment === commitment;
  }

  async getRequestHistory(id: string, offset: number, limit: number): Promise<ChainAuditEntry[]> {
    this.ensureUp();
    const r = this.requests.get(id);
    if (!r) return [];
    const slice = r.history.slice(offset, offset + limit);
    return slice.map((seq) => this.audit.find((e) => e.seq === seq)!).filter(Boolean);
  }

  async getAccountHistory(address: string, offset: number, limit: number): Promise<ChainAuditEntry[]> {
    this.ensureUp();
    const rows = this.audit.filter((e) => e.subject === address);
    return rows.slice(offset, offset + limit);
  }

  async getDepartment(code: string): Promise<{ code: string; active: boolean; createdSeq: number; updatedSeq: number } | null> {
    this.ensureUp();
    const d = this.departments.get(code);
    return d ? { ...d } : null;
  }

  async getService(code: string): Promise<{ code: string; department: string; active: boolean; createdSeq: number; updatedSeq: number } | null> {
    this.ensureUp();
    const s = this.services.get(code);
    return s ? { ...s } : null;
  }

  /** Test-only: make GetStats report this many active institution admins. */
  statsAdminsOverride: number | null = null;

  async getStats(): Promise<{ accounts: number; requests: number; departments: number; services: number; activeInstitutionAdmins: number; seq: number }> {
    this.ensureUp();
    return {
      accounts: this.accounts.size,
      requests: this.requests.size,
      departments: this.departments.size,
      services: this.services.size,
      activeInstitutionAdmins: this.statsAdminsOverride ?? this.activeInstitutionAdmins,
      seq: this.audit.length,
    };
  }

  private ensureUp() {
    if (!this.available) throw new RealmUnavailableError("fake realm offline");
  }

  // ── Simulated transactions ────────────────────────────────────────────────
  bootstrapInstitutionAdmin(address: string) {
    const a = this.create(address, "STAFF", "");
    a.verification = "VERIFIED";
    a.role = "INSTITUTION_ADMIN";
    this.activeInstitutionAdmins += 1;
    this.log(address, "BOOTSTRAP_ADMIN", address, "");
  }

  register(caller: string, category: "STUDENT" | "STAFF", commitment: string) {
    const existing = this.accounts.get(caller);
    if (existing && existing.verification !== "REJECTED" && existing.verification !== "WITHDRAWN") {
      throw new RealmRejected("ERR_ALREADY_REGISTERED");
    }
    const a = existing ?? this.create(caller, category, commitment);
    Object.assign(a, { category, verification: "PENDING_VERIFICATION", role: "NONE", department: "", roleRevoked: false, commitment });
    this.log(caller, category === "STUDENT" ? "REGISTER_STUDENT" : "REGISTER_STAFF", caller, commitment);
  }

  verifyStudent(caller: string, student: string) {
    this.mustInstitutionAdmin(caller);
    if (caller === student) throw new RealmRejected("ERR_SELF_ACTION");
    const a = this.mustActive(student);
    if (a.category !== "STUDENT") throw new RealmRejected("ERR_WRONG_CATEGORY");
    if (a.verification !== "PENDING_VERIFICATION") throw new RealmRejected("ERR_INVALID_STATE");
    a.verification = "VERIFIED";
    this.log(student, "VERIFY_STUDENT", caller, "");
  }

  rejectRegistration(caller: string, applicant: string, reasonCommitment: string) {
    this.mustInstitutionAdmin(caller);
    if (caller === applicant) throw new RealmRejected("ERR_SELF_ACTION");
    const a = this.mustActive(applicant);
    if (a.verification !== "PENDING_VERIFICATION") throw new RealmRejected("ERR_INVALID_STATE");
    a.verification = "REJECTED";
    this.log(applicant, "REJECT_REGISTRATION", caller, reasonCommitment);
  }

  grant(caller: string, staff: string, role: "SERVICE_OFFICER" | "DEPARTMENT_ADMIN" | "INSTITUTION_ADMIN", dept = "") {
    const c = this.accounts.get(caller);
    if (!c || c.standing !== "ACTIVE") throw new RealmRejected("ERR_UNAUTHORIZED");
    const manager = c.role === "INSTITUTION_ADMIN" || (c.role === "DEPARTMENT_ADMIN" && c.department === dept);
    if (role === "SERVICE_OFFICER" ? !manager : c.role !== "INSTITUTION_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
    if (caller === staff) throw new RealmRejected("ERR_SELF_ACTION");
    const a = this.mustActive(staff);
    if (a.category !== "STAFF") throw new RealmRejected("ERR_WRONG_CATEGORY");
    a.role = role;
    a.department = role === "INSTITUTION_ADMIN" ? "" : dept;
    a.verification = "VERIFIED";
    a.roleRevoked = false;
    if (role === "INSTITUTION_ADMIN") this.activeInstitutionAdmins += 1;
    const action = { SERVICE_OFFICER: "GRANT_SERVICE_OFFICER", DEPARTMENT_ADMIN: "GRANT_DEPARTMENT_ADMIN", INSTITUTION_ADMIN: "GRANT_INSTITUTION_ADMIN" }[role];
    this.log(staff, action, caller, "");
  }

  revokeRole(caller: string, staff: string, reasonCommitment = "") {
    const c = this.mustActive(caller);
    const a = this.mustActive(staff);
    if (caller === staff) throw new RealmRejected("ERR_SELF_ACTION");
    if (a.role === "NONE") throw new RealmRejected("ERR_INVALID_ROLE_CHANGE");
    if (a.role === "INSTITUTION_ADMIN") {
      if (c.role !== "INSTITUTION_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
      if (c.role === "INSTITUTION_ADMIN" && a.standing === "ACTIVE") {
        if (this.activeInstitutionAdmins <= 1) throw new RealmRejected("ERR_LAST_ADMIN");
        this.activeInstitutionAdmins -= 1;
      }
    } else if (a.role === "DEPARTMENT_ADMIN") {
      if (c.role !== "INSTITUTION_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
    } else if (a.role === "SERVICE_OFFICER") {
      const manager = c.role === "INSTITUTION_ADMIN" || (c.role === "DEPARTMENT_ADMIN" && c.department === a.department);
      if (!manager) throw new RealmRejected("ERR_UNAUTHORIZED");
    }
    a.role = "NONE";
    a.department = "";
    a.roleRevoked = true;
    this.log(staff, "REVOKE_ROLE", caller, reasonCommitment);
  }

  suspend(caller: string, target: string, reasonCommitment = "") {
    const c = this.mustActive(caller);
    if (c.role !== "INSTITUTION_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
    if (caller === target) throw new RealmRejected("ERR_SELF_ACTION");
    const a = this.accounts.get(target);
    if (!a) throw new RealmRejected("ERR_NOT_REGISTERED");
    if (a.standing === "SUSPENDED") throw new RealmRejected("ERR_UNCHANGED");
    if (a.role === "INSTITUTION_ADMIN") {
      if (this.activeInstitutionAdmins <= 1) throw new RealmRejected("ERR_LAST_ADMIN");
      this.activeInstitutionAdmins -= 1;
    }
    a.standing = "SUSPENDED";
    this.log(target, "SUSPEND_ACCOUNT", caller, reasonCommitment);
  }

  reactivate(caller: string, target: string) {
    const c = this.mustActive(caller);
    if (c.role !== "INSTITUTION_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
    if (caller === target) throw new RealmRejected("ERR_SELF_ACTION");
    const a = this.accounts.get(target);
    if (!a) throw new RealmRejected("ERR_NOT_REGISTERED");
    if (a.standing !== "SUSPENDED") throw new RealmRejected("ERR_UNCHANGED");
    a.standing = "ACTIVE";
    if (a.role === "INSTITUTION_ADMIN") this.activeInstitutionAdmins += 1;
    this.log(target, "REACTIVATE_ACCOUNT", caller, "");
  }

  withdrawRegistration(caller: string) {
    const a = this.mustActive(caller);
    if (a.verification !== "PENDING_VERIFICATION") throw new RealmRejected("ERR_INVALID_STATE");
    a.verification = "WITHDRAWN";
    this.log(caller, "WITHDRAW_REGISTRATION", caller, "");
  }

  // ── Institution configuration (mirrors institution.gno) ───────────────────
  /** Test-only: pre-existing department created at deployment (CreateDepartment). */
  seedDepartment(code: string) {
    if (this.departments.has(code)) return;
    const seq = this.audit.length + 1;
    this.departments.set(code, { code, active: true, createdSeq: seq, updatedSeq: seq });
  }

  /** Test-only: pre-existing service created at deployment (CreateService). */
  seedService(code: string, dept: string) {
    if (this.services.has(code)) return;
    const seq = this.audit.length + 1;
    this.services.set(code, { code, department: dept, active: true, createdSeq: seq, updatedSeq: seq });
    this.serviceDepartments.set(code, dept);
  }

  createDepartment(caller: string, code: string) {
    this.mustInstitutionAdmin(caller);
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) throw new RealmRejected("ERR_INVALID_CODE");
    if (this.departments.has(code)) throw new RealmRejected("ERR_DUPLICATE_DEPARTMENT");
    const seq = this.audit.length + 1;
    this.departments.set(code, { code, active: true, createdSeq: seq, updatedSeq: seq });
    this.log(code, "CREATE_DEPARTMENT", caller, "");
  }

  setDepartmentActive(caller: string, code: string, active: boolean) {
    this.mustInstitutionAdmin(caller);
    const d = this.departments.get(code);
    if (!d) throw new RealmRejected("ERR_UNKNOWN_DEPARTMENT");
    if (d.active === active) throw new RealmRejected("ERR_UNCHANGED");
    d.active = active;
    d.updatedSeq = this.audit.length + 1;
    this.log(code, "SET_DEPARTMENT_ACTIVE", caller, "");
  }

  createService(caller: string, code: string, dept: string) {
    const c = this.mustActive(caller);
    const manager = c.role === "INSTITUTION_ADMIN" || (c.role === "DEPARTMENT_ADMIN" && c.department === dept);
    if (!manager) throw new RealmRejected(c.role === "DEPARTMENT_ADMIN" ? "ERR_OUT_OF_SCOPE" : "ERR_UNAUTHORIZED");
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) throw new RealmRejected("ERR_INVALID_CODE");
    const d = this.departments.get(dept);
    if (!d) throw new RealmRejected("ERR_UNKNOWN_DEPARTMENT");
    if (!d.active) throw new RealmRejected("ERR_DEPARTMENT_INACTIVE");
    if (this.services.has(code)) throw new RealmRejected("ERR_DUPLICATE_SERVICE");
    const seq = this.audit.length + 1;
    this.services.set(code, { code, department: dept, active: true, createdSeq: seq, updatedSeq: seq });
    this.serviceDepartments.set(code, dept);
    this.log(code, "CREATE_SERVICE", caller, "");
  }

  setServiceActive(caller: string, code: string, active: boolean) {
    const c = this.mustActive(caller);
    const s = this.services.get(code);
    if (!s) throw new RealmRejected("ERR_UNKNOWN_SERVICE");
    const manager = c.role === "INSTITUTION_ADMIN" || (c.role === "DEPARTMENT_ADMIN" && c.department === s.department);
    if (!manager) throw new RealmRejected(c.role === "DEPARTMENT_ADMIN" ? "ERR_OUT_OF_SCOPE" : "ERR_UNAUTHORIZED");
    if (s.active === active) throw new RealmRejected("ERR_UNCHANGED");
    s.active = active;
    s.updatedSeq = this.audit.length + 1;
    this.log(code, "SET_SERVICE_ACTIVE", caller, "");
  }

  // ── Request engine (mirrors requests.gno + authz.gno) ──────────────────────
  submitRequest(caller: string, id: string, serviceCode: string, commitment: string) {
    const acc = this.mustActive(caller);
    if (acc.accessState !== "VERIFIED_STUDENT") throw new RealmRejected("ERR_NOT_VERIFIED_STUDENT");
    if (this.requests.has(id)) throw new RealmRejected("ERR_DUPLICATE_REQUEST");
    if (this.usedCommitments.has(commitment)) throw new RealmRejected("ERR_DUPLICATE_COMMITMENT");
    const department = this.serviceDepartments.get(serviceCode);
    if (department === undefined) throw new RealmRejected("ERR_UNKNOWN_SERVICE");
    const svc = this.services.get(serviceCode);
    if (svc && !svc.active) throw new RealmRejected("ERR_SERVICE_INACTIVE");
    const dep = this.departments.get(department);
    if (dep && !dep.active) throw new RealmRejected("ERR_DEPARTMENT_INACTIVE");
    const seq = this.audit.length + 1;
    const r: Mutable<ChainRequest> & { history: number[] } = {
      id, owner: caller, service: serviceCode, department,
      status: "SUBMITTED", terminal: false, assignee: "",
      commitment, revision: 1, createdSeq: seq, updatedSeq: seq, history: [],
    };
    this.requests.set(id, r);
    this.usedCommitments.add(commitment);
    this.logRequest(r, "SUBMIT", caller, commitment, "");
  }

  cancelRequest(caller: string, id: string, reasonCommitment: string) {
    this.mustActive(caller);
    const r = this.mustRequest(id);
    if (r.owner !== caller) throw new RealmRejected("ERR_NOT_OWNER");
    if (r.terminal) throw new RealmRejected("ERR_TERMINAL_STATE");
    if (!["SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION"].includes(r.status)) throw new RealmRejected("ERR_CANCELLATION_REFUSED");
    this.transition(r, r.status, "CANCELLED", "CANCEL", caller, reasonCommitment);
  }

  resubmitRequest(caller: string, id: string, newCommitment: string) {
    this.mustActive(caller);
    const r = this.mustRequest(id);
    if (r.owner !== caller) throw new RealmRejected("ERR_NOT_OWNER");
    if (this.usedCommitments.has(newCommitment)) throw new RealmRejected("ERR_DUPLICATE_COMMITMENT");
    this.mustFrom(r, "NEEDS_INFORMATION");
    this.usedCommitments.add(newCommitment);
    r.commitment = newCommitment;
    r.revision++;
    this.transition(r, "NEEDS_INFORMATION", "UNDER_REVIEW", "RESUBMIT", caller, newCommitment);
  }

  startReview(caller: string, id: string) {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    this.transition(r, "SUBMITTED", "UNDER_REVIEW", "START_REVIEW", caller, "");
  }

  requestInformation(caller: string, id: string, noteCommitment: string) {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    mustCommitment(noteCommitment);
    this.transition(r, "UNDER_REVIEW", "NEEDS_INFORMATION", "REQUEST_INFORMATION", caller, noteCommitment);
  }

  approveRequest(caller: string, id: string, decisionCommitment = "") {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    if (decisionCommitment) mustCommitment(decisionCommitment);
    this.transition(r, "UNDER_REVIEW", "APPROVED", "APPROVE", caller, decisionCommitment);
  }

  rejectRequest(caller: string, id: string, justificationCommitment: string) {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    mustCommitment(justificationCommitment);
    this.transition(r, "UNDER_REVIEW", "REJECTED", "REJECT", caller, justificationCommitment);
  }

  markReadyForCollection(caller: string, id: string) {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    this.transition(r, "APPROVED", "READY_FOR_COLLECTION", "MARK_READY_FOR_COLLECTION", caller, "");
  }

  completeRequest(caller: string, id: string, completionCommitment = "") {
    const r = this.mustRequest(id);
    this.mustHandler(caller, r);
    if (completionCommitment) mustCommitment(completionCommitment);
    this.transition(r, "READY_FOR_COLLECTION", "COMPLETED", "COMPLETE", caller, completionCommitment);
  }

  assignRequest(caller: string, id: string, officer: string) {
    const r = this.mustRequest(id);
    this.mustDepartmentAdminOf(caller, r.department);
    if (r.terminal) throw new RealmRejected("ERR_TERMINAL_STATE");
    const acc = this.accounts.get(officer);
    if (!acc || acc.role !== "SERVICE_OFFICER" || acc.department !== r.department) throw new RealmRejected("ERR_OUT_OF_SCOPE");
    if (acc.standing === "SUSPENDED") throw new RealmRejected("ERR_SUSPENDED");
    if (r.assignee === officer) throw new RealmRejected("ERR_UNCHANGED");
    r.assignee = officer;
    this.logRequest(r, "ASSIGN", caller, "", r.status, officer);
  }

  unassignRequest(caller: string, id: string) {
    const r = this.mustRequest(id);
    this.mustDepartmentAdminOf(caller, r.department);
    if (r.assignee === "") throw new RealmRejected("ERR_UNCHANGED");
    const previous = r.assignee;
    r.assignee = "";
    this.logRequest(r, "UNASSIGN", caller, "", r.status, previous);
  }

  async verifyAuditChain(fromSeq: number, count: number): Promise<boolean> {
    this.ensureUp();
    if (fromSeq < 1 || count < 1 || count > 50) return false;
    let prev = fromSeq > 1 ? this.audit[fromSeq - 2]?.hash : "";
    if (prev === undefined) return false;
    for (let i = 0; i < count; i++) {
      const e = this.audit[fromSeq - 1 + i];
      if (!e || e.prevHash !== prev || auditHash(e) !== e.hash) return false;
      prev = e.hash;
    }
    return true;
  }

  /** Test-only: corrupt a stored audit entry so verification must fail. */
  tamperAudit(seq: number) {
    const e = this.audit[seq - 1] as Mutable<ChainAuditEntry> | undefined;
    if (e) e.commitment = "f".repeat(64);
  }

  private mustRequest(id: string) {
    const r = this.requests.get(id);
    if (!r) throw new RealmRejected("ERR_UNKNOWN_REQUEST");
    return r;
  }

  private mustHandler(caller: string, r: ChainRequest) {
    const acc = this.accounts.get(caller);
    if (!acc || (acc.role !== "SERVICE_OFFICER" && acc.role !== "DEPARTMENT_ADMIN")) throw new RealmRejected("ERR_UNAUTHORIZED");
    if (acc.standing === "SUSPENDED") throw new RealmRejected("ERR_SUSPENDED");
    if (acc.department !== r.department) throw new RealmRejected("ERR_OUT_OF_SCOPE");
    if (acc.role === "SERVICE_OFFICER" && r.assignee !== "" && r.assignee !== caller) throw new RealmRejected("ERR_NOT_ASSIGNEE");
    if (r.owner === caller) throw new RealmRejected("ERR_SELF_ACTION");
  }

  private mustDepartmentAdminOf(caller: string, dept: string) {
    const acc = this.accounts.get(caller);
    if (!acc || acc.role !== "DEPARTMENT_ADMIN") throw new RealmRejected("ERR_UNAUTHORIZED");
    if (acc.standing === "SUSPENDED") throw new RealmRejected("ERR_SUSPENDED");
    if (acc.department !== dept) throw new RealmRejected("ERR_OUT_OF_SCOPE");
  }

  private mustFrom(r: ChainRequest, from: ChainRequest["status"]) {
    if (r.status === from) return;
    if (r.terminal) throw new RealmRejected("ERR_TERMINAL_STATE");
    throw new RealmRejected("ERR_INVALID_TRANSITION");
  }

  private transition(
    r: Mutable<ChainRequest> & { history: number[] },
    from: ChainRequest["status"], to: ChainRequest["status"], action: string, actor: string, commitment: string,
  ) {
    this.mustFrom(r, from);
    if (!ALLOWED[from]?.includes(to)) throw new RealmRejected("ERR_INVALID_TRANSITION");
    r.status = to;
    r.terminal = to === "COMPLETED" || to === "REJECTED" || to === "CANCELLED";
    this.logRequest(r, action, actor, commitment, from);
  }

  private logRequest(r: Mutable<ChainRequest> & { history: number[] }, action: string, actor: string, commitment: string, from: string, target = "") {
    const seq = this.audit.length + 1;
    this.append({ seq, height: 1000 + seq, kind: "request", subject: r.id, action, from, to: r.status, actor, commitment, target, prevHash: "", hash: "" });
    r.updatedSeq = seq;
    r.history.push(seq);
  }

  private append(e: ChainAuditEntry) {
    const entry = { ...e, prevHash: this.auditHead };
    entry.hash = auditHash(entry);
    this.audit.push(entry);
    this.auditHead = entry.hash;
    // Every realm call that writes is one transaction in one block; each
    // writes exactly one audit entry. Its hash is what the node would index.
    const hash = createHash("sha256").update(`tx:${this.chainId}:${entry.seq}:${entry.hash}`).digest("hex");
    this.txs.set(hash, { height: entry.height, ok: true, events: [eventOf(entry)] });
    this.txBySeq.set(entry.seq, hash);
  }

  // ── Transactions (what the node's block and tx queries return) ────────────
  private readonly txs = new Map<string, { height: number; ok: boolean; events: RealmTxEvent[] }>();
  private readonly txBySeq = new Map<number, string>();
  /** Test switch: the node cannot locate transactions (block/tx queries return nothing). */
  txIndexAvailable = true;

  async findAuditTx(seq: number, height: number, expectedHash?: string): Promise<string | null> {
    this.ensureUp();
    if (!this.txIndexAvailable) return null;
    const hash = this.txBySeq.get(seq);
    if (!hash || this.txs.get(hash)?.height !== height) return null;
    if (expectedHash !== undefined) {
      const events = this.txs.get(hash)?.events ?? [];
      if (!events.some((e) => e.seq === seq && e.hash === expectedHash)) return null;
    }
    return hash;
  }

  async getTx(hash: string): Promise<ChainTxLookup> {
    this.ensureUp();
    const hex = normalizeTxHash(hash);
    const tx = hex && this.txIndexAvailable ? this.txs.get(hex) : undefined;
    return tx && hex ? { found: true, hash: hex, height: tx.height, ok: tx.ok, events: tx.events } : { found: false };
  }

  /** The hash of the transaction that wrote the most recent audit entry. */
  lastTxHash(): string {
    return this.txBySeq.get(this.audit.length)!;
  }

  /** The hash of the transaction that wrote entry `seq`. */
  txHashOf(seq: number): string {
    return this.txBySeq.get(seq)!;
  }

  /**
   * Records a transaction that was included in a block but FAILED (the realm
   * call aborted: no state change, no audit entry), as the node would.
   */
  failedTx(): string {
    const hash = createHash("sha256").update(`failed:${this.txs.size}:${Math.random()}`).digest("hex");
    this.txs.set(hash, { height: 1000 + this.audit.length, ok: false, events: [] });
    return hash;
  }

  // ── internals ─────────────────────────────────────────────────────────────
  private create(address: string, category: "STUDENT" | "STAFF", commitment: string) {
    const a: Mutable<ChainAccount> = {
      address,
      category,
      verification: "PENDING_VERIFICATION",
      role: "NONE",
      department: "",
      standing: "ACTIVE",
      roleRevoked: false,
      accessState: "UNREGISTERED",
      commitment,
      registeredSeq: this.audit.length + 1,
      updatedSeq: 0,
    };
    this.accounts.set(address, a);
    return a;
  }

  private mustActive(address: string) {
    const a = this.accounts.get(address);
    if (!a) throw new RealmRejected("ERR_NOT_REGISTERED");
    if (a.standing === "SUSPENDED") throw new RealmRejected("ERR_SUSPENDED");
    return a;
  }

  private mustInstitutionAdmin(address: string) {
    const a = this.accounts.get(address);
    if (!a || a.role !== "INSTITUTION_ADMIN" || a.standing !== "ACTIVE") throw new RealmRejected("ERR_UNAUTHORIZED");
  }

  private log(subject: string, action: string, actor: string, commitment: string) {
    const seq = this.audit.length + 1;
    this.append({ seq, height: 1000 + seq, kind: "identity", subject, action, from: "", to: "", actor, commitment, target: "", prevHash: "", hash: "" });
    const a = this.accounts.get(subject);
    if (a) {
      a.updatedSeq = seq;
      a.accessState = accessStateOf(a);
    }
  }
}

const ALLOWED: Partial<Record<ChainRequest["status"], ChainRequest["status"][]>> = {
  SUBMITTED: ["UNDER_REVIEW", "CANCELLED"],
  UNDER_REVIEW: ["NEEDS_INFORMATION", "APPROVED", "REJECTED", "CANCELLED"],
  NEEDS_INFORMATION: ["UNDER_REVIEW", "CANCELLED"],
  APPROVED: ["READY_FOR_COLLECTION"],
  READY_FOR_COLLECTION: ["COMPLETED"],
};

function mustCommitment(c: string) {
  if (!/^[0-9a-f]{64}$/.test(c)) throw new RealmRejected("ERR_INVALID_COMMITMENT");
}

/**
 * The same canonical encoding as audit.gno auditHash (domain, seq, height,
 * kind, subject, action, from, to, actor, commitment, prevHash, and the
 * target only when set), so the double's hash chain has the realm's shape.
 * Kinds are lowercase here, uppercase on the realm; hashes are not compared
 * across the two.
 */
function auditHash(e: ChainAuditEntry): string {
  let canonical = ["campusflow-audit-v1", e.seq, e.height, e.kind, e.subject, e.action, e.from, e.to, e.actor, e.commitment, e.prevHash].join("\n");
  if (e.target) canonical += `\ntarget:${e.target}`;
  return createHash("sha256").update(canonical).digest("hex");
}

function eventOf(e: ChainAuditEntry): RealmTxEvent {
  return { seq: e.seq, subject: e.subject, action: e.action, actor: e.actor, commitment: e.commitment, target: e.target, hash: e.hash };
}

/** Mirrors types.gno account.accessState(). */
function accessStateOf(a: ChainAccount): ChainAccount["accessState"] {
  if (a.standing === "SUSPENDED") return "SUSPENDED";
  if (a.role !== "NONE") return a.role;
  switch (a.verification) {
    case "PENDING_VERIFICATION":
      return "PENDING_VERIFICATION";
    case "REJECTED":
      return "VERIFICATION_REJECTED";
    case "WITHDRAWN":
      return "REGISTRATION_WITHDRAWN";
    case "VERIFIED":
      if (a.category === "STUDENT") return "VERIFIED_STUDENT";
      if (a.roleRevoked) return "ROLE_REVOKED";
  }
  return "UNREGISTERED";
}

/**
 * A well-formed 32-byte hash that names NO transaction on the realm double:
 * what a browser might report for a transaction that never landed, or for
 * someone else's transaction. The server must never store it.
 */
export const unknownTxHash = () => createHash("sha256").update(`unknown:${Math.random()}`).digest("hex");
