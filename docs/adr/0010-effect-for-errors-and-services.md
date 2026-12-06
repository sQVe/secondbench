# ADR 0010: Effect 4 for errors and services

**Date**: 2026-12-06\
**Status**: Accepted\
**Related**: [Shared ADR 0005 (Typed results, throws for bugs, and parsing once)](../stomme/shared/adr/0005-results-and-parse-once.md),
[Shared ADR 0006 (Side effects as records of functions)](../stomme/shared/adr/0006-side-effect-records.md),
[ADR 0008 (Effect UI and three.js)](./0008-effect-ui-and-threejs-views.md)

## Context

secondbench uses the Effect ecosystem across the browser, the server and the CLI: Effect UI for the
views, Effect RPC between browser and server, Effect Schema at every boundary, and Effect CLI for
the owner tools. Effect carries typed errors in an error channel and provides side effects as
services through Layers.

Shared ADR 0005 answers errors with discriminated unions and throws. Shared ADR 0006 passes side
effects as records of functions and forbids service containers. A Layer is a service container, so
Effect code cannot follow shared ADR 0006, and code that followed both styles would have two ways to
fail and two ways to pass an effect. stomme does not yet support Effect projects.

## Decision

secondbench uses Effect 4 for failures and side effects. For this repository, this ADR replaces
shared ADRs 0005 and 0006 until stomme supports Effect projects; then this ADR is retired.

### Version

- `effect` and every `@effect/*` package are pinned to one exact version and change together.
- A new major version needs an edit of this ADR.

### Errors

- A failure a caller branches on is a tagged error class in the error channel, one class per
  condition.
- A bug is a defect: throw where it happens, or use `Effect.die`. A bug never goes in the error
  channel.
- Parse untrusted data once, where it enters, with Effect Schema, and pass trusted types inward.
  Browser and server share one Schema per message.

### Services

- A side effect reaches code as an Effect service. Use Effect's own service when it has one.
- Pure code stays plain functions that do not run effects.
- The entry points provide the platform Layers. A component may provide its own domain Layers.

### Tests

- Shared ADR 0007 still sets where tests live and what they may fake. Where it names records of
  functions, use a Layer.
- Tests may use `@effect/vitest`.

## Consequences

### Positive

- A signature shows a function's failures and its side effects, and the compiler checks both.
- One Schema per message serves the browser, the server and the CLI.

### Negative

- secondbench follows different error and side-effect rules than other stomme projects.
- Some shared style rules clash with Effect conventions, such as PascalCase Schema and component
  names, so the code uses camelCase names instead.
- A reader must know generators and Effect's type parameters to follow I/O code.
- The exact pins must move together on every Effect update.

## Alternatives considered

### Follow shared ADRs 0005 and 0006 without Effect

Rejected because the owner chose the Effect ecosystem, and Effect UI and Effect RPC already express
errors and services the Effect way.

### Wait for stomme to support Effect projects

Rejected because the first slice needs the rules now. This ADR is retired when stomme's support
lands.
