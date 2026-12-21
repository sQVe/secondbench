# ADR 0007: One package with stomme roles; the server sits outside them

**Date**: 2026-12-05\
**Status**: Accepted

## Context

secondbench has a browser app, an owner CLI and a server that share the domain model. stomme closes
the role list to `core`, `ui`, `kit`, `app` and `cli`, and has no server role.

## Decision

secondbench is one pnpm package. The stomme roles hold the shared code: `core` in `src/core`, `ui`
in `src/ui`, `kit` in `src/kit`, `app` in `src/app` and `cli` in `src/cli`. The server is the
`server` module in `server/`, outside the roles. It has its own `tsconfig.json` with Node types and
no DOM, and the full check covers it. `cli` gets the same when it gets its first file. The ngspice
driver lives in `server/engine/`, so it never reaches the browser bundle. Data lives outside the
code in `models/`, `signatures/` and `boards/<board>/`. `stomme.toml` holds the module table.

## Consequences

There is one install, one check and one lockfile. stomme's role and import checks cover only files
under `src/`, so lint rules guard the browser boundary and the `imports` lists of the `server` and
`engine` rows are not enforced.

## Alternatives considered

A pnpm workspace with separate packages would share almost all domain code and add publishing
overhead for no consumer.
