# ADR 0033: Use records of functions as the default effect mechanism

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Under [ADR 0031](./0031-narrow-side-effects.md), a module names only the side effects it uses. Plain
TypeScript needs one way to pass those effects in, so that tests can replace them without global
state.

## Decision

By default, a module receives its side effects as a narrow record of functions that it declares
beside its own code. The entry point builds the production functions, and tests pass fakes. A
selected layer may replace this default, as [ADR 0026](./0026-layer-default-mechanisms.md) allows.
The
[TypeScript guide](../../languages/typescript/guide.md#default-mechanisms-for-packages-that-do-not-import-effect)
holds the default mechanism.

## Consequences

Fakes record calls, so a test asserts after the action. Two consumers of the same effect declare
similar records, and the entry point wires every record by hand.

## Alternatives considered

When each effect has one production implementation, using adapter interfaces and a service container
by default adds an extra type with no other implementation to select.

Direct calls with a mocking library make tests depend on global state, and pure modules gain I/O.
