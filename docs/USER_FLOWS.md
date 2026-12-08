# User Flows

Each flow notes where a **wallet signature** (free, no tx) or a **transaction** (testnet gas)
happens.

## 1. First visit → sign in
1. Visitor lands on `/` (public). Clicks **Connect wallet** → `/connect`.
2. `/connect` detects Adena [built]:
   - not installed → link to adena.app
   - too old (no `SignArbitrary`) → "Please update Adena"
   - ready → **Sign in with Adena** (enabled in Prompt 02)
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
5. Reviewer approves in `/admin/verifications` or `/department/verifications` → **transaction signed
   by the reviewer** records the verification on-chain.
6. Student's next request (or a live refresh) shows `VERIFIED_STUDENT` → `/student`.

## 3. Staff onboarding
Same shape. The form asks for department, position, staff number and institutional email. The
approver signs `GrantRole` (**transaction**). A department admin can approve only officers in
their own department.

## 4. Submit a service request (student)
1. `/student/services` → choose e.g. *Official transcript*.
2. Fill the service's form and upload any required documents (private).
3. Review screen explains: "Submitting records a tamper-evident fingerprint of this request on
   Gno.land. This needs a small testnet fee, shown by Adena."
4. Submit → server stores the request, computes the salted commitment, and returns a prepared `MsgCall` → **transaction** (student pays).
5. Server confirms the tx, then the request becomes `SUBMITTED` and `ANCHORED`. If the user rejects the
   transaction, the request stays a draft and nothing is lost.

(Prompt 06 decides per service whether submission or only the outcome is anchored, to keep gas
costs low for students. See ADR-008.)

## 5. Process a request (officer)
1. `/staff` work queue filtered to their departments. Claim or receive an assignment.
2. Review documents (signed URLs), add notes, request info → student notified.
3. Approve or reject → **transaction** signed by the officer records the outcome on-chain.
4. Upload the issued document (e.g. transcript PDF) → `READY_FOR_COLLECTION` → `COMPLETED`.

## 6. Queue & appointment
- Student takes a ticket for a department queue (off-chain) and gets notified when it is near the front.
- Officer calls the next ticket from `/staff/queues`.
- Student books a slot. The office sees bookings. No-shows are tracked. Off-chain only.

## 7. Wallet changes
- Account switched in Adena → session ends → `/connect` to sign in as the new account.
- Network switched away from `onyx-1` → actions blocked until switched back.
- Suspended → every request redirects to `/suspended`. Sessions are revoked immediately.

## 8. Institution admin
- Configure departments and services (SLA, forms, required documents, anchoring).
- Grant and revoke staff roles (**transactions**). Suspend accounts (off-chain, immediate).
- Monitor operations, SLA breaches and analytics. Explore the audit trail with on-chain cross-checks.
