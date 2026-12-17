# Prompt 05 (part 2) — Reviewer console and institutional administration

Builds on the existing wallet-first onboarding and admin APIs. **No Onyx deployment, no live
Adena wallet and no remote chain were exercised**; the tests use PGlite and the TEST-ONLY
`FakeRealm` (which now mirrors the institution.gno / authz.gno rules for the new flows).

## 1. What is built

| Area | Built | Where |
|---|---|---|
| Wallet registration | `RegisterStudent` / `RegisterStaff` prepare → fee from the Prompt 04 engine → Adena → server confirm from realm state. Staff can pick a realm-backed department (`requestedDepartmentCode`); registration grants no role. | `src/components/onboarding/*`, `src/lib/auth/applications.ts` |
| Withdrawal | Before registration: private withdrawal. After registration: `WithdrawRegistration` signed in Adena, confirmed from realm state (`WITHDRAWN`). | `src/lib/auth/administration.ts` (handleWithdrawRegistration), `src/components/onboarding/onboarding-flow.tsx` |
| Reviewer console | `/admin/verifications` (students), `/admin/applications` (staff), `/admin/access-requests` (redirect), `/admin/applications/[id]`: details, private documents via 60 s signed links, previous decisions, approve / reject / request information. Decision transaction is `VerifyStudent`, `RejectRegistration` or the `Grant*` call, confirmed from the realm audit entry. | `src/app/admin/verifications`, `src/app/admin/applications`, `src/components/admin/application-review.tsx` |
| Staff governance | `/admin/staff`: search accounts, grant (`GrantServiceOfficer` / `GrantDepartmentAdmin` / `GrantInstitutionAdmin`), revoke (`RevokeRole`), suspend (`SuspendAccount` or an immediate off-chain lock), reactivate (`ReactivateAccount`); `/admin/staff/[address]` shows the realm audit history and application history. Last-admin protection (realm `ERR_LAST_ADMIN` + handler check via `GetStats`). | `src/app/admin/staff`, `src/components/admin/staff-governance.tsx`, `src/lib/auth/administration.ts` |
| Departments | `/admin/departments`: `CreateDepartment`, display details, `SetDepartmentActive`, staff/service/request counts. Codes are the realm identifiers; UUIDs are internal only. | `src/components/admin/departments-manager.tsx` |
| Service catalogue | `/admin/services`: `CreateService`, `SetServiceActive`, editable description, category, owning department, eligibility, instructions, processing days and requirements; students see admin-created services and can submit them (generic enquiry payload). | `src/components/admin/services-manager.tsx`, `src/lib/services/catalogue.ts` |
| Data | Forward-only migration `20261217000100_admin_console.sql`: catalogue metadata, `admin_actions` idempotent action ledger, admin listing/upsert functions, `cf_application_history`, `cf_mark_registration_withdrawn`, `cf_admin_set_account_lock`, updated `cf_list_services` / `cf_get_application` / `cf_application_summary` / `cf_resolve_session`. | `supabase/migrations/` |
| Realm reader | `getAccountHistory`, `getDepartment`, `getService`, `getStats`; `FakeRealm` gained the matching institution operations. | `src/lib/gno/realm-reader.ts` |

## 2. Verification (actual runs)

| Check | Result |
|---|---|
| `npm run typecheck` | pass (Windows PowerShell, `D:\CAMPUSFLOW`) |
| `npm run lint` | pass, no findings |
| `npx vitest run --no-file-parallelism` | **32 files, 316 tests passed, 0 failed** (801s) |
| `gno test -v ./...` | realm unchanged in this prompt; 43 passed previously |

Not tested: live Adena, Onyx/remote chain, live Supabase storage.

## 3. Realm functions used (no speculative functions)

`RegisterStudent`, `RegisterStaff`, `WithdrawRegistration`, `VerifyStudent`, `RejectRegistration`,
`GrantServiceOfficer`, `GrantDepartmentAdmin`, `GrantInstitutionAdmin`, `RevokeRole`,
`SuspendAccount`, `ReactivateAccount`, `CreateDepartment`, `SetDepartmentActive`,
`CreateService`, `SetServiceActive` — plus the read-only queries `GetAccount`,
`GetAccountHistory`, `GetDepartment`, `GetService`, `GetStats`.
