import { describe, expect, it } from "vitest";
import { objectPathFor, precheckUploadFile, sanitizeFileName, sha256Hex, sniffMimeType } from "./documents";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("document helpers", () => {
  it("identifies allowed types by magic bytes only", () => {
    expect(sniffMimeType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffMimeType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffMimeType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffMimeType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffMimeType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffMimeType(new TextEncoder().encode("MZ\x90\0"))).toBeNull();
    expect(sniffMimeType(bytes())).toBeNull();
  });

  it("keeps display names harmless and paths unguessable", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName('C:\\x\\a<b>"c".pdf')).toBe("abc.pdf");
    expect(sanitizeFileName("   ")).toBe("document");
    const id = crypto.randomUUID();
    expect(objectPathFor("g1abc", id, "image/png")).toBe(`g1abc/${id}.png`);
  });

  it("hashes content", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("pre-checks type and size for fast client feedback", () => {
    expect(precheckUploadFile({ name: "a.pdf", type: "application/pdf", size: 100 })).toEqual({ ok: true });
    expect(precheckUploadFile({ name: "a.png", type: "image/png", size: 100 })).toEqual({ ok: true });
    expect(precheckUploadFile({ name: "a.png", type: "image/png", size: 0 })).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
    expect(precheckUploadFile({ name: "a.png", type: "image/png", size: 20 * 1024 * 1024 })).toMatchObject({ ok: false, code: "FILE_TOO_LARGE" });
    expect(precheckUploadFile({ name: "a.exe", type: "application/octet-stream", size: 10 })).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
  });
});
