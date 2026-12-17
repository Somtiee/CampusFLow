"use client";

import { LayoutGrid, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Field, Input, Select, Textarea } from "@/components/forms/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import type { AdminService, ServiceCategory, ServiceRequirement } from "@/lib/identity/store";
import { AdminTxStatus } from "./admin-tx-status";
import { useAdminAction } from "./use-admin-action";

const URL = "/api/admin/services";

interface DepartmentOption { code: string; name: string; active: boolean }

interface RequirementDraft {
  code: string; label: string; description: string;
  kind: "DOCUMENT" | "FIELD" | "ACKNOWLEDGEMENT"; required: boolean;
  purpose: "TRANSCRIPT_SUPPORT" | "CLEARANCE" | "";
}

const EMPTY_REQUIREMENT: RequirementDraft = { code: "", label: "", description: "", kind: "FIELD", required: true, purpose: "" };

function fromRequirement(r: ServiceRequirement): RequirementDraft {
  return {
    code: r.code, label: r.label, description: r.description ?? "", kind: r.kind, required: r.required,
    purpose: (r.document_purpose as RequirementDraft["purpose"]) ?? "",
  };
}

function toPayload(rows: RequirementDraft[]) {
  return rows.filter((r) => r.code.trim() && r.label.trim()).map((r) => ({
    code: r.code.trim().toUpperCase(), label: r.label.trim(), description: r.description.trim() || undefined,
    kind: r.kind, required: r.required,
    purpose: r.kind === "DOCUMENT" ? (r.purpose || null) : null,
  }));
}

export function ServicesManager({
  services, categories, departments,
}: {
  services: AdminService[];
  categories: ServiceCategory[];
  departments: DepartmentOption[];
}) {
  const action = useAdminAction(URL);
  const [editing, setEditing] = useState<AdminService | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmActive, setConfirmActive] = useState<AdminService | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggleActive(s: AdminService) {
    setError(null);
    const ok = await action.prepare(
      { step: "active_prepare", code: s.code, active: !s.active },
      `${s.active ? "Deactivate" : "Activate"} ${s.name}`,
    );
    if (!ok) setError("Couldn't prepare the change. Check the service state and try again.");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-secondary">
          Service codes are the realm identifiers (<code className="font-mono">CreateService</code>, <code className="font-mono">SetServiceActive</code>).
          Descriptions, eligibility, instructions and requirements are private catalogue metadata.
        </p>
        <Button size="sm" leadingIcon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New service</Button>
      </div>

      {error && <Alert tone="danger" title="Couldn't save the service">{error}</Alert>}
      <AdminTxStatus
        stage={action.stage}
        onSign={() => void action.sign()}
        onCancel={() => void action.cancel()}
        onRecheck={() => void action.recheck()}
        onDismiss={() => { action.reset(); setError(null); }}
      />

      <Card>
        <CardHeader title="Service catalogue" description={`${services.length} service${services.length === 1 ? "" : "s"} (active and inactive). Deactivated services stop accepting requests; existing requests keep their history.`} />
        {services.length === 0 ? (
          <EmptyState icon={LayoutGrid} title="No services yet" description="Create the first service on the realm." />
        ) : (
          <ul className="divide-y divide-line">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-ink">{s.name}</p>
                    <span className="font-mono text-xs text-ink-tertiary">{s.code}</span>
                    <Badge tone={s.active ? "success" : "neutral"} dot>{s.active ? "Active" : "Inactive"}</Badge>
                    <Badge tone="brand">{s.department_code}</Badge>
                    <Badge tone="neutral">{s.category_name}</Badge>
                  </div>
                  {s.description && <p className="mt-1 text-sm text-ink-secondary">{s.description}</p>}
                  <p className="mt-1 text-xs text-ink-tertiary">
                    {s.processing_days != null ? `${s.processing_days} estimated working day(s)` : "No estimated turnaround"}
                    {" · "}{s.requirements.length} requirement{s.requirements.length === 1 ? "" : "s"}
                    {s.eligibility ? ` · Eligibility: ${s.eligibility}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>Edit</Button>
                  <Button size="sm" variant="secondary" onClick={() => (s.active ? setConfirmActive(s) : void toggleActive(s))}>
                    {s.active ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && (
        <ServiceDialog
          mode="create"
          service={null}
          categories={categories}
          departments={departments}
          action={action}
          onClose={() => setCreating(false)}
          onError={setError}
        />
      )}
      {editing && (
        <ServiceDialog
          mode="edit"
          service={editing}
          categories={categories}
          departments={departments}
          action={action}
          onClose={() => setEditing(null)}
          onError={setError}
        />
      )}
      <Dialog
        open={confirmActive !== null}
        onClose={() => setConfirmActive(null)}
        title={`Deactivate ${confirmActive?.name ?? "service"}?`}
        description="Students can no longer submit requests for this service. Requests already submitted keep their records and can still be processed."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmActive(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => { const s = confirmActive; setConfirmActive(null); if (s) void toggleActive(s); }}>Deactivate</Button>
          </>
        }
      />
    </div>
  );
}

function ServiceDialog({
  mode, service, categories, departments, action, onClose, onError,
}: {
  mode: "create" | "edit";
  service: AdminService | null;
  categories: ServiceCategory[];
  departments: DepartmentOption[];
  action: ReturnType<typeof useAdminAction>;
  onClose: () => void;
  onError: (message: string | null) => void;
}) {
  const [code, setCode] = useState(service?.code ?? "");
  const [name, setName] = useState(service?.name ?? "");
  const [description, setDescription] = useState(service?.description ?? "");
  const [categoryCode, setCategoryCode] = useState(service?.category_code ?? categories[0]?.code ?? "");
  const [departmentCode, setDepartmentCode] = useState(service?.department_code ?? departments.find((d) => d.active)?.code ?? "");
  const [processingDays, setProcessingDays] = useState(service?.processing_days != null ? String(service.processing_days) : "");
  const [eligibility, setEligibility] = useState(service?.eligibility ?? "");
  const [instructions, setInstructions] = useState(service?.instructions ?? "");
  const [requirements, setRequirements] = useState<RequirementDraft[]>(service ? service.requirements.map(fromRequirement) : []);
  const [busy, setBusy] = useState(false);

  const days = processingDays.trim() === "" ? null : Number(processingDays);

  async function submit() {
    setBusy(true);
    onError(null);
    if (mode === "create") {
      const prepared = await action.prepare({
        step: "create_prepare", code: code.trim().toUpperCase(), categoryCode, departmentCode,
        name: name.trim(), description: description.trim() || undefined,
        processingDays: days, eligibility: eligibility.trim() || undefined, instructions: instructions.trim() || undefined,
        requirements: toPayload(requirements),
      }, `Create service ${code.trim().toUpperCase()}`);
      setBusy(false);
      if (prepared) onClose();
      else onError("Couldn't prepare the service creation. Check the code, department and requirements.");
      return;
    }
    if (!service) return;
    // Edit: metadata (off-chain) then requirements (off-chain). Activation changes are a realm transaction.
    const ok = await action.run({
      step: "update", code: service.code, name: name.trim(), description: description.trim() || undefined,
      categoryCode, processingDays: days, eligibility: eligibility.trim() || undefined, instructions: instructions.trim() || undefined,
    }, "Service details saved.");
    if (ok) {
      const requirementsChanged = JSON.stringify(toPayload(requirements)) !== JSON.stringify(toPayload(service.requirements.map(fromRequirement)));
      if (requirementsChanged) {
        await action.run({ step: "requirements", code: service.code, requirements: toPayload(requirements) }, "Service requirements saved.");
      }
      onClose();
    } else {
      onError("Couldn't save the service details.");
    }
    setBusy(false);
  }

  function updateRow(index: number, patch: Partial<RequirementDraft>) {
    setRequirements((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={mode === "create" ? "New service" : `Edit ${service?.name}`}
      description={mode === "create"
        ? "Your wallet signs CreateService on the realm. The CampusFlow catalogue entry is created only after the realm confirms."
        : "Details and requirements are private CampusFlow metadata. Availability is changed with SetServiceActive."}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!code.trim() || name.trim().length < 2 || !categoryCode || !departmentCode}>
            {mode === "create" ? "Continue to Adena" : "Save changes"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="svc-code" label="Code (realm identifier)" hint="e.g. ENROLMENT_VERIFICATION" required>
            <Input id="svc-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={32} disabled={mode === "edit"} />
          </Field>
          <Field id="svc-name" label="Display name" required>
            <Input id="svc-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field id="svc-dept" label="Owning department" required>
            <Select id="svc-dept" value={departmentCode} onChange={(e) => setDepartmentCode(e.target.value)} disabled={mode === "edit"}>
              {departments.map((d) => <option key={d.code} value={d.code} disabled={mode === "create" && !d.active}>{d.name} ({d.code})</option>)}
            </Select>
          </Field>
          <Field id="svc-cat" label="Category" required>
            <Select id="svc-cat" value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)}>
              {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </Select>
          </Field>
          <Field id="svc-days" label="Estimated working days" optional hint="Leave blank if unknown.">
            <Input id="svc-days" type="number" min={0} max={365} value={processingDays} onChange={(e) => setProcessingDays(e.target.value)} />
          </Field>
          <Field id="svc-eligibility" label="Eligibility" optional hint="Shown on the student catalogue.">
            <Input id="svc-eligibility" value={eligibility} onChange={(e) => setEligibility(e.target.value)} maxLength={500} />
          </Field>
        </div>
        <Field id="svc-desc" label="Description" optional>
          <Textarea id="svc-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
        </Field>
        <Field id="svc-instructions" label="Service instructions" optional hint="How to prepare a request for this service.">
          <Textarea id="svc-instructions" value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} rows={3} />
        </Field>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-ink">Requirements</p>
            <Button size="sm" variant="ghost" leadingIcon={<Plus className="size-3.5" />} onClick={() => setRequirements((r) => [...r, { ...EMPTY_REQUIREMENT }])}>
              Add requirement
            </Button>
          </div>
          {requirements.length === 0 ? (
            <p className="text-xs text-ink-tertiary">No requirements configured. Requests still collect the service form.</p>
          ) : (
            <ul className="space-y-2">
              {requirements.map((r, i) => (
                <li key={i} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-[8rem_1fr_9rem_auto_auto]">
                  <Input aria-label={`Requirement ${i + 1} code`} placeholder="CODE" value={r.code} onChange={(e) => updateRow(i, { code: e.target.value.toUpperCase() })} maxLength={32} />
                  <Input aria-label={`Requirement ${i + 1} label`} placeholder="Label shown to students" value={r.label} onChange={(e) => updateRow(i, { label: e.target.value })} maxLength={120} />
                  <Select aria-label={`Requirement ${i + 1} kind`} value={r.kind} onChange={(e) => updateRow(i, { kind: e.target.value as RequirementDraft["kind"], purpose: "" })}>
                    <option value="FIELD">Form field</option>
                    <option value="DOCUMENT">Document</option>
                    <option value="ACKNOWLEDGEMENT">Acknowledgement</option>
                  </Select>
                  <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
                    <input type="checkbox" checked={r.required} onChange={(e) => updateRow(i, { required: e.target.checked })} className="size-4 rounded border-line-strong" />
                    Required
                  </label>
                  <Button size="sm" variant="ghost" aria-label={`Remove requirement ${i + 1}`} onClick={() => setRequirements((rows) => rows.filter((_, j) => j !== i))} leadingIcon={<Trash2 className="size-3.5" />} />
                  {r.kind === "DOCUMENT" && (
                    <div className="sm:col-span-5">
                      <Select aria-label={`Requirement ${i + 1} document purpose`} value={r.purpose} onChange={(e) => updateRow(i, { purpose: e.target.value as RequirementDraft["purpose"] })}>
                        <option value="">Choose a private bucket…</option>
                        <option value="TRANSCRIPT_SUPPORT">Transcript support documents</option>
                        <option value="CLEARANCE">Clearance documents</option>
                      </Select>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
