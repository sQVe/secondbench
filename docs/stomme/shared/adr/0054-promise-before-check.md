# ADR 0054: State what to prove before choosing how to check it

**Date**: 2026-12-21\
**Status**: Accepted

## Context

A user goal can stay the same while its check moves from a manual run to a script. Tying the goal to
one kind of check hides the goal when the check changes.

## Decision

State the promise first: a journey for a user goal, a law for a lasting guarantee. Then choose a
check that can observe the result. The [verification guide](../verification.md#choosing-a-check)
holds the rules.

## Consequences

A check can change without losing what it proves. A browser test can also be an integration test;
its scope depends on what it exercises.

## Alternatives considered

Giving each journey a browser test would leave out command line journeys and manual checks.
