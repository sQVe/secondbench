# ADR 0013: Verify a repair from recorded evidence at Finish

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Completing a case automatically when the circuit recovers rewards lucky swaps without proof. Grading
written reports adds friction.

## Decision

At `Finish`, secondbench checks qualifying learner observations and independent board operation
against the case goal, without a written report. A qualifying check captures a confirmed reading
with its contacts, mode, conditions and board state. A goal in volts needs a reading in volts, so a
resistance never counts, whatever its number. Relevant rework invalidates earlier checks. When
evidence is missing, the bench explains at once why each reading falls short and withholds the board
result. A failed board check returns to the unchanged bench.

## Consequences

Completion proves verification after rework, without paperwork. Cases need fair rules for equivalent
evidence.

## Alternatives considered

Auto-completion skips verification. Graded reports add bookkeeping.
