# ADR 0004: Use real open KiCad boards

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The project wants many boards. Generated boards look plausible but fail engineering review; the best
model passed under one in ten hardware-engineering benchmark tasks.

## Decision

Only the owner publishes boards and cases, using real open-hardware KiCad projects. Signed-in users
can inspect a private layout. A preview never creates a case, runs a solver or contributes to shared
models.

## Consequences

Topology and part choices are realistic because they are real designs. Phones and consoles have no
open KiCad sources yet.

## Alternatives considered

AI-generated whole boards are not realistic enough for repair training.
