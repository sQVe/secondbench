# ADR 0028: Restart a session when a deploy changes its versions

**Date**: 2026-12-06\
**Status**: Accepted

## Context

A session's state depends on the board, model library, instrument model, engine and event Schema.
Folding old events with new code could produce a state that never existed.

## Decision

Each session records those versions. When a deploy changes any of them, the server answers
`SessionOutdated` and the learner restarts the case. Old events are never folded again on new code.
While sessions live only in memory, a deploy ends them and the server answers `SessionMissing`. The
RPC handshake also rejects a client built for another `src/core/api` version.

## Consequences

No learner sees a state mixed from two model versions. A deploy that changes a model restarts every
open case.

## Alternatives considered

Migrating old events to new versions keeps cases open, but every model change would need a
migration, and a migrated session could show readings that no real board gives.
