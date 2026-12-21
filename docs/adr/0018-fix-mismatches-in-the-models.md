# ADR 0018: Fix hardware mismatches in the models, never in the solver

**Date**: 2026-12-05\
**Status**: Accepted

## Context

A simulated reading will sometimes disagree with real hardware. We need one rule for where the fix
goes.

## Decision

We never change ngspice and never add a per-board fudge factor. We check a mismatch in this order:
the reading itself (revision, fitted parts, meter mode), the board data, the instrument model, the
part model, then tolerance. A refitted part value gets the `measured` label. Each fix adds a
regression reading.

## Consequences

Every fix lands where it helps every board that uses the fixed part or instrument model.

## Alternatives considered

Per-board corrections make one board match and teach nothing about the cause. Patching ngspice
leaves us owning a fork of the solver.
