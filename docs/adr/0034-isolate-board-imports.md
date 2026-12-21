# ADR 0034: Import third-party boards in an isolated container

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Boards come from third-party KiCad repositories ([ADR 0004](./0004-open-kicad-boards-first.md)).
Their files are untrusted input to the importer.

## Decision

Imports of third-party repositories run in a container with no network and no secrets.

## Consequences

A hostile repository cannot reach the network or the owner's keys during an import. Imports need a
container runtime on the owner's machine.

## Alternatives considered

Importing on the host would be simpler but would trust every repository we import.
