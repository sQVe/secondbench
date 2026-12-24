# ADR 0056: Show that important checks detect violations

**Date**: 2026-12-21\
**Status**: Accepted

## Context

A check can pass even when the behavior it claims to protect is broken.

## Decision

For a regression test or a check for a new feature, see the expected failure before the change. For
an important law, show that its check catches a realistic violation in isolation. The verification
guide holds the rules for [checks](../verification.md#choosing-a-check) and
[laws](../verification.md#laws).

## Consequences

A passing check carries evidence that it can fail. Showing the failure takes a run before the
change, and a setup error does not count.

## Alternatives considered

A passing run alone cannot tell a useful assertion from one that always passes.
