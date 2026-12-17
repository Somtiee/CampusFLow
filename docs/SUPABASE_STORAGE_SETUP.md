# Supabase Storage setup and validation

CampusFlow stores student documents in **private Supabase Storage buckets**. The
browser never receives a Supabase key and never talks to Supabase directly; every
upload, read and removal goes through the Next.js server, which uses the Supabase
secret key.

References:
- https://supabase.com/docs/guides/storage
- https://supabase.com/docs/guides/storage/security/access-control
- https://supabase.com/docs/guides/database/postgres/row-level-security

## 1. Buckets

Created and re-asserted by the migrations (guarded by the existence of
`storage.buckets`, so plain Postgres test runs are unaffected):

| Bucket | Purpose (`documents.purpose`) | Public | Size limit | Allowed MIME |
|---|---|---|---|---|
| `verification-documents` | `VERIFICATION` | **false** | 10 MiB | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` |
| `transcript-support` | `TRANSCRIPT_SUPPORT` | **false** | 10 MiB | same |
| `clearance-documents` | `CLEARANCE` | **false** | 10 MiB | same |
| `admin-attachments` | `ADMIN_ATTACHMENT` | **false** | 10 MiB | same |

`supabase/config.toml` declares the same four buckets for `supabase start`.
The same definitions are in:
- `supabase/migrations/20261210000100_wallet_auth_data_model.sql` (initial)
- `supabase/migrations/20261218000100_document_management.sql` (re-asserted,
  plus `alter table storage.objects enable row level security` when the
  `storage.objects` table exists — no permissive policy is created).

`image/webp` remains in the allowed list for legacy rows; the uploader UI and
the server's new-upload check restrict new documents to PDF, JPEG and PNG.

## 2. Access control model

1. **No `anon` / `authenticated` access to app tables or RPCs.** Every public
   table has RLS enabled with no policies and `anon`/`authenticated` hold no
   privileges (migration `20261210000100`). All `cf_*` functions are executable
   only by `service_role`.
2. **Server only.** Uploads and requests for signed URLs happen in route
   handlers / server functions holding the secret key (`SUPABASE_SECRET_KEY` or
   legacy `SUPABASE_SERVICE_ROLE_KEY`). This key bypasses RLS, so the server's
   own authorisation layer (`authorize()`) and the actor/ownership checks in the
   SQL functions are the guard rails.
3. **Signed URLs are short-lived.** Default `SIGNED_URL_TTL_SECONDS=60` (env
   bounds 10..600). A URL is generated only after:
   - the session resolves to a principal (cookie),
   - `document:read` is authorised for that principal against the document's
     owner, application or handling department,
   - the attempt is written to `access_audit_logs`.
   The `expiresAt` timestamp is returned with the URL.
4. **Ownership isolation.**
   - `documents.object_path` must start with the owner address
     (`<owner>/<uuid>.<ext>`) — enforced by check constraint.
   - `documents.bucket` must equal `cf_bucket_for(purpose)` — enforced by check.
   - `cf_register_document` verifies the requested purpose is allowed for the
     caller's state and, when linked, that the service requirement exists and is
     active.
   - A document cannot be attached to a second request
     (`cf_validate_request_documents` returns `DOCUMENT_IN_USE`).
   - Removal is owner-only; draft or `NEEDS_INFORMATION` amendment documents
     only; committed documents return `DOCUMENT_COMMITTED`.
5. **Upload validation in depth.**
   - Server size check on declared and actual byte length against
     `DOCUMENT_MAX_BYTES` (≤ 10 MiB).
   - Magic-byte sniffing (PDF `%PDF-`, JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A
     1A 0A`); a renamed HTML/executable is rejected with
     `UNSUPPORTED_FILE_TYPE`.
   - SHA-256 of the bytes stored with metadata.
   - The object is written under an unguessable UUID path and removed if the
     metadata row fails to register.

## 3. Migration files to apply

Forward-only order (already part of the repo):

1. `20261208000100_identity_foundation.sql`
2. `20261210000100_wallet_auth_data_model.sql`
3. `20261211000100_request_engine.sql`
4. `20261213000100_staff_operations.sql`
5. `20261213000200_transaction_integrity.sql`
6. `20261214000100_staff_action_reliability.sql`
7. `20261216000100_registration_projection.sql`
8. `20261217000100_admin_console.sql`
9. `20261218000100_document_management.sql`  ← new
10. `20261218000200_request_documents_enforcement.sql` ← new

No earlier migration was edited.

## 4. Local Supabase stack (when Docker and the Supabase CLI are present)

```powershell
docker info                      # must succeed: the daemon must be running
supabase --version               # or: npx supabase --version
npm i -g supabase                # if the CLI is missing
supabase start                   # applies migrations + seed.sql (local only)
supabase status                  # API URL http://127.0.0.1:54321 and keys
```

Then in `.env.local`:

```dotenv
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SECRET_KEY=<secret key printed by supabase status>
SESSION_TOKEN_PEPPER=<32 random bytes base64>
SIGNED_URL_TTL_SECONDS=60
DOCUMENT_MAX_BYTES=10485760
```

Check the buckets and access rules:

```sql
-- in psql (supabase db psql) or Studio
select id, public, file_size_limit, allowed_mime_types from storage.buckets;
-- expect all four: public = false, 10485760, array incl. application/pdf, image/jpeg, image/png

select relname, relrowsecurity from pg_class
 where relnamespace = 'public'::regnamespace and relname in ('documents','request_documents');
-- expect relrowsecurity = true

select has_table_privilege('anon','public.documents','select'); -- false
```

Signed URL expiry check (local stack): request `GET /api/documents/<id>`, wait
past `expiresAt`, and confirm the Supabase storage URL returns 400/403
("JWT expired" / invalid signature) while the CampusFlow endpoint still issues
a fresh URL to an authorised caller.

**Status in this working session:** the runtime probe of Docker / Supabase CLI
could not be completed in this environment (the shell safety classifier kept
returning a temporary service error for `docker`/`supabase`/`ls` probes).
Therefore **live Supabase Storage integration has NOT been verified**; what has
been verified in the automated test suite is the server logic against PGlite
with real migrations and an in-memory `DocumentStorage` test double (34 files,
328 tests passing; TypeScript and ESLint clean). Do not treat the in-memory
double as proof of live Storage behaviour. Steps 4 above are the procedure to
complete that verification on a machine with Docker running.

## 5. What is validated automatically (PGlite + real SQL migrations)

- `documents` check constraints: bucket/purpose match, owner path prefix, MIME
  allow-list, size ceiling, service/requirement pair.
- `cf_register_document` catalogue validation and owner/purpose checks.
- `cf_validate_request_documents` ownership/deletion/catalogue/required-evidence
  checks and `DOCUMENT_IN_USE` isolation.
- `cf_remove_document` draft removal, amendment-window removal, committed refusal.
- `cf_get_document` review-status exposure without staff notes.
- `request_missing_evidence` staff-only row creation; student view never includes
  notes or `internal_notes`.
- `cf_submit_request` / `cf_owner_prepare_action` reject missing required
  evidence and mismatched `payload.documentIds`.
- All `cf_*` functions are revoked from `public`/`anon`/`authenticated` and
  granted to `service_role`.

## 6. Operational notes

- Never make these buckets public.
- Rotate `SUPABASE_SECRET_KEY` if leaked; the browser never receives it.
- Signed URLs grant read access to whoever holds them until expiry — CampusFlow
  keeps the TTL short (60 s default) and never writes URLs to the database or
  chain.
- Deleting a document removes the DB object (soft-delete `deleted_at`) and calls
  Storage `remove` best-effort; committed evidence is never deleted.
