import { describe, expect, it } from "vitest";
import { createRealmReader, parseQevalBool, parseQevalString, RealmUnavailableError } from "./realm-reader";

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
});
