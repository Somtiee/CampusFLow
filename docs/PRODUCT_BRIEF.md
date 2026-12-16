# CampusFlow — Product Brief

> University services, without the queues.

## Problem

University administration still runs on counters, paper forms and email threads. Students queue for
transcripts, chase signatures for clearance, and cannot see where a request is stuck. Staff juggle
requests across inboxes with no shared view of workload. Management has no reliable record of who
decided what, when.

## Product

CampusFlow is a wallet-first university service management platform on Gno.land. It connects
students, service officers, department administrators and institutional administrators through
transparent, trackable and accountable workflows.

- **One identity per person:** a Gno wallet (Adena), verified by the institution.
- **One place for every request:** transcripts, enrollment verification, clearance, enquiries and document collection.
- **No physical queues:** digital queue tickets and bookable appointments.
- **Accountability:** every status change is anchored on-chain as a salted commitment and an
  append-only audit event. Personal data stays in a private off-chain store.

## Users

| Persona | Goal | Portal |
|---|---|---|
| Student | Get services done without visiting offices; know the status of each request | `/student` |
| Service officer | Process an assigned queue efficiently with all documents in one place | `/staff` |
| Department admin | Balance workload, assign officers, meet service levels | `/staff` (department-scoped) |
| Institution admin | Configure services and departments, manage staff, oversee operations | `/admin` |

## Core modules

1. Wallet-based identity
2. Student verification
3. Service catalogue
4. Transcript requests
5. Enrollment verification
6. Student clearance
7. General administrative enquiries
8. Document collection
9. Request tracking
10. Digital queue management
11. Appointment scheduling
12. Notifications
13. Staff operations
14. Administrative analytics
15. Service-level monitoring
16. Verifiable audit history

## Non-negotiables

- Every protected portal requires a connected **and authenticated** Gno wallet. No email/password,
  no username/password, no demo-mode login, no anonymous access to portals.
- A wallet address alone never makes someone a student or staff member: the institution verifies people.
- Privileged roles are never self-assigned. They are granted by an authorised administrator, and the
  first administrator comes from a controlled bootstrap.
- Personal data never goes on-chain: no names, student numbers, emails, documents or document URLs.
- Users pay only real testnet gas for real on-chain writes. CampusFlow charges no application fees and never invents gas prices.

## Network

Gno.land **Onyx testnet**: chain ID `onyx-1`, RPC `https://rpc.onyx.testnets.gno.land:443`.

## Success measures (to be instrumented in Prompt 09)

- Median request turnaround per service vs. its SLA target
- Share of requests completed without an in-person visit
- Queue wait time (ticket issued → called)
- Verification backlog age
- Audit coverage: share of status changes with a matching on-chain event
