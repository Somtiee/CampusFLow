import { z } from "zod";
import { isGnoAddress } from "@/lib/wallet/address";

/**
 * Read-only access to the CampusFlow realm (Prompt 03) through `vm/qeval`:
 * no transaction, no gas, no signature. These reads are the authority for
 * roles, verification state and suspension (docs/AUTH_DATA_ARCHITECTURE.md §5).
 *
 * Only functions that exist in chain/campusflow/queries.gno are called:
 * GetAccount, VerifyAccountCommitment, GetAuditEntry, GetRequest,
 * VerifyRequestCommitment, GetRequestHistory and VerifyAuditChain.
 *
 * Every argument is validated before it is interpolated into the qeval
 * expression (addresses are bech32 g1…, commitments are 64 lowercase hex,
 * sequence numbers are safe integers), so no input can change the
 * expression's shape.
 */

/** Evaluates `expression` in `pkgPath` and returns qeval's raw text output. */
export type QevalFn = (pkgPath: string, expression: string) => Promise<string>;

export class RealmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RealmUnavailableError";
  }
}

export const REALM_ACCESS_STATES = [
  "UNREGISTERED",
  "PENDING_VERIFICATION",
  "VERIFICATION_REJECTED",
  "REGISTRATION_WITHDRAWN",
  "VERIFIED_STUDENT",
  "SERVICE_OFFICER",
  "DEPARTMENT_ADMIN",
  "INSTITUTION_ADMIN",
  "ROLE_REVOKED",
  "SUSPENDED",
] as const;
export type RealmAccessState = (typeof REALM_ACCESS_STATES)[number];

/** GetAccount(addr) JSON (queries.gno accountJSON). */
export const chainAccountSchema = z.object({
  address: z.string(),
  category: z.enum(["STUDENT", "STAFF"]),
  verification: z.enum(["PENDING_VERIFICATION", "VERIFIED", "REJECTED", "WITHDRAWN"]),
  role: z.enum(["NONE", "SERVICE_OFFICER", "DEPARTMENT_ADMIN", "INSTITUTION_ADMIN"]),
  department: z.string(),
  standing: z.enum(["ACTIVE", "SUSPENDED"]),
  roleRevoked: z.boolean(),
  accessState: z.enum(REALM_ACCESS_STATES),
  commitment: z.string(),
  registeredSeq: z.number().int().nonnegative(),
  updatedSeq: z.number().int().nonnegative(),
});
export type ChainAccount = z.infer<typeof chainAccountSchema>;

/** GetRequest(id) JSON (queries.gno requestJSON). */
export const chainRequestSchema = z.object({
  id: z.string(),
  owner: z.string(),
  service: z.string(),
  department: z.string(),
  status: z.enum([
    "SUBMITTED", "UNDER_REVIEW", "NEEDS_INFORMATION", "APPROVED",
    "READY_FOR_COLLECTION", "COMPLETED", "REJECTED", "CANCELLED",
  ]),
  terminal: z.boolean(),
  assignee: z.string(),
  commitment: z.string(),
  revision: z.number().int().nonnegative(),
  createdSeq: z.number().int().nonnegative(),
  updatedSeq: z.number().int().nonnegative(),
});
export type ChainRequest = z.infer<typeof chainRequestSchema>;

/** GetDepartment(code) JSON (queries.gno). */
export const chainDepartmentSchema = z.object({
  code: z.string(),
  active: z.boolean(),
  createdSeq: z.number().int().nonnegative(),
  updatedSeq: z.number().int().nonnegative(),
});
export type ChainDepartment = z.infer<typeof chainDepartmentSchema>;

/** GetService(code) JSON (queries.gno). */
export const chainServiceSchema = z.object({
  code: z.string(),
  department: z.string(),
  active: z.boolean(),
  createdSeq: z.number().int().nonnegative(),
  updatedSeq: z.number().int().nonnegative(),
});
export type ChainService = z.infer<typeof chainServiceSchema>;

/** GetStats() JSON (queries.gno). */
export const chainStatsSchema = z.object({
  accounts: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  departments: z.number().int().nonnegative(),
  services: z.number().int().nonnegative(),
  activeInstitutionAdmins: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
});
export type ChainStats = z.infer<typeof chainStatsSchema>;

/** GetAuditEntry(seq) JSON (queries.gno auditJSON). */
export const chainAuditEntrySchema = z.object({
  seq: z.number().int().nonnegative(),
  height: z.number().int(),
  kind: z.string(),
  subject: z.string(),
  action: z.string(),
  from: z.string(),
  to: z.string(),
  actor: z.string(),
  commitment: z.string(),
  /** The wallet an ASSIGN/UNASSIGN names (I2). Absent on older realms: "". */
  target: z.string().default(""),
  prevHash: z.string(),
  hash: z.string(),
});
export type ChainAuditEntry = z.infer<typeof chainAuditEntrySchema>;

/** One `CampusFlowAudit` event a transaction emitted, from this realm. */
export interface RealmTxEvent {
  seq: number;
  subject: string;
  action: string;
  actor: string;
  commitment: string;
  target: string;
  hash: string;
}

/**
 * A transaction as the node stored it. `ok` is false when the transaction was
 * included in a block but failed (its realm changes were rolled back).
 */
export type ChainTxLookup =
  | { found: false }
  | { found: true; hash: string; height: number; ok: boolean; events: RealmTxEvent[] };

export interface GasPrice {
  amount: number;
  denom: string;
  gas: number;
}

export interface RealmReader {
  readonly realmPath: string;
  readonly chainId: string;
  /** The account as the realm holds it, or null when unregistered. */
  getAccount(address: string): Promise<ChainAccount | null>;
  verifyAccountCommitment(address: string, commitment: string): Promise<boolean>;
  getAuditEntry(seq: number): Promise<ChainAuditEntry | null>;
  getRequest(id: string): Promise<ChainRequest | null>;
  verifyRequestCommitment(id: string, commitment: string): Promise<boolean>;
  getRequestHistory(id: string, offset: number, limit: number): Promise<ChainAuditEntry[]>;
  /** Identity audit entries of one account, oldest first. */
  getAccountHistory(address: string, offset: number, limit: number): Promise<ChainAuditEntry[]>;
  /** The department as the realm holds it, or null when it doesn't exist. */
  getDepartment(code: string): Promise<ChainDepartment | null>;
  /** The service as the realm holds it, or null when it doesn't exist. */
  getService(code: string): Promise<ChainService | null>;
  /** Non-sensitive counters, including the active institution admin count. */
  getStats(): Promise<ChainStats | null>;
  /** Recomputes the hashes of entries fromSeq..fromSeq+count-1 (count 1-50) and checks their links. */
  verifyAuditChain(fromSeq: number, count: number): Promise<boolean>;
  /** The chain's minimum gas price (auth/gasprice), or null when the chain reports none. */
  getGasPrice(): Promise<GasPrice | null>;
  /**
   * The hash (64 lowercase hex) of the successful transaction that wrote
   * audit entry `seq`, found by reading the block at `height` from the node:
   * the transaction whose CampusFlowAudit event from this realm carries that
   * sequence number (and, when `expectedHash` is given, the entry's own audit
   * hash). Null when the node doesn't hold it.
   */
  findAuditTx(seq: number, height: number, expectedHash?: string): Promise<string | null>;
  /** Looks a transaction up by hash on the node (never trusts the caller's claim about it). */
  getTx(hash: string): Promise<ChainTxLookup>;
}

// ── Transaction hashes ──────────────────────────────────────────────────────
/**
 * Canonical form of a transaction hash: 64 lowercase hex. Accepts hex or the
 * base64 form the node and Adena use. Anything that is not exactly 32 bytes
 * is rejected (null).
 */
export function normalizeTxHash(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) return s.toLowerCase();
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) return null;
  const bytes = Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return bytes.length === 32 ? bytes.toString("hex") : null;
}

/** sha256 of the raw transaction bytes, as Tendermint2 hashes transactions. */
export async function txHashOf(txBase64: string): Promise<string> {
  const bytes = Buffer.from(txBase64, "base64");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).toString("hex");
}

/**
 * Extracts this realm's CampusFlowAudit events from a deliver-tx result as
 * the node serialises it (`ResponseBase.Events`: `{ type, attrs: [{ key,
 * value }], pkg_path }`). Events emitted by any other package are ignored, so
 * another realm cannot forge one.
 *
 * The installed `@gnolang/tm2-js-client` adapter JSON-stringifies
 * `ResponseBase.Events` (see adaptResponseBase in its adapters); the raw RPC
 * shape has an array. Both accepted; anything else yields no events.
 */
export function realmAuditEvents(deliver: unknown, realmPath: string): { ok: boolean; events: RealmTxEvent[] } {
  const base = (deliver as { ResponseBase?: { Error?: unknown; Events?: unknown } } | null)?.ResponseBase;
  const ok = base !== undefined && (base.Error === null || base.Error === undefined || base.Error === "");
  let raw: unknown = base?.Events;
  if (typeof raw === "string") {
    try {
      raw = raw.length > 0 ? JSON.parse(raw) : [];
    } catch {
      raw = [];
    }
  }
  const events: RealmTxEvent[] = [];
  const list = Array.isArray(raw) ? raw : [];
  for (const ev of list as { type?: unknown; pkg_path?: unknown; attrs?: unknown }[]) {
    if (ev?.type !== "CampusFlowAudit" || ev.pkg_path !== realmPath || !Array.isArray(ev.attrs)) continue;
    const a = new Map<string, string>();
    for (const kv of ev.attrs as { key?: unknown; value?: unknown }[]) {
      if (typeof kv?.key === "string" && typeof kv.value === "string") a.set(kv.key, kv.value);
    }
    const seq = Number(a.get("seq"));
    if (!Number.isSafeInteger(seq) || seq < 1) continue;
    events.push({
      seq,
      subject: a.get("subject") ?? "",
      action: a.get("action") ?? "",
      actor: a.get("actor") ?? "",
      commitment: a.get("commitment") ?? "",
      target: a.get("target") ?? "",
      hash: a.get("hash") ?? "",
    });
  }
  return { ok, events };
}

/** What the reader needs from the node to resolve transactions. */
export interface TxTransport {
  /** Base64 transactions of the block at `height`, in order, and their deliver results. */
  block(height: number): Promise<{ txs: string[]; results: unknown[] } | null>;
  /** The node's `tx` lookup by 64-hex hash; null when unknown. */
  tx(hexHash: string): Promise<{ height: number; result: unknown } | null>;
}

// ── qeval output parsing ────────────────────────────────────────────────────
// qeval renders a result as `(<value> <type>)`, e.g. `("VERIFIED_STUDENT" string)`
// or `(true bool)`. String values are Go-quoted (strconv.Quote).

export function parseQevalString(raw: string): string {
  // Go-quoted strings never contain a raw newline, so `.` suffices.
  const match = /^\((".*") string\)$/.exec(raw.trim());
  if (!match) throw new RealmUnavailableError("Unexpected qeval output (expected string)");
  try {
    const value: unknown = JSON.parse(match[1]);
    if (typeof value !== "string") throw new Error("not a string");
    return value;
  } catch {
    throw new RealmUnavailableError("Unparseable qeval string");
  }
}

export function parseQevalBool(raw: string): boolean {
  const match = /^\((true|false) bool\)\s*$/.exec(raw.trim());
  if (!match) throw new RealmUnavailableError("Unexpected qeval output (expected bool)");
  return match[1] === "true";
}

function parseJson<T>(text: string, schema: z.ZodType<T>, what: string): T | null {
  if (text === "null") return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RealmUnavailableError(`Unparseable ${what} JSON`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RealmUnavailableError(`Unexpected ${what} shape`);
  return parsed.data;
}

/** Parses a qeval JSON array of audit entries (history queries). */
function parseAuditList(text: string): ChainAuditEntry[] {
  if (text === "[]" || text === "") return [];
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new RealmUnavailableError("Unparseable history"); }
  if (!Array.isArray(v)) throw new RealmUnavailableError("Unexpected history shape");
  const out: ChainAuditEntry[] = [];
  for (const item of v) {
    const p = chainAuditEntrySchema.safeParse(item);
    if (!p.success) throw new RealmUnavailableError("Unexpected audit shape");
    out.push(p.data);
  }
  return out;
}

const COMMITMENT = /^[0-9a-f]{64}$/;

export interface RealmReaderOptions {
  realmPath: string;
  chainId: string;
  qeval: QevalFn;
  gasPrice?: () => Promise<GasPrice | null>;
  /** Block and transaction lookups. Without it, no hash can be located (all stay null). */
  tx?: TxTransport;
}

export function createRealmReader(options: RealmReaderOptions): RealmReader {
  const { realmPath, chainId, qeval } = options;
  if (!/^gno\.land\/r\/[a-z0-9_/]+$/.test(realmPath)) throw new TypeError("Invalid realm path");

  const evaluate = async (expression: string) => {
    try {
      return await qeval(realmPath, expression);
    } catch (error) {
      if (error instanceof RealmUnavailableError) throw error;
      throw new RealmUnavailableError(`qeval ${expression.split("(")[0]} failed: ${error instanceof Error ? error.message : "error"}`);
    }
  };

  const address = (value: string) => {
    if (!isGnoAddress(value)) throw new TypeError("Invalid Gno address");
    return value;
  };
  const REQUEST_ID = /^[A-Za-z][A-Za-z0-9-]{7,63}$/;
  const requestId = (value: string) => {
    if (!REQUEST_ID.test(value)) throw new TypeError("Invalid request id");
    return value;
  };
  const CODE = /^[A-Z][A-Z0-9_]{1,31}$/;
  const isCodeValue = (value: string) => typeof value === "string" && CODE.test(value);

  return {
    realmPath,
    chainId,
    async getAccount(addr) {
      const raw = await evaluate(`GetAccount("${address(addr)}")`);
      return parseJson(parseQevalString(raw), chainAccountSchema, "account");
    },
    async verifyAccountCommitment(addr, commitment) {
      if (!COMMITMENT.test(commitment)) return false;
      const raw = await evaluate(`VerifyAccountCommitment("${address(addr)}", "${commitment}")`);
      return parseQevalBool(raw);
    },
    async getAuditEntry(seq) {
      if (!Number.isSafeInteger(seq) || seq < 1) return null;
      const raw = await evaluate(`GetAuditEntry(${seq})`);
      return parseJson(parseQevalString(raw), chainAuditEntrySchema, "audit entry");
    },
    async getRequest(id) {
      const raw = await evaluate(`GetRequest("${requestId(id)}")`);
      return parseJson(parseQevalString(raw), chainRequestSchema, "request");
    },
    async verifyRequestCommitment(id, commitment) {
      if (!COMMITMENT.test(commitment)) return false;
      const raw = await evaluate(`VerifyRequestCommitment("${requestId(id)}", "${commitment}")`);
      return parseQevalBool(raw);
    },
    async getRequestHistory(id, offset, limit) {
      const off = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
      const lim = Number.isSafeInteger(limit) && limit >= 1 && limit <= 50 ? limit : 50; // realm mustPage: 1-50
      const raw = await evaluate(`GetRequestHistory("${requestId(id)}", ${off}, ${lim})`);
      const text = parseQevalString(raw);
      if (text === "[]" || text === "") return [];
      let v: unknown;
      try { v = JSON.parse(text); } catch { throw new RealmUnavailableError("Unparseable history"); }
      if (!Array.isArray(v)) throw new RealmUnavailableError("Unexpected history shape");
      const out: ChainAuditEntry[] = [];
      for (const item of v) {
        const p = chainAuditEntrySchema.safeParse(item);
        if (!p.success) throw new RealmUnavailableError("Unexpected audit shape");
        out.push(p.data);
      }
      return out;
    },
    async getAccountHistory(addr, offset, limit) {
      const off = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
      const lim = Number.isSafeInteger(limit) && limit >= 1 && limit <= 50 ? limit : 50;
      const raw = await evaluate(`GetAccountHistory("${address(addr)}", ${off}, ${lim})`);
      return parseAuditList(parseQevalString(raw));
    },
    async getDepartment(code) {
      if (!isCodeValue(code)) return null;
      const raw = await evaluate(`GetDepartment("${code}")`);
      return parseJson(parseQevalString(raw), chainDepartmentSchema, "department");
    },
    async getService(code) {
      if (!isCodeValue(code)) return null;
      const raw = await evaluate(`GetService("${code}")`);
      return parseJson(parseQevalString(raw), chainServiceSchema, "service");
    },
    async getStats() {
      const raw = await evaluate("GetStats()");
      return parseJson(parseQevalString(raw), chainStatsSchema, "stats");
    },
    async verifyAuditChain(fromSeq, count) {
      if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) return false;
      if (!Number.isSafeInteger(count) || count < 1 || count > 50) return false;
      const raw = await evaluate(`VerifyAuditChain(${fromSeq}, ${count})`);
      return parseQevalBool(raw);
    },
    async getGasPrice() {
      if (!options.gasPrice) return null;
      try {
        return await options.gasPrice();
      } catch (error) {
        throw new RealmUnavailableError(`gas price query failed: ${error instanceof Error ? error.message : "error"}`);
      }
    },
    async findAuditTx(seq, height, expectedHash) {
      if (!options.tx || !Number.isSafeInteger(seq) || seq < 1 || !Number.isSafeInteger(height) || height < 1) return null;
      let block;
      try {
        block = await options.tx.block(height);
      } catch (error) {
        throw new RealmUnavailableError(`block query failed: ${error instanceof Error ? error.message : "error"}`);
      }
      if (!block) return null;
      for (let i = 0; i < block.txs.length; i++) {
        const { ok, events } = realmAuditEvents(block.results[i], realmPath);
        if (!ok) continue;
        const match = events.some(
          (e) => e.seq === seq && (expectedHash === undefined || e.hash === expectedHash),
        );
        if (match) return txHashOf(block.txs[i]);
      }
      return null;
    },
    async getTx(hash) {
      const hex = normalizeTxHash(hash);
      if (!hex || !options.tx) return { found: false };
      let res;
      try {
        res = await options.tx.tx(hex);
      } catch (error) {
        throw new RealmUnavailableError(`tx query failed: ${error instanceof Error ? error.message : "error"}`);
      }
      if (!res) return { found: false };
      const { ok, events } = realmAuditEvents(res.result, realmPath);
      return { found: true, hash: hex, height: res.height, ok, events };
    },
  };
}
