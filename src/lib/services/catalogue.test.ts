import { describe, expect, it } from "vitest";
import { REQUEST_SERVICE_CODES, servicePayloadSchemas, uiMetaFor } from "./catalogue";

describe("service catalogue", () => {
  it("covers every listed service with UI metadata and a schema", () => {
    for (const code of REQUEST_SERVICE_CODES) {
      expect(uiMetaFor(code), `UI meta for ${code}`).toBeDefined();
      expect(servicePayloadSchemas[code], `schema for ${code}`).toBeDefined();
    }
  });

  it("accepts a valid transcript payload and rejects an invalid one", () => {
    const ok = servicePayloadSchemas.TRANSCRIPT.safeParse({
      type: "ELECTRONIC_PDF",
      copies: 1,
      deliveryMode: "PICKUP",
      documentIds: [],
    });
    expect(ok.success).toBe(true);
    const bad = servicePayloadSchemas.TRANSCRIPT.safeParse({
      type: "ELECTRONIC_PDF",
      copies: 0,
      deliveryMode: "PICKUP",
    });
    expect(bad.success).toBe(false);
  });

  it("requires a recipient address for postal transcripts", () => {
    const r = servicePayloadSchemas.TRANSCRIPT.safeParse({
      type: "OFFICIAL_SEALED",
      copies: 1,
      deliveryMode: "POSTAL",
    });
    expect(r.success).toBe(false);
  });

  it("rejects an enquiry that is too short", () => {
    const r = servicePayloadSchemas.GENERAL_ENQUIRY.safeParse({
      subject: "Fees",
      details: "too short",
    });
    expect(r.success).toBe(false);
  });

  it("requires the postal address when document collection chooses postal", () => {
    const r = servicePayloadSchemas.DOCUMENT_COLLECTION.safeParse({
      delivery: "POSTAL",
      acknowledgement: true,
    });
    expect(r.success).toBe(false);
  });

  it("requires acknowledgement for clearance", () => {
    const r = servicePayloadSchemas.FEE_CLEARANCE.safeParse({
      departmentCode: "BURSARY",
      academicYear: "2024/2025",
      acknowledgement: false,
    });
    expect(r.success).toBe(false);
  });
});
