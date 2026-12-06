# ADR 0002: Native ngspice sessions on the server, with cached readings

**Date**: 2026-12-05\
**Status**: Accepted\
**Related**: [ADR 0001 (Realism means behavior)](./0001-realism-means-behavior.md)

## Context

Every reading must come from one simulated fault state, so all instruments agree with each other and
with the physics. Boards have thousands of parts. A powered operating-point solve of a 3,000-part
board took about half a second in native ngspice and about ten times longer in a TypeScript SPICE
engine. A fresh process per probe was too slow; a long-lived session answered a probe in tens of
milliseconds.

KiCad's own SPICE export copies raw `Sim.*` text and include paths into the deck, so a hostile board
file could inject commands.

## Decision

A Node-only `engine` module drives native ngspice in long-lived, sandboxed sessions on the server,
behind an engine-neutral circuit description.

- The circuit description is built from parsed board and model values only. No raw text from a KiCad
  file reaches ngspice, and the KiCad SPICE export is never used.
- Readings are cached by board revision, model library version, instrument model version, engine
  version, and a key computed from the folded session state the reading depends on: fault state,
  power state, instrument settings, lead pair and any earlier events that change the result. A model
  fix therefore never serves a reading from the old model, and two histories that reach the same
  state share one entry. The owner CLI precomputes common probes per case.
- Sessions run with no network, no secrets, no database access and no writes outside a temp folder.
  Work is bounded per account and across the server.
- Behavioral templates stay smooth so ngspice converges without stepping. A lint rule bans `min`,
  `max`, `abs` and `if` in template expressions.
- IC state machines, sequencing and thermal run in TypeScript between solves, outside the engine.

## Consequences

### Positive

- One reference solver; no second engine to keep correct.
- The engine can be swapped later because the circuit description is engine-neutral.

### Negative

- The simulator needs the server; the app cannot run offline.
- Each cache miss costs server time, so load must be bounded.

## Alternatives considered

### ngspice compiled to WebAssembly in the browser

Rejected because of the memory per session and the LGPL duties of shipping a modified engine.

### A TypeScript SPICE engine, such as deadboard's

Rejected because it was about ten times slower on large boards, and we would own every solver bug.
