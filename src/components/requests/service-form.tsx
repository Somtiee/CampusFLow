"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { servicePayloadSchemas, type RequestServiceCode } from "@/lib/services/catalogue";

/**
 * Service-specific form. Each service's schema (catalogue.ts) is the source
 * of truth for validation. Keep the fields here in step with it.
 */
export function ServiceForm({
  serviceCode, disabled, onSubmit,
}: {
  serviceCode: RequestServiceCode;
  disabled: boolean;
  onSubmit: (payload: unknown) => void;
}) {
  switch (serviceCode) {
    case "TRANSCRIPT": return <TranscriptForm disabled={disabled} onSubmit={onSubmit} />;
    case "ENROLMENT_LETTER": return <EnrolmentLetterForm disabled={disabled} onSubmit={onSubmit} />;
    case "FEE_CLEARANCE":
    case "LIBRARY_CLEARANCE": return <ClearanceForm disabled={disabled} onSubmit={onSubmit} serviceCode={serviceCode} />;
    case "GENERAL_ENQUIRY":
    case "ID_REPLACEMENT": return <EnquiryForm disabled={disabled} onSubmit={onSubmit} />;
    case "DOCUMENT_COLLECTION": return <CollectionForm disabled={disabled} onSubmit={onSubmit} />;
  }
}

function validate<K extends RequestServiceCode>(code: K, raw: Record<string, unknown>): { ok: true; data: unknown } | { ok: false; fields: Record<string, string> } {
  const schema = servicePayloadSchemas[code];
  const parsed = schema.safeParse(raw as never);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields: Record<string, string> = {};
  for (const i of parsed.error.issues) fields[i.path.join(".") || "_"] = i.message;
  return { ok: false, fields };
}

const inputCls = "block w-full rounded-md border border-line-strong bg-surface text-[0.9375rem] shadow-xs focus:outline-none focus:border-teal-500";

// ── Transcript ──────────────────────────────────────────────────────────────
function TranscriptForm({ disabled, onSubmit }: { disabled: boolean; onSubmit: (p: unknown) => void }) {
  const [state, setState] = useState({
    type: "ELECTRONIC_PDF" as "OFFICIAL_SEALED" | "ELECTRONIC_PDF",
    copies: 1 as number,
    deliveryMode: "PICKUP" as "PICKUP" | "POSTAL" | "INSTITUTION",
    recipient: "",
    recipientAddress: "",
    programmeNote: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const needsRecipient = state.deliveryMode !== "PICKUP";
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const result = validate("TRANSCRIPT", { ...state, copies: Number(state.copies), documentIds: [] });
        if (!result.ok) { setErrors(result.fields); return; }
        setErrors({}); onSubmit(result.data);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="type" label="Type">
          <select id="type" className={inputCls} value={state.type} onChange={(e) => setState({ ...state, type: e.target.value as typeof state.type })} disabled={disabled}>
            <option value="ELECTRONIC_PDF">Electronic PDF</option>
            <option value="OFFICIAL_SEALED">Official sealed copy</option>
          </select>
        </Field>
        <Field id="copies" label="Copies">
          <input id="copies" type="number" min={1} max={5} className={inputCls} value={state.copies}
            onChange={(e) => setState({ ...state, copies: Number(e.target.value) })} disabled={disabled} />
        </Field>
      </div>
      <Field id="deliveryMode" label="Delivery">
        <select id="deliveryMode" className={inputCls} value={state.deliveryMode}
          onChange={(e) => setState({ ...state, deliveryMode: e.target.value as typeof state.deliveryMode })} disabled={disabled}>
          <option value="PICKUP">Collect in person</option>
          <option value="POSTAL">Postal delivery</option>
          <option value="INSTITUTION">Send to another institution</option>
        </select>
      </Field>
      {needsRecipient && (
        <>
          <Field id="recipient" label="Recipient" required error={errors["recipient"]}>
            <input id="recipient" className={inputCls} value={state.recipient}
              onChange={(e) => setState({ ...state, recipient: e.target.value })} disabled={disabled} />
          </Field>
          <Field id="recipientAddress" label="Delivery address" required error={errors["recipientAddress"]}>
            <textarea id="recipientAddress" rows={3} className={inputCls} value={state.recipientAddress}
              onChange={(e) => setState({ ...state, recipientAddress: e.target.value })} disabled={disabled} />
          </Field>
        </>
      )}
      <Field id="programmeNote" label="Additional notes" optional>
        <textarea id="programmeNote" rows={2} className={inputCls} value={state.programmeNote}
          onChange={(e) => setState({ ...state, programmeNote: e.target.value })} disabled={disabled} />
      </Field>
      <SubmitRow disabled={disabled} />
    </form>
  );
}

// ── Enrolment letter ────────────────────────────────────────────────────────
function EnrolmentLetterForm({ disabled, onSubmit }: { disabled: boolean; onSubmit: (p: unknown) => void }) {
  const [state, setState] = useState({ addressee: "", purpose: "", deliveryMode: "EMAIL" as "EMAIL" | "PICKUP", copies: 1 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const r = validate("ENROLMENT_LETTER", state);
      if (!r.ok) { setErrors(r.fields); return; }
      onSubmit(r.data);
    }}>
      <Field id="addressee" label="Who is it for?" required error={errors["addressee"]}>
        <input id="addressee" className={inputCls} value={state.addressee}
          onChange={(e) => setState({ ...state, addressee: e.target.value })} disabled={disabled} />
      </Field>
      <Field id="purpose" label="Purpose" required error={errors["purpose"]}>
        <textarea id="purpose" rows={3} className={inputCls} value={state.purpose}
          onChange={(e) => setState({ ...state, purpose: e.target.value })} disabled={disabled} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="deliveryMode" label="Delivery">
          <select id="deliveryMode" className={inputCls} value={state.deliveryMode}
            onChange={(e) => setState({ ...state, deliveryMode: e.target.value as typeof state.deliveryMode })} disabled={disabled}>
            <option value="EMAIL">Email a signed PDF</option>
            <option value="PICKUP">Collect in person</option>
          </select>
        </Field>
        <Field id="copies" label="Copies">
          <input id="copies" type="number" min={1} max={3} className={inputCls} value={state.copies}
            onChange={(e) => setState({ ...state, copies: Number(e.target.value) })} disabled={disabled} />
        </Field>
      </div>
      <SubmitRow disabled={disabled} />
    </form>
  );
}

// ── Clearance ───────────────────────────────────────────────────────────────
function ClearanceForm({
  disabled, onSubmit, serviceCode,
}: { disabled: boolean; onSubmit: (p: unknown) => void; serviceCode: "FEE_CLEARANCE" | "LIBRARY_CLEARANCE" }) {
  const [state, setState] = useState({
    departmentCode: serviceCode === "FEE_CLEARANCE" ? "BURSARY" as "BURSARY" | "LIBRARY" : "LIBRARY" as "BURSARY" | "LIBRARY",
    academicYear: "",
    acknowledgement: false,
    notes: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const r = validate(serviceCode, { ...state, documentIds: [] });
      if (!r.ok) { setErrors(r.fields); return; }
      onSubmit(r.data);
    }}>
      <Field id="academicYear" label="Academic year (YYYY/YYYY)" required error={errors["academicYear"]}>
        <input id="academicYear" className={inputCls} placeholder="2025/2026" value={state.academicYear}
          onChange={(e) => setState({ ...state, academicYear: e.target.value })} disabled={disabled} />
      </Field>
      <Field id="notes" label="Notes" optional>
        <textarea id="notes" rows={3} className={inputCls} value={state.notes}
          onChange={(e) => setState({ ...state, notes: e.target.value })} disabled={disabled} />
      </Field>
      <label className="flex items-start gap-3 text-sm text-ink">
        <input type="checkbox" className="mt-0.5 size-4 rounded border-line-strong" checked={state.acknowledgement}
          onChange={(e) => setState({ ...state, acknowledgement: e.target.checked })} disabled={disabled} />
        <span>I confirm the information given here is accurate.</span>
      </label>
      {errors["acknowledgement"] && <p className="text-xs text-danger">{errors["acknowledgement"]}</p>}
      <SubmitRow disabled={disabled} />
    </form>
  );
}

// ── Enquiry / ID replacement ────────────────────────────────────────────────
function EnquiryForm({ disabled, onSubmit }: { disabled: boolean; onSubmit: (p: unknown) => void }) {
  const [state, setState] = useState({ subject: "", details: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const r = validate("GENERAL_ENQUIRY", state);
      if (!r.ok) { setErrors(r.fields); return; }
      onSubmit(r.data);
    }}>
      <Field id="subject" label="Subject" required error={errors["subject"]}>
        <input id="subject" className={inputCls} value={state.subject}
          onChange={(e) => setState({ ...state, subject: e.target.value })} disabled={disabled} />
      </Field>
      <Field id="details" label="Details (20–2000 characters)" required error={errors["details"]}>
        <textarea id="details" rows={6} className={inputCls} value={state.details}
          onChange={(e) => setState({ ...state, details: e.target.value })} disabled={disabled} />
      </Field>
      <SubmitRow disabled={disabled} />
    </form>
  );
}

// ── Document collection ─────────────────────────────────────────────────────
function CollectionForm({ disabled, onSubmit }: { disabled: boolean; onSubmit: (p: unknown) => void }) {
  const [state, setState] = useState({
    relatedRequestId: "",
    delivery: "PICKUP_SELF" as "PICKUP_SELF" | "AUTHORISED_PROXY" | "POSTAL",
    proxyName: "",
    deliveryAddress: "",
    acknowledgement: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const r = validate("DOCUMENT_COLLECTION", state);
      if (!r.ok) { setErrors(r.fields); return; }
      onSubmit(r.data);
    }}>
      <Field id="relatedRequestId" label="Related request reference" optional hint="Leave blank if you don't have one.">
        <input id="relatedRequestId" className={inputCls} value={state.relatedRequestId}
          onChange={(e) => setState({ ...state, relatedRequestId: e.target.value.toUpperCase() })} disabled={disabled} />
      </Field>
      <Field id="delivery" label="How do you want to receive it?">
        <select id="delivery" className={inputCls} value={state.delivery}
          onChange={(e) => setState({ ...state, delivery: e.target.value as typeof state.delivery })} disabled={disabled}>
          <option value="PICKUP_SELF">I will collect it myself</option>
          <option value="AUTHORISED_PROXY">An authorised person will collect it</option>
          <option value="POSTAL">Postal delivery</option>
        </select>
      </Field>
      {state.delivery === "AUTHORISED_PROXY" && (
        <Field id="proxyName" label="Authorised person" required error={errors["proxyName"]}>
          <input id="proxyName" className={inputCls} value={state.proxyName}
            onChange={(e) => setState({ ...state, proxyName: e.target.value })} disabled={disabled} />
        </Field>
      )}
      {state.delivery === "POSTAL" && (
        <Field id="deliveryAddress" label="Postal address" required error={errors["deliveryAddress"]}>
          <textarea id="deliveryAddress" rows={3} className={inputCls} value={state.deliveryAddress}
            onChange={(e) => setState({ ...state, deliveryAddress: e.target.value })} disabled={disabled} />
        </Field>
      )}
      <label className="flex items-start gap-3 text-sm text-ink">
        <input type="checkbox" className="mt-0.5 size-4 rounded border-line-strong" checked={state.acknowledgement}
          onChange={(e) => setState({ ...state, acknowledgement: e.target.checked })} disabled={disabled} />
        <span>I will present my ID on collection.</span>
      </label>
      {errors["acknowledgement"] && <p className="text-xs text-danger">{errors["acknowledgement"]}</p>}
      <SubmitRow disabled={disabled} />
    </form>
  );
}

function SubmitRow({ disabled }: { disabled: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
      <p className="text-xs text-ink-tertiary">
        You&apos;ll be asked to sign a transaction in Adena to register this request.
      </p>
      <Button type="submit" disabled={disabled}>
        {disabled ? "Submitting…" : "Submit"}
      </Button>
    </div>
  );
}
