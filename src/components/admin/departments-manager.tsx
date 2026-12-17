"use client";

import { Building2, Plus } from "lucide-react";
import { useState } from "react";
import { Field, Input, Textarea } from "@/components/forms/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import type { AdminDepartment } from "@/lib/identity/store";
import { AdminTxStatus } from "./admin-tx-status";
import { useAdminAction } from "./use-admin-action";

const URL = "/api/admin/departments";

export function DepartmentsManager({ departments }: { departments: AdminDepartment[] }) {
  const action = useAdminAction(URL);
  const [createOpen, setCreateOpen] = useState(false);
  const [edit, setEdit] = useState<AdminDepartment | null>(null);
  const [disabledConfirm, setDisabledConfirm] = useState<AdminDepartment | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-secondary">
          A department code is the realm identifier (<code className="font-mono">CreateDepartment</code>); the display name and
          description stay in CampusFlow. Activating or deactivating uses <code className="font-mono">SetDepartmentActive</code>.
        </p>
        <Button size="sm" leadingIcon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>New department</Button>
      </div>

      {error && <Alert tone="danger" title="Couldn't save the department">{error}</Alert>}
      <AdminTxStatus
        stage={action.stage}
        onSign={() => void action.sign()}
        onCancel={() => void action.cancel()}
        onRecheck={() => void action.recheck()}
        onDismiss={() => { action.reset(); setError(null); }}
      />

      <Card>
        <CardHeader title="Departments" description="Codes are lowercase-free: A–Z, 0–9 and underscores, starting with a letter." />
        {departments.length === 0 ? (
          <EmptyState icon={Building2} title="No departments yet" description="Create the first department on the realm." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Departments</caption>
              <thead>
                <tr className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-tertiary">
                  <th className="h-10 px-5 text-left font-medium">Department</th>
                  <th className="h-10 px-5 text-left font-medium">Status</th>
                  <th className="h-10 px-5 text-right font-medium">Admins</th>
                  <th className="h-10 px-5 text-right font-medium">Officers</th>
                  <th className="h-10 px-5 text-right font-medium">Services</th>
                  <th className="h-10 px-5 text-right font-medium">Open requests</th>
                  <th className="h-10 px-5 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {departments.map((d) => (
                  <tr key={d.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3 align-top">
                      <p className="font-medium text-ink">{d.name}</p>
                      <p className="font-mono text-xs text-ink-tertiary">{d.code}</p>
                      {d.description && <p className="mt-0.5 max-w-md text-xs text-ink-secondary">{d.description}</p>}
                    </td>
                    <td className="px-5 py-3 align-top">
                      <Badge tone={d.active ? "success" : "neutral"} dot>{d.active ? "Active" : "Inactive"}</Badge>
                    </td>
                    <td className="px-5 py-3 text-right align-top tabular-nums">{d.admins}</td>
                    <td className="px-5 py-3 text-right align-top tabular-nums">{d.officers}</td>
                    <td className="px-5 py-3 text-right align-top tabular-nums">{d.services}</td>
                    <td className="px-5 py-3 text-right align-top tabular-nums">{d.open_requests}</td>
                    <td className="px-5 py-3 text-right align-top">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => setEdit(d)}>Edit</Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => (d.active ? setDisabledConfirm(d) : void action.prepare({ step: "active_prepare", code: d.code, active: true }, `Activate ${d.name}`))}
                        >
                          {d.active ? "Deactivate" : "Activate"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <DepartmentCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} action={action} onError={setError} />
      <DepartmentEditDialog department={edit} onClose={() => setEdit(null)} action={action} onError={setError} />
      <Dialog
        open={disabledConfirm !== null}
        onClose={() => setDisabledConfirm(null)}
        title={`Deactivate ${disabledConfirm?.name ?? "department"}?`}
        description="An inactive department accepts no new requests and no new role grants. Existing requests keep their history."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDisabledConfirm(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                const d = disabledConfirm;
                setDisabledConfirm(null);
                if (d) void action.prepare({ step: "active_prepare", code: d.code, active: false }, `Deactivate ${d.name}`);
              }}
            >
              Deactivate
            </Button>
          </>
        }
      />
    </div>
  );
}

function DepartmentCreateDialog({
  open, onClose, action, onError,
}: {
  open: boolean;
  onClose: () => void;
  action: ReturnType<typeof useAdminAction>;
  onError: (message: string | null) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    onError(null);
    const prepared = await action.prepare({ step: "create_prepare", code: code.trim().toUpperCase(), name: name.trim(), description: description.trim() || undefined }, `Create department ${code.trim().toUpperCase()}`);
    setBusy(false);
    if (prepared) {
      setCode(""); setName(""); setDescription("");
      onClose();
    } else {
      onError("Couldn't prepare the creation. Check the code and try again.");
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New department"
      description="Your wallet signs CreateDepartment on the realm. The CampusFlow record is created only after the realm confirms."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!code.trim() || name.trim().length < 2}>Continue to Adena</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field id="dept-code" label="Code (realm identifier)" hint="2–32 characters: A–Z, 0–9 and underscores, e.g. EXAMINATIONS" required>
          <Input id="dept-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={32} placeholder="EXAMINATIONS" />
        </Field>
        <Field id="dept-name" label="Display name" required>
          <Input id="dept-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Examination and Records" />
        </Field>
        <Field id="dept-desc" label="Description" optional>
          <Textarea id="dept-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
        </Field>
      </div>
    </Dialog>
  );
}

function DepartmentEditDialog({
  department, onClose, action, onError,
}: {
  department: AdminDepartment | null;
  onClose: () => void;
  action: ReturnType<typeof useAdminAction>;
  onError: (message: string | null) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (department && loadedId !== department.id) {
    setLoadedId(department.id);
    setName(department.name);
    setDescription(department.description ?? "");
  }
  if (!department) return null;

  async function save() {
    if (!department) return;
    setBusy(true);
    onError(null);
    const ok = await action.run({ step: "update", code: department.code, name: name.trim(), description: description.trim() || undefined }, "Department details saved.");
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <Dialog
      open={department !== null}
      onClose={() => { setLoadedId(null); onClose(); }}
      title={`Edit ${department.name}`}
      description="The display name and description are private CampusFlow metadata; the realm only stores the department code."
      footer={
        <>
          <Button variant="ghost" onClick={() => { setLoadedId(null); onClose(); }} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} loading={busy} disabled={name.trim().length < 2}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field id="edit-code" label="Code"><Input id="edit-code" value={department.code} readOnly disabled /></Field>
        <Field id="edit-name" label="Display name" required>
          <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <Field id="edit-desc" label="Description" optional>
          <Textarea id="edit-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
        </Field>
      </div>
    </Dialog>
  );
}
