# ADR 0002: Simulate with native ngspice on the server

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Every reading must come from one simulated fault state, so all instruments agree. Boards have
thousands of parts. A powered operating point of a 3,000-part board took about half a second in
native ngspice and about ten times longer in a TypeScript SPICE engine.

## Decision

The server simulates every board with native ngspice. The `engine` module in `server/engine/` drives
it behind an engine-neutral circuit description, so the engine can be swapped later.

## Consequences

We keep one reference solver and no second engine to keep correct. The simulator needs the server,
so the app cannot run offline, and each solve costs server time that must be bounded per account and
across the server.

## Alternatives considered

ngspice compiled to WebAssembly in the browser needs too much memory per session and brings the LGPL
duties of shipping a modified engine. A TypeScript SPICE engine was about ten times slower on large
boards, and we would own every solver bug.
