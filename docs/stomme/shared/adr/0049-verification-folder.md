# ADR 0049: Group journeys and laws under `verification/`

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Contributors need a predictable place to find what a project promises and how to check it. Projects
that invent their own places make every agent search for it.

## Decision

Keep setup, the journey index, evidence instructions, and cleanup in `verification/README.md`. Add
`verification/journeys/` and `verification/laws/` when each gets its first entry. Unit tests stay
beside their owner. Once `verification/` exists, `stomme check` requires its index. The
[verification guide](../verification.md#what-the-project-owns) holds the rules.

## Consequences

An agent finds a project's journeys and laws in the same place in every project. A project that has
not adopted the folder keeps passing the check until it adds the folder, and new projects start with
the index.

## Alternatives considered

Moving every test into one tree would separate unit tests from the code they explain. Requiring the
index in every project would fail each existing project on its next update until someone wrote it.
