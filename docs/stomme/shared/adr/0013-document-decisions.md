# ADR 0013: Document decisions, not features

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Feature pages restate what code and tests already decide, such as limits, key bindings, and command
behavior. Each feature change then needs two edits, and the prose drifts from the code.

Code shows what a feature does, but not always why it was designed that way. A project needs one
place for those reasons.

## Decision

Projects document decisions, not features. ADRs record lasting reasons. Code and tests state
behavior. The [documentation guide](../documentation.md#where-content-lives) holds the rules for
where content lives.

## Consequences

There are fewer descriptions of behavior to keep in sync with code. A reader gets no feature guide
and must read the code and tests. A published package may keep a usage reference in its README,
because the README ships with the package. That reference repeats behavior and can drift, so a
reader checks code and tests for details not in that reference.

## Alternatives considered

A page per feature duplicates behavior that code defines, and it drifts as the code changes. A page
next to each feature sits closer to the code, but every feature change must still update prose that
repeats the code.
