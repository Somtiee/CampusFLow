import { z } from "zod";

/**
 * Service catalogue (Prompt 06): per-service UI metadata and form schema.
 *
 * The REALM has no concept of a "service form"; it only sees a service code
 * and an opaque commitment (SubmitRequest(id, code, commitment)). The
 * form fields here are what we COMMIT TO, so they must be deterministic and
 * reproducible. Keep the shape stable: changing it changes commitments.
 *
 * Processing times, delivery fees and "SLA" words that imply an official
 * promise are deliberately absent. We say "estimated working days" where the
 * seeded data has one, and nothing otherwise.
 */

export const REQUEST_SERVICE_CODES = [
  "TRANSCRIPT",
  "ENROLMENT_LETTER",
  "FEE_CLEARANCE",
  "LIBRARY_CLEARANCE",
  "ID_REPLACEMENT",
  "GENERAL_ENQUIRY",
  "DOCUMENT_COLLECTION",
] as const;
export type RequestServiceCode = (typeof REQUEST_SERVICE_CODES)[number];

/** Cross-service shared fields; no blanks, no scripts. */
const trimmed = (max: number) =>
  z.string().trim().min(1, "Required").max(max);

const transcriptPayload = z.object({
  type: z.enum(["OFFICIAL_SEALED", "ELECTRONIC_PDF"]),
  copies: z.number().int().min(1).max(5),
  deliveryMode: z.enum(["PICKUP", "POSTAL", "INSTITUTION"]),
  recipient: trimmed(200).optional(), // required when deliveryMode !== PICKUP; checked below
  recipientAddress: trimmed(400).optional(),
  programmeNote: z.string().trim().max(300).optional(),
  documentIds: z.array(z.string().uuid()).max(5).default([]),
}).refine((v) => v.deliveryMode === "PICKUP" || (v.recipient && v.recipientAddress), {
  message: "A recipient and delivery address are required when transcripts are not collected in person.",
  path: ["recipient"],
});

const enrolmentPayload = z.object({
  addressee: trimmed(200),
  purpose: trimmed(300),
  deliveryMode: z.enum(["EMAIL", "PICKUP"]),
  copies: z.number().int().min(1).max(3).default(1),
  documentIds: z.array(z.string().uuid()).max(5).default([]),
});

const clearancePayload = z.object({
  departmentCode: z.enum(["BURSARY", "LIBRARY"]),
  academicYear: z.string().trim().regex(/^\d{4}\/\d{4}$/, "Format: YYYY/YYYY"),
  acknowledgement: z.literal(true, { message: "Please confirm the statement." }),
  notes: z.string().trim().max(500).optional(),
  documentIds: z.array(z.string().uuid()).max(3).default([]),
});

const enquiryPayload = z.object({
  subject: trimmed(140),
  details: trimmed(2000).refine((v) => v.length >= 20, "At least 20 characters."),
  documentIds: z.array(z.string().uuid()).max(5).default([]),
});

const collectionPayload = z.object({
  relatedRequestId: z.string().trim().regex(/^[A-Z0-9](?:[A-Z0-9]|-(?=[A-Z0-9])){7,63}$/).optional(),
  delivery: z.enum(["PICKUP_SELF", "AUTHORISED_PROXY", "POSTAL"]),
  proxyName: z.string().trim().max(200).optional(),
  deliveryAddress: z.string().trim().max(400).optional(),
  acknowledgement: z.literal(true, { message: "Please acknowledge the statement." }),
  documentIds: z.array(z.string().uuid()).max(5).default([]),
}).refine((v) => v.delivery !== "AUTHORISED_PROXY" || Boolean(v.proxyName), {
  message: "Name the authorised person.", path: ["proxyName"],
}).refine((v) => v.delivery !== "POSTAL" || Boolean(v.deliveryAddress), {
  message: "Please give a postal address.", path: ["deliveryAddress"],
});

export const servicePayloadSchemas = {
  TRANSCRIPT: transcriptPayload,
  ENROLMENT_LETTER: enrolmentPayload,
  FEE_CLEARANCE: clearancePayload,
  LIBRARY_CLEARANCE: clearancePayload,
  // ID_REPLACEMENT and others: shape is close enough to enquiry for the shared form.
  ID_REPLACEMENT: enquiryPayload,
  GENERAL_ENQUIRY: enquiryPayload,
  DOCUMENT_COLLECTION: collectionPayload,
} satisfies Record<RequestServiceCode, z.ZodType>;

export const SERVICE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,31}$/;
export const SERVICE_CODE_MESSAGE = "Use 2–32 characters: A–Z, 0–9 and underscores, starting with a letter.";

/**
 * Payload schema for any service code. Services added through the
 * administration console (CreateService) use the generic enquiry payload:
 * the realm only sees the code and the commitment.
 */
export function serviceSchemaFor(code: string): z.ZodType {
  return (servicePayloadSchemas as Record<string, z.ZodType>)[code] ?? enquiryPayload;
}

export type ServicePayload<K extends RequestServiceCode> = z.infer<typeof servicePayloadSchemas[K]>;

export interface ServiceUIMeta {
  code: RequestServiceCode;
  title: string;
  shortTitle: string;
  eligibility: string;
  how: readonly string[];
  needsTransaction: boolean; // every service does; kept for explicit UI copy
  acceptsDocuments: boolean;
  iconHint: "transcript" | "letter" | "shield" | "card" | "mail" | "package";
}

export const SERVICE_UI: Record<RequestServiceCode, ServiceUIMeta> = {
  TRANSCRIPT: {
    code: "TRANSCRIPT", title: "Official transcript",
    shortTitle: "Transcript",
    eligibility: "Verified students in good standing.",
    how: [
      "Fill in the form and attach any supporting letters.",
      "Submit it and sign the on-chain registration in Adena.",
      "Collect or receive the transcript once the Registry approves it.",
    ],
    needsTransaction: true, acceptsDocuments: true, iconHint: "transcript",
  },
  ENROLMENT_LETTER: {
    code: "ENROLMENT_LETTER", title: "Proof of enrolment letter",
    shortTitle: "Enrolment letter",
    eligibility: "Verified students currently enrolled.",
    how: [
      "Name who the letter is for and why.",
      "Submit it and sign the on-chain registration.",
      "Pick it up or have it emailed once it is signed.",
    ],
    needsTransaction: true, acceptsDocuments: false, iconHint: "letter",
  },
  FEE_CLEARANCE: {
    code: "FEE_CLEARANCE", title: "Fee clearance",
    shortTitle: "Fee clearance",
    eligibility: "Verified students with no outstanding fees.",
    how: [
      "Attach payment evidence for the year.",
      "Acknowledge the statement and submit.",
      "Sign the on-chain registration and wait for Bursary.",
    ],
    needsTransaction: true, acceptsDocuments: true, iconHint: "shield",
  },
  LIBRARY_CLEARANCE: {
    code: "LIBRARY_CLEARANCE", title: "Library clearance",
    shortTitle: "Library clearance",
    eligibility: "Verified students returning no library items.",
    how: [
      "Confirm you hold no items or fines.",
      "Submit and sign the on-chain registration.",
      "The Library confirms or asks for more information.",
    ],
    needsTransaction: true, acceptsDocuments: true, iconHint: "shield",
  },
  ID_REPLACEMENT: {
    code: "ID_REPLACEMENT", title: "Student ID replacement",
    shortTitle: "ID replacement",
    eligibility: "Verified students.",
    how: ["Explain what happened.", "Submit and sign the on-chain registration."],
    needsTransaction: true, acceptsDocuments: false, iconHint: "card",
  },
  GENERAL_ENQUIRY: {
    code: "GENERAL_ENQUIRY", title: "General enquiry",
    shortTitle: "Enquiry",
    eligibility: "Verified students.",
    how: ["Write your enquiry.", "Submit and sign the on-chain registration."],
    needsTransaction: true, acceptsDocuments: false, iconHint: "mail",
  },
  DOCUMENT_COLLECTION: {
    code: "DOCUMENT_COLLECTION", title: "Document collection",
    shortTitle: "Collection",
    eligibility: "Verified students collecting a document that is ready.",
    how: [
      "Say how you want to receive the document.",
      "Submit and sign the on-chain registration.",
      "A staff member confirms the handover.",
    ],
    needsTransaction: true, acceptsDocuments: false, iconHint: "package",
  },
};

export function uiMetaFor(code: string): ServiceUIMeta | null {
  return (REQUEST_SERVICE_CODES as readonly string[]).includes(code)
    ? SERVICE_UI[code as RequestServiceCode]
    : null;
}

/** Metadata for any catalogue service, including ones added in the admin console. */
export function serviceUiFor(code: string, db?: { name?: string; description?: string | null; eligibility?: string | null; instructions?: string | null }): ServiceUIMeta {
  const known = uiMetaFor(code);
  if (known) return known;
  return {
    code: code as RequestServiceCode,
    title: db?.name ?? code.replaceAll("_", " ").toLowerCase(),
    shortTitle: db?.name ?? code.replaceAll("_", " ").toLowerCase(),
    eligibility: db?.eligibility ?? "Verified students in good standing.",
    how: [db?.instructions ?? db?.description ?? "Complete the form and sign the on-chain registration.", "Wait for the department to review it."],
    needsTransaction: true,
    acceptsDocuments: false,
    iconHint: "mail",
  };
}
