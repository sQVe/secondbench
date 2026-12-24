# ADR 0034: Delete the old path when an interface changes

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Agents add paths for backwards compatibility without being asked. When every caller is in the
repository, these paths serve no one, and nobody removes them later.

## Decision

When an interface changes, update its callers in the repository and delete the old path. The
[coding guide](../coding.md#drop-backwards-compatibility-by-default) lists the old paths not to
keep.

## Consequences

Internal renames leave no dead paths. On a surface that outside users may use, deleting the old path
would break them. [ADR 0035](./0035-ask-about-outside-users.md) says to ask first.

## Alternatives considered

Keeping compatibility by default protects outside users, but it leaves dead paths in every internal
rename.
