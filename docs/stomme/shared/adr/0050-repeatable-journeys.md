# ADR 0050: Describe a journey as a repeatable user scenario

**Date**: 2026-12-21\
**Status**: Accepted

## Context

A user goal described loosely cannot be checked the same way twice, so two checks of one journey can
disagree about whether it works.

## Decision

A journey has a known starting state, the user's actions, and results anyone can observe on the
running product. The [verification guide](../verification.md#journeys) holds the rules.

## Consequences

Anyone can repeat a journey by hand or turn it into a script, and its check can change while the
goal stays the same. Each journey needs a way to reach its starting state.

## Alternatives considered

Describing only the expected result leaves the setup to whoever checks it, so two runs can start
from different states.
