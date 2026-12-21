# ADR 0027: Replay sessions on recorded simulated time

**Date**: 2026-12-06\
**Status**: Accepted

## Context

Heat, freeze spray and charging capacitors change over time. A replay after a reload must reach the
same state as the original session.

## Decision

Each event records the simulated time since the previous event. The server measures it and caps it
at the end of the trajectory in force. Replay uses the recorded time, never the wall clock. A
time-varying reading is one server answer, a trajectory, that the browser plays back until the next
event that changes the circuit.

## Consequences

Replay after a reload reaches the same state as the original session.

## Alternatives considered

Using the wall clock on replay would give a different state after every reload.
