# ADR 0037: Use Effect for errors and services under the `effect` layer

**Date**: 2026-12-18\
**Status**: Accepted

## Context

This ADR applies only when a project selects the `effect` layer and a package's source imports
`effect` or an `effect/*` module.

Effect carries typed failures in an error channel and provides side effects as services through
layers. It meets the principles of the shared rules, but not their default mechanisms. An Effect
`Layer` is a service container, which the default forbids. Code that used Effect and kept the
defaults would have two error styles and two ways to pass side effects. A project can also mix
packages that use Effect with packages that do not.

## Decision

The `effect` layer replaces the default mechanisms of [ADR 0028](./0028-discriminated-unions.md) and
[ADR 0033](./0033-records-of-functions.md) with Effect, in those packages. Code that performs I/O or
returns a failure a caller branches on returns an `Effect`. Generator functions use `Effect.fn`, so
each call carries a named span and stack frame. Domain calculations stay plain functions, so core
logic is testable without an Effect runtime. Failures a caller branches on use `Schema.TaggedError`.
Failed platform operations follow the platform-error rule in the `effect` layer's guide instead.
`Schema.TaggedError` lets errors cross serialization boundaries such as HTTP APIs and RPCs without a
second schema. Tests that run Effects use `@effect/vitest`. It gives each test its own scope and
property tests from schemas. It also gives each test a test clock unless the test runs live. The
`effect` layer's guide holds the rules.

## Consequences

A signature shows a function's typed failures and required services, and the compiler checks both.
File access, processes, and the clock come from one library. A reader must know generators and
Effect's three type parameters. Effect is a large dependency, and its major versions rename APIs. A
project with Effect and plain packages follows two mechanisms, one per package.

## Alternatives considered

Effect with records of functions would wrap Effect's file system, process, and clock, which are
already services. The services type would no longer list a function's effects.

`Data.TaggedError` cannot be encoded, so an error that crosses a boundary needs a second schema. A
project error class around each platform error tells no caller anything new, because the platform
error names the operation and the path.

Using plain Vitest with one shared helper rebuilds what `@effect/vitest` already provides. A layer
shared by a suite leaks state between tests, but `layer()` with `buildPerTest: true` does not, so
the guide allows it.

Applying the layer to the whole project would make packages that do plain I/O break every Effect
rule.
