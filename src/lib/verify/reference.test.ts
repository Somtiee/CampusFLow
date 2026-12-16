import { describe, expect, it } from "vitest";
import { normaliseReference } from "./reference";

describe("normaliseReference", () => {
  it("accepts printed references and normalises case and whitespace", () => {
    expect(normaliseReference(" cf-7k2m-9qxa ")).toBe("CF-7K2M-9QXA");
  });
  it.each(["", "abc", "-CF123", "CF 123 456", "../etc/passwd", "<script>", "A".repeat(65)])("rejects %j", (v) => {
    expect(normaliseReference(v)).toBeNull();
  });
});
