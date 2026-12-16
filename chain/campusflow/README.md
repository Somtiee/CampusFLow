# CampusFlow realm (Gno)

`gno.land/r/dev/campusflow` locally; `gno.land/r/<deployer-address>/campusflow` on Onyx.

The realm holds CampusFlow's identity registry, role authorization, request registry, status
engine and append-only audit log. It stores only addresses, categories, verification and role
states, department and service codes, opaque request IDs, SHA-256 commitments, statuses and
sequence numbers. It never stores names, student numbers, emails, phone numbers, documents,
document URLs or any other personal data.

**Not deployed to Onyx.** It has been built, tested and run against a local gnodev node only.

| Topic | Document |
|---|---|
| Accounts, roles, bootstrap administrator | [docs/GNO_IDENTITY_REGISTRY.md](../../docs/GNO_IDENTITY_REGISTRY.md) |
| Requests, state machine, commitments, audit log | [docs/GNO_REQUEST_ENGINE.md](../../docs/GNO_REQUEST_ENGINE.md) |
| Every exported function (role, args, errors, gas, frontend call) | [docs/GNO_FUNCTION_REFERENCE.md](../../docs/GNO_FUNCTION_REFERENCE.md) |
| Threat model and security-guide checklist | [docs/GNO_SECURITY_REVIEW.md](../../docs/GNO_SECURITY_REVIEW.md) |
| Toolchain, tests, gnodev, preparing (not doing) an Onyx deployment | [docs/GNO_TESTING.md](../../docs/GNO_TESTING.md) |

## Layout

```
chain/
  gnowork.toml                 workspace root: lets filetests import the local realm
  campusflow/
    gnomod.toml                module = "gno.land/r/dev/campusflow"
    config.gno                 LOCAL profile: chain "dev", public gnodev test key as admin
    campusflow.gno             state, init(), bootstrap
    types.gno                  enums, access states, structs, action names
    errors.gno                 exported ERR_* codes and fail()
    validate.gno               input alphabets (commitment, request ID, code, pagination)
    authz.gno                  callerOf() and role checks
    audit.gno                  hash-chained audit log + CampusFlowAudit events
    identity.gno               registration, verification, roles, suspension
    institution.gno            departments and services
    requests.gno               request registry and status engine
    queries.gno                read-only JSON queries (vm/qeval)
    render.gno                 public Render() pages (vm/qrender)
    *_test.gno                 unit tests (T01–T34 and extras)
    filetests/                 z1, z2 (attacker realms), z3 (lifecycle with golden output)
    deploy/
      config.onyx.gno.tmpl     ONYX profile template
      prepare-onyx.mjs         builds chain/build/onyx/campusflow (gitignored); never deploys
```

The Gno sources live only here. The Next.js app never imports them; it talks to the realm through
RPC (`vm/qeval`, `vm/qrender`) and Adena `MsgCall` transactions.

## Commands

Run from `chain/` with the gno toolchain on PATH (see docs/GNO_TESTING.md for installation):

```sh
gno fmt -diff ./...   # formatting check (gno fmt -w ./... to rewrite)
gno lint ./...
gno test ./...        # add -v for each test
```

Local node (from `chain/campusflow/`): `gnodev local .` serves RPC on `127.0.0.1:26657` and
gnoweb on `127.0.0.1:8888`, with the realm at `gno.land/r/dev/campusflow`.
