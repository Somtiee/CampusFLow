import { describe, expect, it } from "vitest";
import {
  createRealmReader,
  parseQevalBool,
  parseQevalString,
  realmAuditEvents,
  RealmUnavailableError,
  txHashOf,
  type TxTransport,
} from "./realm-reader";

const ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const account = {
  address: ADDR,
  category: "STUDENT",
  verification: "VERIFIED",
  role: "NONE",
  department: "",
  standing: "ACTIVE",
  roleRevoked: false,
  accessState: "VERIFIED_STUDENT",
  commitment: "ab".repeat(32),
  registeredSeq: 3,
  updatedSeq: 9,
};
const quoted = (s: string) => `(${JSON.stringify(s)} string)`;

describe("qeval output parsing", () => {
  it("parses strings and booleans in qeval's (value type) format", () => {
    expect(parseQevalString('("VERIFIED_STUDENT" string)')).toBe("VERIFIED_STUDENT");
    expect(parseQevalString(quoted('{"a":"b"}') + "\n")).toBe('{"a":"b"}');
    expect(parseQevalBool("(true bool)")).toBe(true);
    expect(parseQevalBool("(false bool)\n")).toBe(false);
    expect(() => parseQevalString("(1 int)")).toThrow(RealmUnavailableError);
    expect(() => parseQevalBool('("true" string)')).toThrow(RealmUnavailableError);
  });
});

describe("createRealmReader", () => {
  const calls: string[] = [];
  const reader = createRealmReader({
    realmPath: "gno.land/r/campusflow/v1",
    chainId: "onyx-1",
    qeval: async (_pkg, expr) => {
      calls.push(expr);
      if (expr.startsWith("GetAccount")) return quoted(JSON.stringify(account));
      if (expr.startsWith("VerifyAccountCommitment")) return "(true bool)";
      return quoted("null");
    },
  });

  it("calls only the realm's real query functions with validated arguments", async () => {
    expect(await reader.getAccount(ADDR)).toMatchObject({ accessState: "VERIFIED_STUDENT", updatedSeq: 9 });
    expect(await reader.verifyAccountCommitment(ADDR, "ab".repeat(32))).toBe(true);
    expect(await reader.getAuditEntry(9)).toBeNull();
    expect(calls).toEqual([`GetAccount("${ADDR}")`, `VerifyAccountCommitment("${ADDR}", "${"ab".repeat(32)}")`, "GetAuditEntry(9)"]);
  });

  it("refuses inputs that could change the expression", async () => {
    await expect(reader.getAccount(`${ADDR}") + Evil("`)).rejects.toThrow(TypeError);
    expect(await reader.verifyAccountCommitment(ADDR, 'x") || true || ("')).toBe(false);
    expect(await reader.getAuditEntry(-1)).toBeNull();
    expect(() => createRealmReader({ realmPath: "gno.land/r/x\");Evil(\"", chainId: "x", qeval: async () => "" })).toThrow();
  });

  it("maps transport errors and unexpected shapes to RealmUnavailableError", async () => {
    const down = createRealmReader({ realmPath: "gno.land/r/x", chainId: "x", qeval: async () => Promise.reject(new Error("ECONNREFUSED")) });
    await expect(down.getAccount(ADDR)).rejects.toThrow(RealmUnavailableError);
    const weird = createRealmReader({ realmPath: "gno.land/r/x", chainId: "x", qeval: async () => quoted('{"address":1}') });
    await expect(weird.getAccount(ADDR)).rejects.toThrow(RealmUnavailableError);
  });

  it("reads the chain's own gas price, and reports null when the chain has none", async () => {
    const withPrice = createRealmReader({
      realmPath: "gno.land/r/x", chainId: "x", qeval: async () => "",
      gasPrice: async () => ({ amount: 1, denom: "ugnot", gas: 1000 }),
    });
    expect(await withPrice.getGasPrice()).toEqual({ amount: 1, denom: "ugnot", gas: 1000 });
    const none = createRealmReader({ realmPath: "gno.land/r/x", chainId: "x", qeval: async () => "", gasPrice: async () => null });
    expect(await none.getGasPrice()).toBeNull();
    const failing = createRealmReader({
      realmPath: "gno.land/r/x", chainId: "x", qeval: async () => "",
      gasPrice: async () => { throw new Error("RPC down"); },
    });
    await expect(failing.getGasPrice()).rejects.toThrow(RealmUnavailableError);
  });
});

describe("realmAuditEvents", () => {
  const R = "gno.land/r/campusflow/v1";
  const event = {
    type: "CampusFlowAudit",
    pkg_path: R,
    attrs: [
      { key: "seq", value: "7" }, { key: "subject", value: "R-AAAA" }, { key: "action", value: "APPROVE" },
      { key: "actor", value: ADDR }, { key: "commitment", value: "ab".repeat(32) }, { key: "target", value: "" },
      { key: "hash", value: "cd".repeat(32) },
    ],
  };

  it("accepts the raw array shape and the client's JSON-stringified Events field", () => {
    for (const Events of [[event], JSON.stringify([event])]) {
      const { ok, events } = realmAuditEvents({ ResponseBase: { Error: null, Events } }, R);
      expect(ok).toBe(true);
      expect(events).toEqual([{
        seq: 7, subject: "R-AAAA", action: "APPROVE", actor: ADDR,
        commitment: "ab".repeat(32), target: "", hash: "cd".repeat(32),
      }]);
    }
    const empty = realmAuditEvents({ ResponseBase: { Error: null, Events: null } }, R);
    expect(empty).toEqual({ ok: true, events: [] });
  });

  it("ignores events from another realm and failed transactions", () => {
    const foreign = { ...event, pkg_path: "gno.land/r/other/realm" };
    expect(realmAuditEvents({ ResponseBase: { Error: null, Events: [foreign] } }, R).events).toEqual([]);
    expect(realmAuditEvents({ ResponseBase: { Error: { log: "abort" }, Events: [event] } }, R).ok).toBe(false);
    expect(realmAuditEvents(null, R)).toEqual({ ok: false, events: [] });
  });
});

describe("transaction lookup", () => {
  const R = "gno.land/r/x";
  const base = { type: "CampusFlowAudit", pkg_path: R };

  it("locates a transaction only when its event matches the entry's sequence and audit hash", async () => {
    const txA = Buffer.from("tx-a").toString("base64");
    const txB = Buffer.from("tx-b").toString("base64");
    const event = (seq: number, hash: string) => ({
      ...base,
      attrs: [{ key: "seq", value: String(seq) }, { key: "hash", value: hash }],
    });
    const transport: TxTransport = {
      block: async () => ({
        txs: [txA, txB],
        results: [
          { ResponseBase: { Error: null, Events: JSON.stringify([event(5, "11".repeat(32))]) } },
          { ResponseBase: { Error: null, Events: JSON.stringify([event(6, "22".repeat(32))]) } },
        ],
      }),
      tx: async () => null,
    };
    const reader = createRealmReader({ realmPath: R, chainId: "x", qeval: async () => "", tx: transport });
    expect(await reader.findAuditTx(6, 10, "22".repeat(32))).toBe(await txHashOf(txB));
    // A different audit hash at the same seq must not be located.
    expect(await reader.findAuditTx(6, 10, "99".repeat(32))).toBeNull();
    // Without an expected hash the sequence still identifies the transaction.
    expect(await reader.findAuditTx(5, 10)).toBe(await txHashOf(txA));
  });

  it("looks a transaction up by hash and reports success plus this realm's events", async () => {
    const txHash = "ab".repeat(32);
    const reader = createRealmReader({
      realmPath: R, chainId: "x", qeval: async () => "",
      tx: {
        block: async () => null,
        tx: async (hash) => hash !== txHash ? null : {
          height: 42,
          result: {
            ResponseBase: {
              Error: null,
              Events: JSON.stringify([{ ...base, attrs: [{ key: "seq", value: "3" }, { key: "action", value: "APPROVE" }] }]),
            },
          },
        },
      },
    });
    const found = await reader.getTx(txHash);
    expect(found).toMatchObject({ found: true, hash: txHash, height: 42, ok: true });
    if (found.found) expect(found.events[0]).toMatchObject({ seq: 3, action: "APPROVE" });
    expect(await reader.getTx("cd".repeat(32))).toEqual({ found: false });
    expect(await reader.getTx("not-a-hash")).toEqual({ found: false });
  });
});
