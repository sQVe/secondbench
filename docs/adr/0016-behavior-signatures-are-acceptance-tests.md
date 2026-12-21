# ADR 0016: Behavior signatures are the acceptance tests for realism

**Date**: 2026-12-05\
**Status**: Accepted

## Context

[ADR 0001](./0001-realism-means-behavior.md) asks for realistic behavior, not exact numbers. That
needs a concrete test of what "realistic" means for each fault.

## Decision

Each fault class has a behavior signature in `signatures/`: the readings and responses a technician
relies on, with cited repair sources. We paraphrase those sources and never copy CC BY-SA text. A
signature states its preconditions, the permitted outcomes, a competing explanation and a condition
where the cue disappears or moves. "Inconclusive" stays a valid reading.

Every case must show the signatures of its faults, in the right direction and in a plausible range.
When a case fails a signature, we fix the model or withhold the case. We never weaken the signature.

## Consequences

Realism becomes testable. A case can wait for a model fix before it ships.

## Alternatives considered

Reviewing each case by hand alone does not scale to many boards and does not catch a regression
after a model change.
