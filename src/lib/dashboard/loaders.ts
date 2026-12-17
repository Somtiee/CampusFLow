import "server-only";
import type { AdminDashboardData } from "@/components/dashboard/admin-dashboard";
import { identityActivity } from "@/components/dashboard/identity-activity";
import type { StaffDashboardData } from "@/components/dashboard/staff-dashboard";
import type { StudentDashboardData } from "@/components/dashboard/student-dashboard";
import { can } from "@/lib/auth/access";
import type { Principal } from "@/lib/auth/principal";
import { gnoNetwork } from "@/lib/config/network";
import { getIdentityStore } from "@/lib/identity/server";

/**
 * Dashboard data, loaded on the server for an already-authorised principal.
 * Each loader re-checks the permission it relies on (defence in depth), and
 * a failing source is reported as an error state, never silently as zero.
 */

async function settle<T>(work: () => Promise<T>): Promise<{ status: "ok"; value: T } | { status: "error" }> {
  try {
    return { status: "ok", value: await work() };
  } catch (error) {
    console.error("[dashboard] load failed:", error instanceof Error ? error.message : error);
    return { status: "error" };
  }
}

async function firstName(address: string): Promise<string | null> {
  const r = await settle(() => getIdentityStore().displayName(address));
  return r.status === "ok" ? r.value : null;
}

export async function loadStudentDashboard(p: Principal): Promise<StudentDashboardData> {
  if (!can(p.accessState, "profile:read:own")) throw new Error("FORBIDDEN");
  const store = getIdentityStore();
  const [name, requests] = await Promise.all([
    firstName(p.address),
    can(p.accessState, "requests:read:own")
      ? settle(() => store.listOwnRequests(p.address, 50))
      : Promise.resolve({ status: "ok" as const, value: [] }),
  ]);
  const rows = requests.status === "ok" ? requests.value : [];
  const terminal = new Set(["COMPLETED", "REJECTED", "CANCELLED"]);
  const active = rows.filter((r) => !terminal.has(r.status));
  const needsAction = rows.filter((r) => r.needs_action);
  const pendingAnchor = rows.filter((r) => !r.chain_anchored).length;
  return {
    firstName: name,
    address: p.address,
    networkName: gnoNetwork.networkName,
    chainId: p.chainId,
    activity: identityActivity(p),
    accessState: p.accessState,
    requestsStats: {
      active: active.length,
      needsAction: needsAction.length,
      completed: rows.filter((r) => r.status === "COMPLETED").length,
      pendingAnchor,
    },
    recentRequests: rows.slice(0, 5).map((r) => ({
      id: r.id,
      status: r.status,
      serviceCode: r.service_code,
      serviceName: r.service_name,
      updatedAt: r.updated_at.toISOString(),
      needsAction: r.needs_action,
      chainAnchored: r.chain_anchored,
    })),
    requestsLoaded: requests.status === "ok",
  };
}

export async function loadStaffDashboard(p: Principal): Promise<StaffDashboardData> {
  const role = p.accessState;
  if (role !== "SERVICE_OFFICER" && role !== "DEPARTMENT_ADMIN" && role !== "INSTITUTION_ADMIN") throw new Error("FORBIDDEN");
  const store = getIdentityStore();
  // Student verification is VerifyStudent on the realm: institution admins only.
  const reviewer = role === "INSTITUTION_ADMIN";
  const [name, departments, pending, overview] = await Promise.all([
    firstName(p.address),
    settle(() => store.listDepartments()),
    reviewer ? settle(() => store.listPendingVerifications("STUDENT", 10)) : Promise.resolve(null),
    settle(() => store.staffOverview(p.address)),
  ]);
  return {
    firstName: name,
    role,
    isDepartmentAdmin: role === "DEPARTMENT_ADMIN",
    departments:
      departments.status === "ok"
        ? departments.value.filter((d) => role === "INSTITUTION_ADMIN" || p.departmentIds.includes(d.id))
        : [],
    activity: identityActivity(p),
    pendingVerifications:
      pending === null
        ? null
        : pending.status === "ok"
          ? { status: "ok", items: pending.value.map((v) => ({ id: v.id, address: v.address, createdAt: v.created_at.toISOString() })) }
          : { status: "error" },
    operations:
      overview.status === "ok"
        ? {
            status: "ok",
            counts: {
              submitted: overview.value.counts.submitted,
              underReview: overview.value.counts.under_review,
              needsInformation: overview.value.counts.needs_information,
              approved: overview.value.counts.approved,
              ready: overview.value.counts.ready,
              assignedToMe: overview.value.counts.assigned_to_me,
              overdue: overview.value.counts.overdue,
              resubmitted: overview.value.counts.resubmitted,
              myPendingTransactions: overview.value.counts.my_pending_transactions,
              completed7d: overview.value.counts.completed_7d,
            },
            workload: overview.value.workload,
            recent: overview.value.recent_activity.map((a) => ({
              requestId: a.request_id, action: a.action, from: a.from, to: a.to, actor: a.actor,
              chainSeq: a.chain_seq, onChain: a.on_chain, at: a.at.toISOString(),
            })),
          }
        : { status: "error" },
    now: new Date().toISOString(),
  };
}

export async function loadAdminDashboard(p: Principal): Promise<AdminDashboardData> {
  if (!can(p.accessState, "institution:operations:read")) throw new Error("FORBIDDEN");
  const store = getIdentityStore();
  const [overview, pending, departments, staff] = await Promise.all([
    settle(() => store.institutionOverview()),
    settle(() => store.listPendingVerifications(null, 10)),
    settle(() => store.listDepartments()),
    settle(() => store.listStaff(500)),
  ]);

  const staffByDept = new Map<string, number>();
  if (staff.status === "ok") {
    for (const s of staff.value) {
      if (s.department_code) staffByDept.set(s.department_code, (staffByDept.get(s.department_code) ?? 0) + 1);
    }
  }

  return {
    now: new Date().toISOString(),
    overview:
      overview.status === "ok"
        ? {
            status: "ok",
            accounts: overview.value.accounts,
            verifiedStudents: overview.value.verified_students,
            staff: overview.value.staff,
            pendingStudent: overview.value.pending_student_requests,
            pendingStaff: overview.value.pending_staff_requests,
            suspended: overview.value.suspended_accounts,
            departments: overview.value.departments,
          }
        : { status: "error" },
    pending:
      pending.status === "ok"
        ? {
            status: "ok",
            items: pending.value.map((v) => ({ id: v.id, address: v.address, kind: v.kind, createdAt: v.created_at.toISOString() })),
          }
        : { status: "error" },
    departments:
      departments.status === "ok" && staff.status === "ok"
        ? { status: "ok", items: departments.value.map((d) => ({ ...d, staff: staffByDept.get(d.code) ?? 0 })) }
        : { status: "error" },
  };
}
