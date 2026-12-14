# ADR 0007: One package with stomme roles; the server sits outside them

**Date**: 2026-12-05\
**Status**: Accepted\
**Related**: [ADR 0004 (Roles, languages and layers)](../stomme/shared/adr/0004-roles-languages-and-layers.md),
[ADR 0002 (Capability modules)](../stomme/shared/adr/0002-capability-modules.md)

## Context

secondbench has a browser app, an owner CLI and a server that share the domain model. stomme closes
the role list to `core`, `ui`, `kit`, `app` and `cli`, and has no server role.

## Decision

secondbench is one pnpm package. The stomme roles hold the shared code, and the server is a
capability module outside them.

- `core` is `src/core`: board model, circuit description, model loader, faults, instruments, event
  layer, thermal and signatures. It does no browser or server I/O.
- `ui` is `src/ui`: the bench views and the renderer service. `kit` is `src/kit`: our design system.
  `app` is `src/app`: the browser entry.
- `cli` is `src/cli`: the owner tools for import, precompute and case generation. It gets its own
  `tsconfig.json` with Node types when it gets its first file.
- `server/` is the `server` module in `stomme.toml`. It has its own `tsconfig.json` with Node types
  and no DOM, and the full check covers it.
- `engine`, the ngspice driver, lives in `server/engine/` and is used by `server` and server-side
  tests, so it never reaches the browser bundle.
- Data lives outside the code: `models/`, `signatures/` and `boards/<board>/`.

`stomme.toml` holds the module table.

## Consequences

### Positive

- One install, one check and one lockfile.
- A lint rule bars `src/app`, `src/core`, `src/kit` and `src/ui` from importing Node built-ins,
  `server/` or `cli`, so Node-only code, the engine included, stays out of the browser bundle.

### Negative

- stomme's role checks do not cover `server/` until stomme adds a server role.
- The stomme import rules check imports against the module table and the role directions only for
  files under `src/`. They do not check imports in `server/`, so the `imports` lists of the `server`
  and `engine` rows are not enforced.
- The import rules do not know which `core` modules are server-only, so a separate lint rule guards
  the browser boundary.

## Alternatives considered

### A pnpm workspace with separate packages

Rejected because the packages would share almost all domain code and add publishing overhead for no
consumer.
