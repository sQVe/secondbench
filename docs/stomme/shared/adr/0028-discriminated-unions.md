# ADR 0028: Return outcomes as discriminated unions by default

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Under [ADR 0027](./0027-name-outcomes-in-types.md), a function's type names each outcome a caller
branches on. Plain TypeScript has no built-in result type, so a package that uses no effect library
needs one way to do that.

## Decision

By default, a function returns a discriminated union of the outcomes a caller branches on, and
throws for failures that no caller tells apart. A selected layer may replace this default, as
[ADR 0026](./0026-layer-default-mechanisms.md) allows. The
[TypeScript guide](../../languages/typescript/guide.md#default-mechanisms-for-packages-that-do-not-import-effect)
holds the default mechanism.

## Consequences

A union names each outcome in the type and needs no library. A caller that tells outcomes apart
writes a branch for each one.

## Alternatives considered

If a function throws for every failure, its signature hides which outcomes a caller must expect.

A shared `Result` type for TypeScript code would need a migration. A discriminated union already
names each outcome, so that migration would touch working code with no gain for callers.
