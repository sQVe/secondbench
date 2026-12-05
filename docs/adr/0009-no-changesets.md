# ADR 0009: No changesets

**Date**: 2026-12-05\
**Status**: Accepted

## Context

secondbench is a hosted app. No one installs it as a package, so no consumer reads a changelog or a
version number.

## Decision

secondbench uses no changesets and no release versions. A merge to `main` is the release.

## Consequences

### Positive

- No changeset file per PR.

### Negative

- No generated changelog for users.

## Alternatives considered

### Changesets as in published stomme packages

Rejected because nothing is published.
