"use client";

import { ShieldCheck, Search, UserCog, UserX } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Field, Input, Select, Textarea } from "@/components/forms/field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import type { AdminAccount } from "@/lib/identity/store";
import { shortenAddress } from "@/lib/wallet/address";
import { AdminTxStatus } from "./admin-tx-status";
import { useAdminAction } from "./use-admin-action";

const URL = "/api/admin/staff-actions";

type Role = "SERVICE_OFFICER" | "DEPARTMENT_ADMIN" | "INSTITUTION_ADMIN";
type Mode = { kind: "grant"; account: AdminAccount } | { kind: "revoke"; account: AdminAccount } | { kind: "suspend"; account: AdminAccount } | { kind: "reactivate"; account: AdminAccount } | null;

const ROLE_LABEL: Record<string, string> = {
  NONE: "No role", SERVICE_OFFICER: "Service officer", DEPARTMENT_ADMIN: "Department admin", INSTITUTION_ADMIN: "Institution admin",
};
const ROLE_TONE: Record<string, "neutral" | "accent" | "info" | "brand"> = {
  NONE: "neutral", SERVICE_OFFICER: "accent", DEPARTMENT_ADMIN: "info", INSTITUTION_ADMIN: "brand",
};

export function StaffGovernance({
  accounts, departments, currentAddress,
}: {
  accounts: AdminAccount[];
  departments: { code: string; name: string; active: boolean }[];
  currentAddress: string;
}) {
  const action = useAdminAction(URL);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Mode>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) =>
      a.address.toLowerCase().includes(q) || (a.name ?? "").toLowerCase().includes(q) ||
      a.role.toLowerCase().includes(q) || (a.department_code ?? "").toLowerCase().includes(q));
  }, [accounts, query]);

  async function prepareGrant(account: AdminAccount, role: Role, departmentCode: string | null) {
    setError(null);
    const ok = await action.prepare(
      { kind: "GRANT_ROLE", step: "prepare", address: account.address, role, departmentCode },
      `Grant ${ROLE_LABEL[role].toLowerCase()}${departmentCode ? ` (${departmentCode})` : ""}`,
    );
    if (!ok) setError("Couldn't prepare the role grant. Check the account's current realm state.");
  }
  async function prepareRevoke(account: AdminAccount, reason: string) {
    setError(null);
    const ok = await action.prepare({ kind: "REVOKE_ROLE", step: "prepare", address: account.address, reason: reason.trim() || undefined }, "Revoke staff role");
    if (!ok) setError("Couldn't prepare the revocation. Check the account's role on the realm.");
  }
  async function prepareSuspend(account: AdminAccount, reason: string, mode: "REALM" | "OFFCHAIN") {
    setError(null);
    if (mode === "OFFCHAIN") {
      const ok = await action.run({ kind: "SUSPEND_ACCOUNT", step: "prepare", address: account.address, reason: reason.trim(), mode: "OFFCHAIN" }, "Account suspended immediately (off-chain lock).");
      if (!ok) setError("Couldn't suspend the account.");
      return;
    }
    const ok = await action.prepare({ kind: "SUSPEND_ACCOUNT", step: "prepare", address: account.address, reason: reason.trim(), mode: "REALM" }, "Suspend account on the realm");
    if (!ok) setError("Couldn't prepare the suspension. Check the account's realm state.");
  }
  async function prepareReactivate(account: AdminAccount) {
    setError(null);
    const ok = await action.prepare({ kind: "REACTIVATE_ACCOUNT", step: "prepare", address: account.address }, "Reactivate account");
    if (!ok) setError("Couldn't prepare the reactivation. Check the account's realm state.");
  }

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Roles and standing live on the CampusFlow realm">
        Grants, revocations, suspensions and reactivations are transactions signed by your wallet. The list below mirrors the
        most recent realm read for each wallet; a fresh read is taken before every action.
      </Alert>
      {error && <Alert tone="danger" title="That action couldn't be prepared">{error}</Alert>}
      <AdminTxStatus
        stage={action.stage}
        onSign={() => void action.sign()}
        onCancel={() => void action.cancel()}
        onRecheck={() => void action.recheck()}
        onDismiss={() => { action.reset(); setError(null); }}
      />

      <Card>
        <CardHeader
          title="Accounts & roles"
          description="Search by address, name, role or department."
          action={<Badge tone="accent">{filtered.length}</Badge>}
        />
        <div className="border-b border-line p-4">
          <label className="relative block">
            <span className="sr-only">Search accounts</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-tertiary" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by wallet, name, role or department" className="pl-9" />
          </label>
        </div>
        {filtered.length === 0 ? (
          <EmptyState icon={UserCog} title="No accounts match" description="Accounts appear here once they have signed in or been registered on chain." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Accounts and roles</caption>
              <thead>
                <tr className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-tertiary">
                  <th className="h-10 px-5 text-left font-medium">Wallet</th>
                  <th className="h-10 px-5 text-left font-medium">Role</th>
                  <th className="h-10 px-5 text-left font-medium">Department</th>
                  <th className="h-10 px-5 text-left font-medium">Standing</th>
                  <th className="h-10 px-5 text-left font-medium">Chain state</th>
                  <th className="h-10 px-5 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => {
                  const self = a.address === currentAddress;
                  const suspended = a.standing === "SUSPENDED" || a.account_status !== "ACTIVE";
                  return (
                    <tr key={a.address} className="border-b border-line last:border-0">
                      <td className="px-5 py-3 align-top">
                        <Link href={`/admin/staff/${a.address}`} className="font-mono text-xs text-ink hover:underline" title={a.address}>
                          {shortenAddress(a.address, 6)}
                        </Link>
                        {a.name && <p className="text-xs text-ink-secondary">{a.name}</p>}
                        {self && <Badge tone="neutral">You</Badge>}
                      </td>
                      <td className="px-5 py-3 align-top">
                        <Badge tone={ROLE_TONE[a.role] ?? "neutral"}>{ROLE_LABEL[a.role] ?? a.role}</Badge>
                      </td>
                      <td className="px-5 py-3 align-top font-mono text-xs">{a.department_code ?? "—"}</td>
                      <td className="px-5 py-3 align-top">
                        <Badge tone={suspended ? "danger" : "success"} dot>{suspended ? "Suspended" : "Active"}</Badge>
                      </td>
                      <td className="px-5 py-3 align-top text-xs text-ink-secondary">{a.chain_access_state}</td>
                      <td className="px-5 py-3 align-top">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {a.category === "STAFF" && a.role === "NONE" && a.verification !== "REJECTED" && a.verification !== "WITHDRAWN" && !self && (
                            <Button size="sm" variant="secondary" onClick={() => setModal({ kind: "grant", account: a })} leadingIcon={<ShieldCheck className="size-3.5" />}>Grant</Button>
                          )}
                          {a.role !== "NONE" && !self && (
                            <Button size="sm" variant="ghost" onClick={() => setModal({ kind: "revoke", account: a })}>Revoke</Button>
                          )}
                          {!suspended && !self && (
                            <Button size="sm" variant="ghost" onClick={() => setModal({ kind: "suspend", account: a })} leadingIcon={<UserX className="size-3.5" />}>Suspend</Button>
                          )}
                          {a.standing === "SUSPENDED" && !self && (
                            <Button size="sm" variant="secondary" onClick={() => void prepareReactivate(a)}>Reactivate</Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {modal?.kind === "grant" && (
        <GrantDialog account={modal.account} departments={departments} onClose={() => setModal(null)} onSubmit={async (role, dept) => { setModal(null); await prepareGrant(modal.account, role, dept); }} />
      )}
      {modal?.kind === "revoke" && (
        <ReasonDialog
          title={`Revoke role from ${modal.account.name ?? shortenAddress(modal.account.address, 5)}?`}
          description={`The realm role (${ROLE_LABEL[modal.account.role]}) is removed. The account and its history remain; the role can be granted again later.`}
          confirmLabel="Revoke role"
          danger
          reasonOptional
          onClose={() => setModal(null)}
          onSubmit={async (reason) => { const a = modal.account; setModal(null); await prepareRevoke(a, reason); }}
        />
      )}
      {modal?.kind === "suspend" && (
        <SuspendDialog
          account={modal.account}
          onClose={() => setModal(null)}
          onSubmit={async (reason, mode) => { const a = modal.account; setModal(null); await prepareSuspend(a, reason, mode); }}
        />
      )}
    </div>
  );
}

function GrantDialog({
  account, departments, onClose, onSubmit,
}: {
  account: AdminAccount;
  departments: { code: string; name: string; active: boolean }[];
  onClose: () => void;
  onSubmit: (role: Role, dept: string | null) => Promise<void>;
}) {
  const [role, setRole] = useState<Role>("SERVICE_OFFICER");
  const [dept, setDept] = useState(departments.find((d) => d.active)?.code ?? "");
  const [busy, setBusy] = useState(false);
  const active = departments.filter((d) => d.active);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Grant a role to ${account.name ?? shortenAddress(account.address, 5)}`}
      description="Your wallet signs GrantServiceOfficer, GrantDepartmentAdmin or GrantInstitutionAdmin. Roles are never granted by a form alone."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            loading={busy}
            disabled={role !== "INSTITUTION_ADMIN" && !dept}
            onClick={async () => { setBusy(true); await onSubmit(role, role === "INSTITUTION_ADMIN" ? null : dept); }}
          >
            Continue to Adena
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field id="grant-role" label="Role">
          <Select id="grant-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="SERVICE_OFFICER">Service officer (department-scoped)</option>
            <option value="DEPARTMENT_ADMIN">Department administrator</option>
            <option value="INSTITUTION_ADMIN">Institution administrator</option>
          </Select>
        </Field>
        {role !== "INSTITUTION_ADMIN" && (
          <Field id="grant-dept" label="Department" hint="Only active departments on the realm can receive grants.">
            <Select id="grant-dept" value={dept} onChange={(e) => setDept(e.target.value)}>
              {active.map((d) => <option key={d.code} value={d.code}>{d.name} ({d.code})</option>)}
            </Select>
          </Field>
        )}
        <p className="text-xs text-ink-secondary">
          Wallet <span className="font-mono">{account.address}</span> · current role {ROLE_LABEL[account.role] ?? account.role}.
          {account.role === "SERVICE_OFFICER" && " A service officer may only be promoted to department admin."}
        </p>
      </div>
    </Dialog>
  );
}

function ReasonDialog({
  title, description, confirmLabel, danger, reasonOptional, onClose, onSubmit,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  reasonOptional?: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            disabled={!reasonOptional && reason.trim().length < 3}
            onClick={async () => { setBusy(true); await onSubmit(reason); }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Field id="reason" label="Reason" hint="Stored privately. For a revocation it is committed on the realm." optional={reasonOptional} required={!reasonOptional}>
        <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
      </Field>
    </Dialog>
  );
}

function SuspendDialog({
  account, onClose, onSubmit,
}: {
  account: AdminAccount;
  onClose: () => void;
  onSubmit: (reason: string, mode: "REALM" | "OFFCHAIN") => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"REALM" | "OFFCHAIN">("REALM");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Suspend ${account.name ?? shortenAddress(account.address, 5)}?`}
      description="Suspending blocks the wallet from acting. Choose how the suspension is recorded."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={async () => { setBusy(true); await onSubmit(reason, mode); }}>
            Continue
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field id="suspend-reason" label="Reason" required hint="Stored privately; committed on the realm for a chain suspension.">
          <Textarea id="suspend-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
        </Field>
        <Field id="suspend-mode" label="How">
          <Select id="suspend-mode" value={mode} onChange={(e) => setMode(e.target.value as "REALM" | "OFFCHAIN")}>
            <option value="REALM">Realm transaction (SuspendAccount, signed in Adena)</option>
            <option value="OFFCHAIN">Off-chain lock (immediate, lifts no roles)</option>
          </Select>
        </Field>
        <p className="text-xs text-ink-secondary">
          {mode === "REALM"
            ? "The realm records SUSPEND_ACCOUNT. The CampusFlow lock is applied once the realm confirms; the last active institution administrator cannot be suspended."
            : "No wallet prompt. The account is closed to the application immediately and existing sessions end; the on-chain role is unchanged."}
        </p>
      </div>
    </Dialog>
  );
}
