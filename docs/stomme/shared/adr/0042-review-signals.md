# ADR 0042: Treat size and structure as review signals

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A hard line limit does not show ownership. It forces splits of cohesive files, while a file under
the limit can still hold every feature. Structure has the same problem: a check that matches file
names cannot tell a family that needs a folder from two files that share a word.

## Decision

Size limits and structure signals are review signals. Neither fails a check, a merge, or a review
step on its own. The [coding guide](../coding.md#keep-functions-small) holds the size limits, and
the [structure guide](../structure.md#structure-signals) holds the structure signals.

## Consequences

Cohesive files stay whole, and size still prompts a review. Without a failing check, the signals
depend on review and can drift.

## Alternatives considered

A hard line limit in the check, such as refusing files over 500 lines, does not show ownership. It
forces splits of cohesive files.
