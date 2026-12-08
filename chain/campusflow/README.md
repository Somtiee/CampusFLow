# CampusFlow realm (Gno)

Not implemented yet: this is deliberate (Prompt 04). The realm will be written only after the Gno
toolchain is installed and the current programming model has been checked against the docs
(realms, crossing functions and caller identity, `std`/`chain/runtime` APIs, storage deposits,
Gno security guide).

Planned responsibilities (see docs/ARCHITECTURE.md §3 and docs/DATA_MODEL.md §3):

- wallet registration
- role registry: `GrantRole` / `RevokeRole`, no self-grant, last-admin invariant
- student verification flag (no personal data)
- request registry: opaque ref, service/department codes, commitment, status
- status transitions with actor checks
- append-only audit log
- `Render()` pages for public verification

Initial institution admin: an address constant fixed in `init()` at deploy time.

Target network: `onyx-1` (`https://rpc.onyx.testnets.gno.land:443`).
