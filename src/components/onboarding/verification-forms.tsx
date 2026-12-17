"use client";

import { ArrowLeft, Send } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { z } from "zod";
import { Checkbox, Field, Input, Select, describedBy } from "@/components/forms/field";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { staffVerificationSchema, studentVerificationSchema } from "@/lib/onboarding/schemas";

type SubmitResult = { fields?: Record<string, string>; error?: string } | void;
type OnSubmit = (details: Record<string, unknown>) => Promise<SubmitResult>;

interface TextFieldSpec {
  name: string;
  label: string;
  type?: "text" | "email" | "tel";
  autoComplete?: string;
  hint?: string;
  optional?: boolean;
  inputMode?: "text" | "email" | "tel";
  className?: string;
}

/**
 * Shared form engine: client-side validation with the same zod schema the
 * server uses (the server re-validates; this is only for fast feedback),
 * focus on the first invalid field, and server field errors mapped back.
 */
function useVerificationForm(schema: z.ZodType<Record<string, unknown>>, onSubmit: OnSubmit) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function focusFirst(formEl: HTMLFormElement, fields: Record<string, string>) {
    const first = Object.keys(fields)[0];
    if (first) formEl.querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const data = Object.fromEntries(new FormData(formEl).entries());
    const candidate = { ...data, consent: data.consent === "on" ? true : undefined };
    const parsed = schema.safeParse(candidate);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key && !fields[key]) fields[key] = issue.message;
      }
      setErrors(fields);
      setFormError("Check the highlighted fields.");
      focusFirst(formEl, fields);
      return;
    }
    setErrors({});
    setFormError(null);
    setSubmitting(true);
    const result = await onSubmit(parsed.data);
    setSubmitting(false);
    if (result?.fields) {
      setErrors(result.fields);
      setFormError(result.error ?? "Check the highlighted fields.");
      focusFirst(formEl, result.fields);
    } else if (result?.error) {
      setFormError(result.error);
    }
  }

  function clearError(name: string) {
    setErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  return { errors, formError, submitting, handleSubmit, clearError };
}

function TextField({ spec, error, onInput }: { spec: TextFieldSpec; error?: string; onInput: () => void }) {
  const id = useId();
  return (
    <Field id={id} label={spec.label} hint={spec.hint} error={error} optional={spec.optional} required={!spec.optional} className={spec.className}>
      <Input
        id={id}
        name={spec.name}
        type={spec.type ?? "text"}
        autoComplete={spec.autoComplete}
        inputMode={spec.inputMode}
        invalid={Boolean(error)}
        aria-describedby={describedBy(id, { error, hint: spec.hint })}
        aria-required={!spec.optional || undefined}
        onInput={onInput}
      />
    </Field>
  );
}

function FormFrame({
  form,
  children,
  onBack,
  privacyNote,
}: {
  form: ReturnType<typeof useVerificationForm>;
  children: ReactNode;
  onBack: () => void;
  privacyNote: string;
}) {
  const consentId = useId();
  return (
    <form onSubmit={form.handleSubmit} noValidate className="space-y-5">
      {form.formError && (
        <Alert tone="danger" title={form.formError} live />
      )}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
      <div className="rounded-lg border border-line bg-surface-muted p-4">
        <Checkbox
          id={consentId}
          name="consent"
          label="I confirm these details are accurate"
          description={privacyNote}
          invalid={Boolean(form.errors.consent)}
          aria-describedby={form.errors.consent ? `${consentId}-error` : undefined}
          onInput={() => form.clearError("consent")}
        />
        {form.errors.consent && (
          <p id={`${consentId}-error`} className="mt-2 text-sm text-danger">
            {form.errors.consent}
          </p>
        )}
      </div>
      <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-between">
        <Button variant="ghost" size="lg" onClick={onBack} leadingIcon={<ArrowLeft className="size-4" />} disabled={form.submitting}>
          Back
        </Button>
        <Button type="submit" size="lg" loading={form.submitting} leadingIcon={<Send className="size-4" />}>
          Submit for verification
        </Button>
      </div>
    </form>
  );
}

const studentFields: TextFieldSpec[] = [
  { name: "fullName", label: "Full name", autoComplete: "name", hint: "As it appears in university records", className: "sm:col-span-2" },
  { name: "preferredName", label: "Preferred first name", autoComplete: "given-name", optional: true },
  { name: "studentNumber", label: "Student number", autoComplete: "off" },
  { name: "institutionalEmail", label: "Institutional email", type: "email", inputMode: "email", autoComplete: "email", className: "sm:col-span-2" },
  { name: "programme", label: "Programme", autoComplete: "off", hint: "e.g. BSc Computer Science" },
];

export function StudentVerificationForm({ onSubmit, onBack }: { onSubmit: OnSubmit; onBack: () => void }) {
  const form = useVerificationForm(studentVerificationSchema as unknown as z.ZodType<Record<string, unknown>>, onSubmit);
  const yearId = useId();
  return (
    <FormFrame form={form} onBack={onBack} privacyNote="Stored privately by your institution for verification. Never written on-chain.">
      {studentFields.map((spec) => (
        <TextField key={spec.name} spec={spec} error={form.errors[spec.name]} onInput={() => form.clearError(spec.name)} />
      ))}
      <Field id={yearId} label="Year of study" error={form.errors.yearOfStudy} required>
        <Select
          id={yearId}
          name="yearOfStudy"
          defaultValue=""
          invalid={Boolean(form.errors.yearOfStudy)}
          aria-describedby={describedBy(yearId, { error: form.errors.yearOfStudy })}
          onChange={() => form.clearError("yearOfStudy")}
        >
          <option value="" disabled>
            Select…
          </option>
          {["1", "2", "3", "4", "5", "6"].map((y) => (
            <option key={y} value={y}>
              Year {y}
            </option>
          ))}
          <option value="postgraduate">Postgraduate</option>
        </Select>
      </Field>
      <TextField
        spec={{ name: "phone", label: "Phone", type: "tel", inputMode: "tel", autoComplete: "tel", optional: true, className: "sm:col-span-2" }}
        error={form.errors.phone}
        onInput={() => form.clearError("phone")}
      />
    </FormFrame>
  );
}

const staffFields: TextFieldSpec[] = [
  { name: "fullName", label: "Full name", autoComplete: "name", className: "sm:col-span-2" },
  { name: "staffNumber", label: "Staff number", autoComplete: "off" },
  { name: "institutionalEmail", label: "Institutional email", type: "email", inputMode: "email", autoComplete: "email" },
  { name: "department", label: "Department or office", autoComplete: "organization-title", hint: "e.g. Registry" },
  { name: "position", label: "Position", autoComplete: "organization-title", hint: "e.g. Records officer" },
  { name: "phone", label: "Phone", type: "tel", inputMode: "tel", autoComplete: "tel", optional: true, className: "sm:col-span-2" },
];

export function StaffVerificationForm({
  onSubmit, onBack, departments,
}: {
  onSubmit: OnSubmit;
  onBack: () => void;
  /** Realm-backed departments the applicant may ask to join (optional). */
  departments?: { code: string; name: string; active: boolean }[];
}) {
  const form = useVerificationForm(staffVerificationSchema as unknown as z.ZodType<Record<string, unknown>>, onSubmit);
  const deptId = useId();
  const options = (departments ?? []).filter((d) => d.active);
  return (
    <FormFrame
      form={form}
      onBack={onBack}
      privacyNote="Stored privately for an administrator to review. Your role is granted by them, never by this form."
    >
      {staffFields.map((spec) => (
        <TextField key={spec.name} spec={spec} error={form.errors[spec.name]} onInput={() => form.clearError(spec.name)} />
      ))}
      {options.length > 0 && (
        <Field
          id={deptId}
          label="Requested department"
          hint="Optional. A department administrator of this department may review your application."
          error={form.errors.requestedDepartmentCode}
          optional
        >
          <Select
            id={deptId}
            name="requestedDepartmentCode"
            defaultValue=""
            invalid={Boolean(form.errors.requestedDepartmentCode)}
            aria-describedby={describedBy(deptId, { error: form.errors.requestedDepartmentCode })}
            onChange={() => form.clearError("requestedDepartmentCode")}
          >
            <option value="">No specific department</option>
            {options.map((d) => (
              <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
            ))}
          </Select>
        </Field>
      )}
    </FormFrame>
  );
}
