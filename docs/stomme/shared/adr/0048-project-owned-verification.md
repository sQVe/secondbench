# ADR 0048: Keep verification guidance in the project

**Date**: 2026-12-21\
**Status**: Accepted

## Context

An agent or a new contributor needs to know which user goals a change can break and how to check
them. Shared rules cannot know a project's goals, and guidance kept outside the project drifts from
the code it describes.

## Decision

The project owns its verification guidance and scripts. Its index lists the user goals it covers,
what affects each one, and how to check it, including indirect effects through shared code. The
[verification guide](../verification.md#what-the-project-owns) holds the rules.

## Consequences

Anyone can find how to check a change from the project alone. The project maintains the index as its
behavior changes.

## Alternatives considered

Shared verification scripts would have to guess how each project launches and what its users do. A
list kept in a tool outside the project goes stale without anyone seeing it.
