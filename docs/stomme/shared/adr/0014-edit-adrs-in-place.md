# ADR 0014: Edit an ADR in place until its choice reverses

**Date**: 2026-12-18\
**Status**: Accepted

## Context

An ADR that never changes drifts from the code. When each rule change gets a new ADR that partly
replaces the old one, chains of ADRs form. A reader must then combine several files to find the
current rule.

## Decision

An ADR states the current decision. When its details change, edit the ADR in place, in the same
change as the code. Replace the ADR only when its core choice reverses. The replacement is a new ADR
that states the whole current rule, so a reader never has to combine two ADRs. The old entry moves
to the Retired table. The [documentation guide](../documentation.md#keeping-adrs-current) holds the
rules for keeping ADRs current.

## Consequences

A reader finds the current form of a decision in one ADR. Every change to a decision must update its
ADR in the same change, or the ADR drifts from the code. The reasoning behind an earlier version
lives only in Git history.

## Alternatives considered

A new ADR for every change keeps each ADR as written. It builds chains of replaced ADRs, and a
reader must combine several files to find the current rule.
