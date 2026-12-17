# Document management

This document covers the private document lifecycle in CampusFlow: upload,
validation, service-specific document requirements, protected viewing, staff
review, and removal rules.

## 1. Storage model

- Documents live in **private Supabase Storage buckets** (`verification-documents`,
  `transcript-support`, `clearance-documents`, `admin-attachments`). Buckets are
  non-public; the migration asserts `public = false`, a 10 MiB limit and the
  MIME list `application/pdf, image/jpeg, image/png, image/webp` whenever the
  installed Storage schema exposes those columns.
- Object paths are `<owner address>/<uuid>.<ext>` — unguessable and
  owner-prefixed. The database check constraint forces the path prefix to match
  the owner.
- No public bucket URL is ever stored or returned. Bytes are never proxied
  through CampusFlow: viewing and downloading use a **short-lived signed URL**
  (default 60 s, `SIGNED_URL_TTL_SECONDS`) issued **only after** the server has
  authenticated the caller, authorised the read, and audited the attempt.
- Download mode (`GET /api/documents/[id]?download=1`) asks Supabase Storage for
  a signed URL with `Content-Disposition: attachment` and the sanitized
  original display name.

## 2. Upload pipeline (`POST /api/documents`)

Multipart fields: `file`, `purpose`, and — for request evidence — `serviceCode`
and `requirementCode`. `applicationId` is required for `VERIFICATION` uploads.

1. **CSRF / origin** — `checkMutation(..., "multipart")` requires the exact
   deployment origin, same-origin fetch metadata, and a multipart content type.
2. **Authentication** — the session cookie resolves to the principal; a
   mutating request must also carry the connected wallet header.
3. **Purpose authorisation** — `authorize(principal, { type: "document:upload", purpose })`:
   - `VERIFICATION`: `CONNECTED` or `PENDING_VERIFICATION`, and only to the
     caller's own open application;
   - `TRANSCRIPT_SUPPORT` / `CLEARANCE`: `VERIFIED_STUDENT` only;
   - `ADMIN_ATTACHMENT`: institution or department administrators.
4. **Rate limit** — 30 uploads per wallet per hour.
5. **Size** — `DOCUMENT_MAX_BYTES` (default 10 MiB), checked on the declared
   size and again on the actual byte length.
6. **Content validation** — the file type is determined from its **leading
   magic bytes** (`%PDF-`, JPEG SOI, PNG signature). The declared Content-Type
   and file extension are never trusted. Accepted uploads are PDF, JPEG and PNG
   (WebP remains recognisable for legacy rows). HTML/executables renamed to
   `.pdf` are rejected with `UNSUPPORTED_FILE_TYPE`.
7. **Hashing** — SHA-256 of the exact bytes is stored with the metadata row.
8. **Persistence** — the object is written to the private bucket, then
   `cf_register_document` registers metadata. A failed registration removes the
   object. For request evidence the function validates that the service exists
   and is active, that the requirement is a `DOCUMENT` requirement of that
   service, and that the requirement's purpose matches the bucket.

Response (201): `{ id, name, mimeType, size, purpose, serviceCode, requirementCode, status: "UPLOADED" }`.
No URL, bucket or object path is returned.

### Client component

`src/components/documents/document-uploader.tsx` is the reusable upload UI:

- one slot per configured document requirement (required/optional label);
- client-side pre-check (`precheckUploadFile`) for fast feedback — the server
  still chooses by bytes;
- XHR upload with **progress percentage**;
- **Retry** for a failed upload using the same file;
- failure states (oversize, wrong type, network, server) with dismiss;
- **Preview** (opens `DocumentViewer`), **Replace**, and **Remove** before
  submission where permitted;
- the connected wallet header is attached to every upload request.

## 3. Service-specific document requirements

The **admin-configured service catalogue is the authority**. There are no
hard-coded universal requirements in this codebase.

- `service_requirements` rows of kind `DOCUMENT` define what evidence a service
  needs. Seeded examples:
  - `TRANSCRIPT` → `SUPPORTING_LETTER` (optional, `TRANSCRIPT_SUPPORT`);
  - `FEE_CLEARANCE` → `PAYMENT_EVIDENCE` (required, `CLEARANCE`);
  - `ID_REPLACEMENT` → `POLICE_REPORT` (optional, `CLEARANCE`).
  Administrators change these in `/admin/services` through
  `cf_admin_set_service_requirements`; the realm is notified of the service code
  via `CreateService` / `SetServiceActive`.
- `src/lib/services/requirements.ts` maps the catalogue rows into uploadable
  `DocumentRequirement`s (only `TRANSCRIPT_SUPPORT` / `CLEARANCE` purposes are
  student evidence; `ADMIN_ATTACHMENT` requirements are not shown as
  uploadable).
- **Frontend**: `ServiceForm` shows the required document slots and blocks
  submission while a required slot has no uploaded document (with the missing
  labels displayed).
- **Server (authoritative)**: `cf_validate_request_documents` (called from
  `cf_submit_request` and `cf_owner_prepare_action`) checks:
  - every attached document belongs to the owner and is not deleted;
  - it is not attached to another request;
  - it is linked to a configured `DOCUMENT` requirement of this service
    (`service_code` + `requirement_code`), or a legacy purpose-only document
    whose purpose matches a configured requirement;
  - every **required** `DOCUMENT` requirement has at least one matching
    document; otherwise `REQUIRED_DOCUMENTS_MISSING` with the missing
    `{ code, label }` list (HTTP 422).
- The attached document ids and `payload.documentIds` (for services whose
  schema carries that field) must be the same set — otherwise `DOCUMENT_MISMATCH`.
  This keeps the salted commitment stored on-chain consistent with the
  attachments.

### Resubmission

On `NEEDS_INFORMATION`, the student may upload replacement/new evidence and
prepare a `RESUBMIT` revision carrying `documentIds`.

- Requirements are validated at prepare time against the union of the existing
  attachments and the new documents.
- New documents are **not** attached until the realm confirms the
  `ResubmitRequest` (the same rule as the revision payload). When
  `cf_staff_apply_chain` confirms the resubmission it inserts the new
  `request_documents` rows with the new revision number.
- The `request_owner_actions.document_ids` column holds the revision's ids.

## 4. Document viewer

- **Student request detail** (`/student/requests/[id]`) no longer links to raw
  JSON. It renders `RequestDocuments`, which lists each document with its
  metadata, requirement code and review status (never staff notes), and opens
  `DocumentViewer` in a dialog.
- **`DocumentViewer`** (`src/components/documents/document-viewer.tsx`):
  - fetches `GET /api/documents/[id]` (server authorises + audits, returns a
    short-lived signed URL and metadata);
  - previews PDF in a sandboxed `<iframe>` and images in `<img>`;
  - **Download** button uses `?download=1` (attachment disposition);
  - displays metadata: name, MIME type, size, upload time, purpose,
    requirement, SHA-256 prefix, link expiry;
  - shows upload/verification status badge (`Accepted`, `Rejected`,
    `Needs replacement`, `Awaiting review`);
  - clear access-error messages for unauthenticated (401), forbidden (403),
    missing (404), and expired-link states, with **Refresh link** (re-issues a
    fresh short-lived URL).
- **`?meta=1`** returns metadata only and creates no signed URL.

## 5. Staff document review (`/staff/requests/[id]`)

Authorised staff of the request's department (or institution admin in read-only
oversight) can:

- open `DocumentViewer` for submitted evidence (same short-lived link rules);
- record a document review: **Accepted**, **Needs replacement**, or **Rejected**
  (the latter two require a reason);
- record **missing evidence** per configured requirement via
  `POST /api/staff/requests/[id]/documents/missing` (staff-only note);
- progression: `POST /api/staff/requests/[id]/documents/[documentId]/review`.

Privacy:

- Review notes live in `request_document_reviews`, are staff-only, and are never
  returned to the student. The student sees only `reviewStatus`.
- Missing-evidence records live in `request_missing_evidence` (append-only, RLS,
  staff-only). The student sees what is needed through an information request
  message; the note stays private.
- Internal notes remain staff-only (`request_internal_notes`).

## 6. Removal rules (`DELETE /api/documents/[id]`)

- **Draft uploads** (not attached to any request) can always be removed by their
  owner; the storage object is removed as well.
- A document attached to a request can be removed **only** while that request is
  `NEEDS_INFORMATION` and confirmed (amendment window), and not while a prepared
  resubmission references it.
- Documents committed to a confirmed request (or any other status) cannot be
  removed: `DOCUMENT_COMMITTED` (409).
- Non-owners get 403 (or 404 if the document is missing); every attempt is
  audited.

## 7. Database objects

Migration `supabase/migrations/20261218000100_document_management.sql`:

- `documents.service_code`, `documents.requirement_code` (+ pair/format checks);
- `request_missing_evidence` (append-only, RLS, service-role only);
- `cf_validate_request_documents(owner, service, documentIds, requestId?)`;
- `cf_register_document(...)` with catalogue validation;
- `cf_remove_document(owner, id)`;
- `cf_get_document(id)` (metadata + review status + SHA-256);
- `cf_get_own_request(...)` — adds `requirementCode`, `reviewStatus`;
- `cf_staff_get_request(...)` — adds `requirement_code`, `missing_requested`,
  requirement `provided` matching by requirement code;
- `cf_staff_request_missing_evidence(actor, id, requirementCode, note)`;
- re-asserted private buckets, limits, MIME lists and `storage.objects` RLS.

Migration `supabase/migrations/20261218000200_request_documents_enforcement.sql`:

- `request_documents.revision`;
- `request_owner_actions.document_ids`;
- `cf_submit_request` with requirement validation + documentIds consistency;
- `cf_owner_prepare_action` with resubmission documents validation;
- `cf_staff_apply_chain` attaches resubmission documents on confirmation;
- grants to `service_role` only.

Both migrations only `create` (with `if not exists` / `create or replace`)
from the current latest migration `20261217000100_admin_console.sql` and do not
modify earlier files.

## 8. Remaining limits

- WebP is still accepted by the storage buckets for legacy rows; new uploads are
  limited to PDF, JPEG and PNG.
- "Viewing" is a short-lived signed URL opened by the browser; byte-level
  proxying is deliberately avoided.
- The document viewer shows verification/review status; a full per-request
  verification audit is not shown in the viewer itself.
- Live Supabase Storage, a live local `gnodev` node and the real Adena extension
  were not exercised in this session; the automated suites use an in-memory
  `DocumentStorage` double and `FakeRealm`.

## 9. Automated verification

- `tsc --noEmit` (via the TypeScript API) — no diagnostics.
- ESLint over `src` — no errors or warnings.
- Vitest — **34 files, 328 tests passing**, including
  `src/lib/auth/documents.integration.test.ts` (8 tests) and
  `src/lib/services/requirements.test.ts`.
- Run tests from Windows PowerShell; Git Bash's lowercase drive-letter `cwd`
  causes Vitest 4.1.12/Vite 8 to load `@vitest/runner` twice (`Vitest failed to
  find the current suite`).
