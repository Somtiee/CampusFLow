import { BadgeCheck, LogIn } from "lucide-react";
import type { AdminDashboardData } from "@/components/dashboard/admin-dashboard";
import type { StaffDashboardData } from "@/components/dashboard/staff-dashboard";
import type { StudentDashboardData } from "@/components/dashboard/student-dashboard";
import type { LoginView } from "@/lib/wallet/login-view";

/**
 * SAMPLE DATA FOR THE DEVELOPMENT DESIGN GALLERY ONLY (/design, 404 in
 * production). None of it is real, none of it is on-chain, and nothing here
 * is used by any authenticated page.
 */

// Syntactically valid but unowned sample addresses (not real accounts).
export const SAMPLE_ADDRESS = "g1sample0000000000000000000000000000qqqqqq";
export const SAMPLE_ADDRESS_2 = "g1sample1111111111111111111111111111zzzzzz";

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 8, 9, 30) - minutesAgo * 60_000).toISOString();
export const SAMPLE_NOW = at(0);

const account = { address: SAMPLE_ADDRESS, chainId: "onyx-1" };
const onyx = { chainId: "onyx-1", networkName: "Gno Onyx Testnet", rpcUrl: "https://rpc.onyx.testnets.gno.land:443" };
const otherNet = { chainId: "test5", networkName: "Gno Testnet 5", rpcUrl: "https://rpc.test5.gno.land:443" };

export const SAMPLE_LOGIN_VIEWS: { code: string; label: string; view: LoginView }[] = [
  { code: "A", label: "Adena not installed", view: { kind: "not-installed" } },
  { code: "B", label: "Wallet disconnected", view: { kind: "disconnected", lost: false } },
  { code: "C", label: "Connection pending", view: { kind: "connecting" } },
  { code: "D", label: "Connection rejected", view: { kind: "rejected" } },
  { code: "E", label: "Connected, ready to sign", view: { kind: "ready", account, network: onyx, accountChange: null } },
  { code: "F", label: "Account changed", view: { kind: "ready", account, network: onyx, accountChange: { from: SAMPLE_ADDRESS_2, to: SAMPLE_ADDRESS } } },
  { code: "G", label: "Network mismatch", view: { kind: "network-mismatch", current: otherNet, switchStatus: "idle" } },
  { code: "H", label: "Network switch pending", view: { kind: "network-mismatch", current: otherNet, switchStatus: "pending" } },
  { code: "H′", label: "Network not added", view: { kind: "network-mismatch", current: otherNet, switchStatus: "unadded" } },
  { code: "I", label: "Wallet locked", view: { kind: "locked" } },
  { code: "J", label: "Unexpected disconnect", view: { kind: "disconnected", lost: true } },
  { code: "K", label: "Authentication pending", view: { kind: "authenticating", step: "signing", account } },
  { code: "L", label: "Authentication failed", view: { kind: "auth-failed", code: "SIGN_REJECTED", message: "You declined the signature request in Adena.", account } },
  { code: "M", label: "Signed in (verified)", view: { kind: "signed-in", address: SAMPLE_ADDRESS, accessState: "VERIFIED_STUDENT", homePath: "/student" } },
  { code: "·", label: "Adena too old", view: { kind: "unsupported", version: "1.8.0" } },
  { code: "·", label: "No account in Adena", view: { kind: "no-account" } },
];

export const SAMPLE_STUDENT: StudentDashboardData = {
  firstName: "Amara",
  address: SAMPLE_ADDRESS,
  networkName: onyx.networkName,
  chainId: onyx.chainId,
  activity: [
    { id: "1", icon: LogIn, title: "Signed in with Adena", detail: "Wallet signature verified by CampusFlow", at: at(4) },
    { id: "2", icon: BadgeCheck, title: "Student verification approved", detail: "Your institution confirmed your identity", at: at(60 * 26), tone: "success" },
  ],
  accessState: "VERIFIED_STUDENT",
  requestsStats: { active: 2, needsAction: 1, completed: 3, pendingAnchor: 0 },
  recentRequests: [
    {
      id: "R-SAMPLE000000000TEST",
      status: "UNDER_REVIEW",
      serviceCode: "TRANSCRIPT",
      serviceName: "Academic transcript",
      updatedAt: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
      needsAction: false,
      chainAnchored: true,
    },
  ],
  requestsLoaded: true,
};

export const SAMPLE_STAFF: StaffDashboardData = {
  firstName: "Daniel",
  role: "DEPARTMENT_ADMIN",
  isDepartmentAdmin: true,
  departments: [{ id: "d1", code: "REG", name: "Registry" }],
  activity: [{ id: "1", icon: LogIn, title: "Signed in with Adena", detail: "Wallet signature verified by CampusFlow", at: at(12) }],
  pendingVerifications: {
    status: "ok",
    items: [
      { id: "v1", address: "g1sample2222222222222222222222222222aaaaaa", createdAt: at(35) },
      { id: "v2", address: "g1sample3333333333333333333333333333bbbbbb", createdAt: at(60 * 5) },
      { id: "v3", address: "g1sample4444444444444444444444444444cccccc", createdAt: at(60 * 30) },
    ],
  },
  // Design-gallery sample only: never shown as live data.
  operations: {
    status: "ok",
    counts: {
      submitted: 6, underReview: 4, needsInformation: 2, approved: 3, ready: 1,
      assignedToMe: 3, overdue: 1, resubmitted: 1, myPendingTransactions: 0, completed7d: 9,
    },
    workload: [{
      code: "REGISTRY", name: "Registry", open: 16, unassigned: 5,
      officers: [
        { address: "g1sample9999999999999999999999999999hhhhhh", name: "Ama Owusu", open: 6 },
        { address: "g1sampleaaaaaaaaaaaaaaaaaaaaaaaaaaaaiiiiii", name: "Kofi Mensah", open: 5 },
      ],
    }],
    recent: [
      { requestId: "TRN-2026-SAMPLE01", action: "APPROVE", from: "UNDER_REVIEW", to: "APPROVED", actor: "g1sample9999999999999999999999999999hhhhhh", chainSeq: 412, onChain: true, at: at(18) },
      { requestId: "TRN-2026-SAMPLE02", action: "INTERNAL_NOTE", from: null, to: null, actor: "g1sampleaaaaaaaaaaaaaaaaaaaaaaaaaaaaiiiiii", chainSeq: null, onChain: false, at: at(42) },
    ],
  },
  now: SAMPLE_NOW,
};

export const SAMPLE_ADMIN: AdminDashboardData = {
  now: SAMPLE_NOW,
  overview: { status: "ok", accounts: 1284, verifiedStudents: 1162, staff: 48, pendingStudent: 23, pendingStaff: 4, suspended: 3, departments: 9 },
  pending: {
    status: "ok",
    items: [
      { id: "p1", address: "g1sample5555555555555555555555555555dddddd", kind: "STAFF", createdAt: at(20) },
      { id: "p2", address: "g1sample6666666666666666666666666666eeeeee", kind: "STUDENT", createdAt: at(95) },
      { id: "p3", address: "g1sample7777777777777777777777777777ffffff", kind: "STUDENT", createdAt: at(60 * 7) },
      { id: "p4", address: "g1sample8888888888888888888888888888gggggg", kind: "STUDENT", createdAt: at(60 * 49) },
    ],
  },
  departments: {
    status: "ok",
    items: [
      { id: "d1", code: "REG", name: "Registry", active: true, staff: 12 },
      { id: "d2", code: "BUR", name: "Bursary", active: true, staff: 9 },
      { id: "d3", code: "SAF", name: "Student Affairs", active: true, staff: 7 },
      { id: "d4", code: "LIB", name: "Library", active: true, staff: 5 },
      { id: "d5", code: "EXM", name: "Examinations", active: false, staff: 0 },
    ],
  },
};
