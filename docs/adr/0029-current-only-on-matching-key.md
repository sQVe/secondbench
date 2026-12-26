# ADR 0029: Show a reading as current only when its state key matches

**Date**: 2026-12-06\
**Status**: Accepted

## Context

Readings arrive late and out of order, panels unmount while commands are in flight, and Effect UI
restores old query results on Back. A stale reading shown as current would teach a wrong diagnosis.

## Decision

Each reading carries the state key that the readings cache uses
([ADR 0022](./0022-cache-readings-by-state.md)). A pure function in `src/core/bench` marks a reading
current only when its key matches the projection, the link is up, and the server has confirmed the
session and its latest sequence since the page loaded or reconnected. Otherwise the reading shows
pending. The projection never rolls back to an older sequence.

The server measures before it answers a command, so a reading travels in the same projection as the
state it belongs to. While the meter is the only instrument, the sequence of that projection is its
state key, and any command on its way makes the reading pending.

## Consequences

A late, restored or replayed reading never shows as current, and moving one probe does not mark
another instrument pending.

## Alternatives considered

Marking readings stale by a timer or by any new event would either show stale readings or mark
unaffected instruments pending.
