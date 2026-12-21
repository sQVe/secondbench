# ADR 0004: Use real open KiCad boards

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The project wants many boards. Generated boards look plausible but fail engineering review; the best
model passed under one in ten hardware-engineering benchmark tasks.

## Decision

Boards come from real open-hardware KiCad projects. Only the owner imports boards at launch; users
play published boards and cases. Reference circuit blocks, such as one regulator stage, come later.

## Consequences

Topology and part choices are realistic because they are real designs. Phones and consoles have no
open KiCad sources yet.

## Alternatives considered

AI-generated whole boards are not realistic enough for repair training.
