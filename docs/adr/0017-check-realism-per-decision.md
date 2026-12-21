# ADR 0017: Check realism per diagnostic decision, not per board

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The project wants many boards but cannot buy each one. Most model values matter little to the
diagnosis; a few decide it.

## Decision

We check realism for each diagnostic decision and each physical effect, never for a whole board.

- A sensitivity audit moves each `estimated` value to half and to double. Only values that change
  the diagnostic path need an outside source.
- Datasheet test benches are written from the datasheet before the model, with held-out points.
- Eval-board guides and datasheet plots anchor transient and scope behavior.
- Fault cases come from repair sources, with the source and settings stored.
- Two technicians review cases blind before launch.
- We buy loose parts to answer questions about one model. We buy a whole board only when a value
  decides a scheduled case and no document, loan or contributor answers it.
- Each imported board gets a trust report that says which cues are measured, carried over or
  estimated.

## Consequences

Effort goes to the values that change what a learner does. A fix to a part or instrument model
improves every board that uses it.

## Alternatives considered

Validating each board against a real unit needs one purchase per board, as
[ADR 0001](./0001-realism-means-behavior.md) explains.
