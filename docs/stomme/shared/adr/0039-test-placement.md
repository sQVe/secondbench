# ADR 0039: Place a test beside its owner

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Agents copy nearby files, so each unwritten test pattern spreads. When tests have no predictable
home, a reader cannot find the test for a module, and two agents write two tests for one behavior.

## Decision

A test sits beside the code that owns it and takes its name from that owner. Shared support lives in
one place. The [testing guide](../testing.md#placement-and-names) holds the rules for placement and
names, and [Fixtures and support files](../testing.md#fixtures-and-support-files) holds the rules
for support.

## Consequences

A reader finds the test for a module beside it, and finds shared support in one place. An agent that
copies a nearby test file copies its place too, so a misplaced file spreads until review stops it.

## Alternatives considered

A nested `tests/` tree that groups support files by feature gives no better grouping than suffixes
in a flat folder. Agents also place files in a flat folder more reliably.

Keeping the current practice and letting reviewers correct files one by one leaves each unwritten
pattern to spread, because agents copy nearby files.
