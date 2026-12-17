import { describe, expect, it } from "vitest";
import { documentRequirementsFor, documentRequirementsFromUnknown, hasRequiredEvidence } from "./requirements";

const catalogue = {
  requirements: [
    { code: "PAYMENT_EVIDENCE", label: "Evidence of final payment", kind: "DOCUMENT", required: true, document_purpose: "CLEARANCE" },
    { code: "SUPPORTING_LETTER", label: "Supporting letter", kind: "DOCUMENT", required: false, document_purpose: "TRANSCRIPT_SUPPORT" },
    { code: "ADMIN_FILE", label: "Admin file", kind: "DOCUMENT", required: true, document_purpose: "ADMIN_ATTACHMENT" },
    { code: "ACK", label: "Acknowledgement", kind: "ACKNOWLEDGEMENT", required: true, document_purpose: null },
  ],
};

describe("document requirement helpers", () => {
  it("maps only student-uploadable DOCUMENT requirements from the catalogue", () => {
    const reqs = documentRequirementsFor(catalogue);
    expect(reqs).toEqual([
      { code: "PAYMENT_EVIDENCE", label: "Evidence of final payment", required: true, documentPurpose: "CLEARANCE" },
      { code: "SUPPORTING_LETTER", label: "Supporting letter", required: false, documentPurpose: "TRANSCRIPT_SUPPORT" },
    ]);
  });

  it("parses untyped catalogue rows safely", () => {
    expect(documentRequirementsFromUnknown(catalogue).map((r) => r.code)).toEqual(["PAYMENT_EVIDENCE", "SUPPORTING_LETTER"]);
    expect(documentRequirementsFromUnknown(null)).toEqual([]);
    expect(documentRequirementsFromUnknown({ requirements: [{ bad: true }] })).toEqual([]);
  });

  it("reports missing required evidence", () => {
    const reqs = documentRequirementsFor(catalogue);
    expect(hasRequiredEvidence(reqs, ["PAYMENT_EVIDENCE"])).toEqual({ ok: true });
    const missing = hasRequiredEvidence(reqs, ["SUPPORTING_LETTER"]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.missing.map((r) => r.code)).toEqual(["PAYMENT_EVIDENCE"]);
  });
});
