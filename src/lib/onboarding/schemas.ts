import { z } from "zod";

/**
 * Institutional verification details. Private: stored only in Supabase, never
 * on-chain. Shared by the client forms (validation UX) and the server
 * (authoritative validation).
 */
const name = z.string().trim().min(2, "Enter your full name").max(120, "Too long");
const phone = z
  .string()
  .trim()
  .max(20)
  .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number")
  .optional()
  .or(z.literal("").transform(() => undefined));
const email = z.email("Enter a valid email address").trim().toLowerCase().max(254);
const consent = z.literal(true, { error: "Please confirm to continue" });

export const studentVerificationSchema = z.object({
  fullName: name,
  preferredName: z.string().trim().max(60).optional().or(z.literal("").transform(() => undefined)),
  studentNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/-]{3,32}$/, "Use the student number printed on your student ID"),
  institutionalEmail: email,
  programme: z.string().trim().min(2, "Enter your programme").max(120),
  yearOfStudy: z.enum(["1", "2", "3", "4", "5", "6", "postgraduate"], { error: "Select your year of study" }),
  phone,
  consent,
});

export const staffVerificationSchema = z.object({
  fullName: name,
  staffNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/-]{3,32}$/, "Use your staff or employee number"),
  institutionalEmail: email,
  department: z.string().trim().min(2, "Enter your department or office").max(120),
  position: z.string().trim().min(2, "Enter your position").max(120),
  /**
   * Optional realm department code (e.g. REGISTRY). When given, that
   * department's administrator may review the application; otherwise only
   * institution administrators can.
   */
  requestedDepartmentCode: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,31}$/, "Choose a department from the list")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  phone,
  consent,
});

export const verificationSubmissionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("STUDENT"), details: studentVerificationSchema }),
  z.object({ kind: z.literal("STAFF"), details: staffVerificationSchema }),
]);

export type StudentVerification = z.infer<typeof studentVerificationSchema>;
export type StaffVerification = z.infer<typeof staffVerificationSchema>;
export type VerificationSubmission = z.infer<typeof verificationSubmissionSchema>;

export function emailDomainAllowed(email: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const domain = email.split("@").pop()?.toLowerCase() ?? "";
  return allowed.some((d) => domain === d || domain.endsWith(`.${d}`));
}
