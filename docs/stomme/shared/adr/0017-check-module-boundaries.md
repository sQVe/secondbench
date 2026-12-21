# ADR 0017: Check module boundaries mechanically

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A rule that lives only in prose drifts, because agents copy nearby code. A boundary that no tool
checks stays only as strong as the next review.

## Decision

A check refuses each relative import that violates the import table. When the check reports one,
change the table or the module list instead of silencing the check. A project keeps a table only
when its full check enforces it. A project that adopts the rules with existing violations may record
them as the [ratchet guide](../ratchet.md#recorded-violations) says. The
[structure guide](../structure.md#modules-and-the-table) holds the rules for the table.

## Consequences

The check refuses a wrong use at check time, so the structure does not rely on review. A project
with existing violations keeps a list of them until it removes those violations.

## Alternatives considered

Writing the import rules only in docs and relying on review fails because agents copy nearby code,
and a rule without a check drifts.
