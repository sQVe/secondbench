# ADR 0045: Fail a change that weakens tests

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A test suite protects a change only while its cases keep running. A change can weaken the suite
while the code still compiles and the other tests pass. It can skip a test, hide a finding behind a
lint or type-check suppression, or delete a case. The change's own test run cannot show these
problems, because the weakened check no longer runs or no longer exists.

## Decision

`stomme check` compares the change with the target branch and reports one rule, `weakened-test`. It
reports a change that adds a test skip or todo, deletes a test case, or adds a lint, type-check, or
mutation-testing suppression. `[[violations]]` cannot record these problems. A change must remove
each skip, todo, and suppression it adds. A deleted case is a notice outside a pull request.
On a pull request it requires the label in [ADR 0046](./0046-deleted-tests-label.md).
The [ratchet guide](../ratchet.md) explains how the check identifies a test case.

## Consequences

One rule holds all forms, so a project cannot keep one form enforced and another recorded. Renaming
a test case shows as a deleted case, and moving a test case stays allowed. The check matches text,
so it needs no test-framework dependency, but it misses forms that a real parser would see. A
project cannot record an accepted skip or suppression.

## Alternatives considered

Keyed `[[violations]]` exceptions for skips, suppressions, and deletions would let a project record
them. The recorded list is for existing debt. A new skip or deleted test is a choice in the current
change.

A dedicated parser for each test framework adds a dependency and parser code to maintain. Bounded
text matching covers the common declarations, and the guide lists the gaps.
