# ADR 0032: Run the full check before each commit

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Agents work here under several harnesses. A check that lives in one harness does not run for the
others, and CI reports a broken commit only after a push.

## Decision

Git pre-commit and pre-merge-commit hooks run `pnpm run check` through `mise exec` on a clean copy
of the staged files, after a frozen install. `pnpm install` installs the hooks through the `prepare`
script.

## Consequences

Unstaged edits and ignored files cannot hide a broken commit. Each commit waits for a fresh install,
the engine build, the tests and the app build. CI still runs the check, because contributors can
bypass local hooks.

## Alternatives considered

Checking only staged files with a fast subset skips the type check and tests. A harness hook covers
one harness only.
