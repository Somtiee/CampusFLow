# Supabase Setup

CampusFlow uses Supabase for Postgres and private Storage only.
- **No Supabase Auth.** Sign-in is wallet-based and verified by the Next.js server.
- **No browser access.** The browser never holds a Supabase key.

See [AUTH_DATA_ARCHITECTURE.md](AUTH_DATA_ARCHITECTURE.md) for why.

## 1. Files

| File | Purpose |
|---|---|
| `supabase/migrations/20261208000100_identity_foundation.sql` | Prompt 02: wallets, challenges, sessions, the original verification requests |
| `supabase/migrations/20261210000100_wallet_auth_data_model.sql` | Prompt 05: the data model, auth hardening, chain-membership mirror, documents and buckets (evolves the first migration) |
| `supabase/migrations/20261217000100_admin_console.sql` | Prompt 05 admin console: catalogue metadata, requirements, management RPCs |
| `supabase/migrations/20261218000100_document_management.sql` | Document catalogue links, requirement validation, removal rules, missing-evidence records, private bucket re-assertion |
| `supabase/migrations/20261218000200_request_documents_enforcement.sql` | Submission/resubmission document enforcement and per-revision attachments |
| `supabase/seed.sql` | Local reference data: departments, services, requirements. **No wallets, no roles.** |
| `supabase/config.toml` | Supabase CLI local stack. Auth disabled; the four private buckets are declared. |

## 2. Local development

Prerequisites: Docker and the Supabase CLI (`npm i -g supabase`, or `npx supabase`).

1. Start the local stack. This applies the migrations and then `seed.sql`:

   ```powershell
   supabase start
   ```

2. Print the local API URL and keys:

   ```powershell
   supabase status
   ```

3. In `.env.local`:
   - set `SUPABASE_URL` to the API URL (`http://127.0.0.1:54321`);
   - set `SUPABASE_SECRET_KEY` to the **secret** key;
   - leave the publishable or anon key unused;
   - generate `SESSION_TOKEN_PEPPER`:

     ```powershell
     node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
     ```

4. Roles come from a chain. Run the realm locally (see `chain/campusflow/README.md`):

   ```powershell
   gnodev local .
   ```

   Then set:
   - `NEXT_PUBLIC_GNO_CHAIN_ID=dev`
   - `NEXT_PUBLIC_GNO_RPC_URL=http://127.0.0.1:26657`
   - `NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH=gno.land/r/dev/campusflow`

   The local profile's bootstrap admin is gnodev's test key (ADR-015). Import it into Adena to act
   as the first institution administrator.

5. Reset the database after editing migrations:

   ```powershell
   supabase db reset
   ```

## 3. Hosted project (staging or production)

1. Create the project and link it:

   ```powershell
   supabase link --project-ref <ref>
   ```

2. Apply the migrations:

   ```powershell
   supabase db push
   ```

   **Do not** run `seed.sql` in production unless you want its sample departments and services.
   Codes must match the realm's departments and services.
3. Check under **Storage** that the four buckets exist and are **private**: `verification-documents`,
   `transcript-support`, `clearance-documents` and `admin-attachments`. The migration creates them.
   If your Storage version lacks the limit columns, set the 10 MiB limit and the MIME list
   (`application/pdf`, `image/jpeg`, `image/png`, `image/webp`) in the dashboard.
4. Under **Project Settings → API keys**, create a **secret** key and put it in the server
   environment as `SUPABASE_SECRET_KEY`. Do not ship any key to the browser.
5. Under **Authentication**, nothing is needed: CampusFlow does not use Supabase Auth.
6. Check that the Data API exposes nothing anonymously. This should return `permission denied` or
   an empty error, because `anon` and `authenticated` hold no privileges:

   ```powershell
   curl "$env:SUPABASE_URL/rest/v1/profiles" -H "apikey: <publishable key>"
   ```

## 4. What protects the data

| Layer | Protects against | Does **not** protect against |
|---|---|---|
| `authorize()` + `getPrincipal()` / `getFreshPrincipal()` | Users acting outside their role or scope | Bugs that skip it |
| Actor-scoped SQL functions (`cf_*_for_actor`, `cf_register_document`) | Server code passing a wrong ID for another wallet | A compromised server |
| RLS enabled, no policies, no grants to `anon` / `authenticated` | Direct PostgREST access with a leaked publishable key | Anything using the secret key, which **bypasses RLS** |
| Private buckets + 60 s signed URLs issued after authorisation | Guessable or permanent document links | A user who shares a signed URL within its 60 s |
