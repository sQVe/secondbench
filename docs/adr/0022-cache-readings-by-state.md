# ADR 0022: Cache readings by the state they depend on

**Date**: 2026-12-05\
**Status**: Accepted

## Context

A solve after a change can take hundreds of milliseconds on a large board. Learners repeat the same
probes, and many histories reach the same bench state.

## Decision

Each reading is cached under a key computed from the folded session state it depends on: fault
state, power state, instrument settings, lead pair and any earlier events that change the result.
The key also holds the board revision and the versions of the model library, instrument model and
engine. The owner CLI precomputes common probes for each case.

## Consequences

A model fix never serves a reading from the old model, and two histories that reach the same state
share one entry. The key must name everything a reading depends on, or the cache serves a wrong
reading. Seeding a solve with the rail voltages of a matching cached state avoided gmin stepping on
a synthetic board, but no real board has confirmed it yet.

## Alternatives considered

Keying by the full event history would miss every repeat that took another path. Not caching would
make every repeated probe pay for a full solve.
