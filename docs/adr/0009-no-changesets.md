# ADR 0009: Use no changesets or release versions

**Date**: 2026-12-05\
**Status**: Accepted

## Context

secondbench is a hosted app. No one installs it as a package, so no one reads a changelog or a
version number.

## Decision

secondbench uses no changesets and no release versions. A merge to `main` is the release.

## Consequences

PRs need no changeset file. Users get no generated changelog.

## Alternatives considered

Changesets, as in published stomme packages, only help when something is published.
