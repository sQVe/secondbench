# ADR 0001: Realism means plausible behavior, not one bench's numbers

**Date**: 2026-12-05\
**Status**: Accepted

## Context

secondbench only works if a skill learned here transfers to a real bench. No simulator matches one
physical bench exactly: part tolerances, meter models and board revisions all move readings.
Matching exact numbers would also mean buying every board we import.

## Decision

Diagnostic behavior must be realistic. Numbers must be plausible to an experienced repair
technician, but they need not match one bench.

## Consequences

New boards cost model work, not hardware. Without bench readings for most boards, realism rests on
documents, repair sources and reviewers, so public claims must follow each board's evidence.

## Alternatives considered

Calibrating each board against a real unit needs one purchase per board and still matches only that
unit. Checking only datasheet values cannot show that a diagnostic cue, such as where heat appears
on a short, is real.
