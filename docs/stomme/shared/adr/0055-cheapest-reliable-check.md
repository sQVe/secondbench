# ADR 0055: Add the cheapest check that reliably catches a missed failure

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Every permanent check costs run time and upkeep. Checks added without a named failure pile up, and
an expensive check can cover what a cheap one would catch.

## Decision

Before adding a permanent check, name the failure that existing checks miss. Choose the cheapest
check that reliably catches it, counting upkeep and run time. When two reliable checks cost the
same, prefer the one that compares results automatically. The [verification
guide](../verification.md#choosing-a-check) holds the rules.

## Consequences

Each permanent check has a reason a reviewer can test. A failure that no cheap check catches still
gets an expensive one.

## Alternatives considered

Adding a check of every kind for each change makes the suite slow without catching more.
