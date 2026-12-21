# ADR 0041: Keep unvalidated damage out of the attempt

**Date**: 2026-12-21\
**Status**: Accepted

## Context

KiCad layouts lack validated solder and damage physics. Damage the simulator cannot model reliably
would teach arbitrary rules.

## Decision

Unvalidated damage stays out of the attempt. The bench flags unsafe measurement or rework risks
immediately, keeps corrections behind `Explain` and, by default, previews reliably modeled
consequences outside the attempt.

## Consequences

Learners see risks without arbitrary penalties. Each package class needs real board validation.

## Alternatives considered

Permanent unvalidated damage teaches arbitrary rules.
