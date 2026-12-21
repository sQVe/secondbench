# ADR 0038: Check Effect code with `effect-tsgo`

**Date**: 2026-12-18\
**Status**: Accepted

## Context

This ADR applies only when a project selects the `effect` layer and a package's source imports
`effect` or an `effect/*` module.

Plain `tsc` accepts Effect-specific mistakes, such as an Effect that never runs or an incomplete
signature.

## Decision

Typecheck Effect packages with `effect-tsgo` (`@effect/tsgo`). Its errors, warnings, and suggestions
all fail the check. The `effect` layer's guide holds the setup.

## Consequences

The check catches Effect-specific mistakes before a merge. `@effect/tsgo` must support a TypeScript
version before a project can upgrade to it. A new `@effect/tsgo` version may add suggestions that
fail the check until the code follows them.

## Alternatives considered

Showing Effect diagnostics only in the editor, with plain `tsc` in the check, does not block changes
with Effect mistakes.
