import { z } from "zod";
import { SERVICE_CODE_PATTERN } from "./catalogue";

/**
 * Admin-configured document requirements for a service, as returned by
 * cf_list_services(). The admin-configured catalogue is the authority on what
 * a service needs; nothing here invents a universal university rule.
 */
export const configuredRequirementSchema = z.object({
  code: z.string().regex(SERVICE_CODE_PATTERN),
  label: z.string(),
  kind: z.string(),
  required: z.boolean(),
  document_purpose: z.string().nullable().optional(),
});
export type ConfiguredRequirement = z.infer<typeof configuredRequirementSchema>;

export interface DocumentRequirement {
  code: string;
  label: string;
  description?: string | null;
  required: boolean;
  /** Document purpose used for the private bucket. */
  documentPurpose: "TRANSCRIPT_SUPPORT" | "CLEARANCE";
}

export const UPLOADABLE_PURPOSES = ["TRANSCRIPT_SUPPORT", "CLEARANCE"] as const;

/**
 * Document requirements a student can upload evidence for. Requirements whose
 * purpose is administrative-only (ADMIN_ATTACHMENT) are not student evidence
 * and are left out rather than silently shown as uploadable.
 */
export function documentRequirementsFor(service: { requirements?: readonly ConfiguredRequirement[] } | null | undefined): DocumentRequirement[] {
  const out: DocumentRequirement[] = [];
  for (const r of service?.requirements ?? []) {
    if (r.kind !== "DOCUMENT") continue;
    if (r.document_purpose !== "TRANSCRIPT_SUPPORT" && r.document_purpose !== "CLEARANCE") continue;
    out.push({
      code: r.code,
      label: r.label,
      required: r.required,
      documentPurpose: r.document_purpose,
    });
  }
  return out;
}

/** Safe extraction for an untyped catalogue row (cf_list_services returns records). */
export function documentRequirementsFromUnknown(service: unknown): DocumentRequirement[] {
  if (!service || typeof service !== "object") return [];
  const raw = (service as { requirements?: unknown }).requirements;
  if (!Array.isArray(raw)) return [];
  const parsed = z.array(configuredRequirementSchema).safeParse(raw);
  return parsed.success ? documentRequirementsFor({ requirements: parsed.data }) : [];
}

export function documentIdsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || !("documentIds" in payload)) return [];
  const ids = (payload as { documentIds?: unknown }).documentIds;
  return Array.isArray(ids) ? ids.map(String) : [];
}

export function hasRequiredEvidence(requirements: readonly DocumentRequirement[], attached: readonly string[]): {
  ok: true;
} | { ok: false; missing: DocumentRequirement[] } {
  const missing = requirements.filter((r) => r.required && !attached.includes(r.code));
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}
