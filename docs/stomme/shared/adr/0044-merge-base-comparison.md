# ADR 0044: Compare against the target branch's merge base

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A check that reads only the current tree cannot tell a new skip or a new recorded break from an old
one. A baseline stored in the change can be edited in the same commit as the code it hides. The
comparison needs a baseline outside the change, so the change cannot approve itself.

## Decision

Checks that need a baseline, such as `weakened-test` and `crowded-folder`, read it from the target
branch, at the merge base of `HEAD` and the target ref. They share one resolved target.
A target that does not resolve fails the check, so an error never skips the check. A folder outside
a repository or a repository with no commits has no target, so the comparisons with the target
report nothing. The [ratchet guide](../ratchet.md#target-branch-resolution) holds the rules for the
target.

## Consequences

A change cannot approve its own new break or weakened test by editing a baseline. A branch that is
behind the target compares only its own work. The check needs the target branch in the local Git
repository, and CI must fetch it.

## Alternatives considered

A committed baseline snapshot of current skips and test cases lets a change edit the snapshot in the
same commit as the code it hides.
