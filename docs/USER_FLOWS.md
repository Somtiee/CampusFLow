# User Flows

Each flow notes where a **wallet signature** (free, no tx) or a **transaction** (testnet gas)
happens.

## 1. First visit → sign in
1. Visitor lands on `/` (public). Clicks **Sign in with Adena** → `/login`.
2. `/login` detects Adena [built] (states A–L in [WALLET_UX.md](WALLET_UX.md)):
   - not installed → link to adena.app
   - too old (no `SignArbitrary`) → "Update Adena to sign in"
   - ready → **Connect with Adena**
3. Adena asks the user to approve the site connection. No transaction.
4. If the wallet's network is not `onyx-1`, prompt to switch.
5. Server issues a challenge. Adena shows the sign-in message (**signature**, no fee).
6. Server verifies and sets the session cookie, then redirects to the home portal for the access
   state, or to the `next` path when it is safe and allowed.

## 2. Student onboarding (`CONNECTED` → `VERIFIED_STUDENT`)
1. `/onboarding` explains verification. The user chooses **I'm a student**.
2. Form: legal name, student number, institutional email, programme or department, and an optional
   ID document. The data goes to the private store only.
3. Optional email one-time code confirms ownership of the institutional email (evidence, not login).
4. Status page shows **Pending verification**, with any notes the reviewer adds.
5. Reviewer approves in the verification console (admin portal, or the staff portal for department
   admins; not built yet) → **transaction signed
   by the reviewer** records the verification on-chain.
6. Student's next request (or a live refresh) shows `VERIFIED_STUDENT` → `/student`.

## 3. Staff onboarding
Same shape. The form asks for department, position, staff number and institutional email. The
approver signs `GrantServiceOfficer` or `GrantDepartmentAdmin` (**transaction**), after the staff
wallet has signed `RegisterStaff` (**transaction**). A department admin can approve only officers in
their own department.

## 4. Submit a service request (student) — Prompt 06
1. `/student/services` → choose e.g. *Official transcript*. The catalogue shows eligibility,
   required documents, estimated working days, and whether the service needs a signature.
2. `/student/requests/new?service=CODE` → the per-service form validates every field with the
   service's zod schema; the review step explains that the next click will cost one on-chain
   signature at the current network fee shown by Adena, with no CampusFlow fee on top.
3. The server receives the typed payload, assigns an opaque `R-…` reference, generates a
   32-byte salt, computes the `service_request` commitment with Prompt 05's commitment
   helper and writes the private payload + salt BEFORE any chain call.
4. The wizard calls Adena `DoContract(SubmitRequest(id, service, commitment))`. The private
   payload is already stored, so a rejection, insufficient balance, network mismatch or
   wallet shutdown never loses it; the request lives in **pending anchor** and offers the
   SAME transaction for retry from `/student/requests/[id]` and from the dashboard.
5. Confirm: the server re-reads the realm, verifies the commitment with
   `VerifyRequestCommitment`, and only then writes `chain_tx` and `chain_confirmed_at`.
   Until then the request stays SUBMITTED but not anchored. The transaction hash the browser
   reports is a reference, not proof.
6. `/verify/[reference]` renders the public record: status, service, department, commitment
   match, audit sequence. Owners, payloads and documents are never shown here.

## 5. Process a request (staff) — Prompt 07
1. `/staff` shows live counts for the actor's scope (pending, under review, assigned to me,
   overdue, resubmitted, pipeline), department workload and recent activity marked on-chain or
   off-chain. `/staff/requests` is the inbox: search by reference, filter by service, status,
   department and assignment, sort by date, paginate. Only realm-anchored requests appear.
2. A department admin assigns the request to one of the department's service officers:
   `AssignRequest` signed in Adena; the officer is notified.
3. The officer opens `/staff/requests/[id]`. The page first projects the realm's current status.
   They open documents through short-lived signed links, mark each one accepted / needs
   replacement / rejected (private), and add internal notes (private, staff only).
4. Each decision is a transaction: the server checks scope and the realm's current status,
   stores the student message privately with a salted commitment, and returns the exact call.
   The officer sees the realm function, network and fee, approves in Adena, and the server
   reads the realm until the audit entry appears. Only then is the status shown as changed and
   the message released to the student.
   - Start review → `StartReview`.
   - Request information (explanation required) → `RequestInformation`; the student sees the
     message, answers with a new revision (`ResubmitRequest`) and the request returns to review.
   - Approve (optional note) → `ApproveRequest`; Reject (explanation required) → `RejectRequest`.
   - Ready for collection (optional details) → `MarkReadyForCollection` → Complete → `CompleteRequest`.
5. Declining in Adena discards the prepared action; a broadcast that hasn't appeared stays
   "pending" with "check the realm again", never "done". "Verify against the realm" recomputes
   every audit entry of the request with `VerifyAuditChain`.

## 6. Queue & appointment
- Student takes a ticket for a department queue (off-chain) and gets notified when it is near the front.
- Officer calls the next ticket from `/staff/queues`.
- Student books a slot. The office sees bookings. No-shows are tracked. Off-chain only.

## 7. Wallet changes
- Account switched in Adena → session ends → "You switched accounts" → `/login` to sign in as the new account.
- Network switched away from `onyx-1` → actions blocked until switched back.
- Suspended → every request redirects to `/suspended`. Sessions are revoked immediately.

## 8. Institution admin
- Configure departments and services (SLA, forms, required documents, anchoring).
- Grant and revoke staff roles (**transactions**). Suspend accounts (off-chain, immediate).
- Monitor operations, SLA breaches and analytics. Explore the audit trail with on-chain cross-checks.
