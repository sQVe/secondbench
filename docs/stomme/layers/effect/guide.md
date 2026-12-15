# Effect guide

Apply these rules with the [TypeScript coding guide](../../languages/typescript/guide.md) to every
package whose source imports `effect` or an `effect/*` module. Other packages keep the default
mechanisms. Each rule starts with its ID in the [rules table](../../shared/rules.md).

These rules replace the default mechanisms of
[ADR 0005](../../shared/adr/0005-results-and-parse-once.md) and
[ADR 0006](../../shared/adr/0006-side-effect-records.md), while keeping their principles. See
[ADR 0012](../../shared/adr/0012-effect-mechanism.md) for the reasons.

Read the version-matched agent docs shipped inside `node_modules/effect/AGENTS.md` and
`node_modules/effect/ai-docs/` rather than web docs. Where they differ from this guide, this guide
wins (for example, `effect-test-run` forbids `layer()` and whole-service `layerTest` fakes).

## Version and diagnostics

- `effect-pin`: Pin `effect` and every `@effect/*` package that releases with it to one exact
  version, and upgrade them together. Treat every upgrade (including minor releases) as breaking,
  because APIs marked `@stability unstable` such as `FileSystem` may break in minor versions.
- `effect-diagnostics`: Typecheck each Effect package with `effect-tsgo tsc --noEmit` from
  `@effect/tsgo`.
  - Enable `@effect/language-service` in `tsconfig.json` with `unstableApiUsage` off (version pins
    handle unstable APIs) and `ignoreEffectSuggestionsInTscExitCode: false` so suggestions fail CI.
  - Pin `@effect/tsgo` to an exact version. Upgrade `typescript` only to a version the pinned
    `@effect/tsgo` ships, or `effect-tsgo tsc` silently falls back to an older compiler.
  - Configure editors to run `effect-tsgo tsc --lsp` as the only TypeScript language server.
  - In multi-package workspaces, also install `@effect/tsgo` and `typescript` at the workspace root
    at the same pins so editors use the pinned compiler.

## Where Effect applies

- `effect-pure-code`: Keep domain calculations as plain functions that return plain values and run
  without an Effect runtime.
- `effect-signature`: Write out the full return type of every exported function that returns an
  `Effect`.
  - Define generator functions with `Effect.fn("name")`, named after the function, returning
    `Effect.fn.Return<Value, Error, Services>`.
  - When a pipe step passed to `Effect.fn` changes the success or error type (such as
    `Effect.catchTag`), annotate the exported constant with its function type instead.
  - Annotate non-generator Effect functions with `Effect.Effect<Value, Error, Services>`.
  - Pass pipe steps after the generator argument to `Effect.fn`. Each step receives the previous
    result and original arguments; wrap steps that accept extra arguments as
    `(effect) => step(effect)`.
  - Use `Effect.gen` only inline.
- `effect-run-edge`: Run an `Effect` only in an entry point or an individual test. Other
  Effect-producing code returns the `Effect` instead of running it.
  - Run a process entry with the platform's `runMain` (such as `NodeRuntime.runMain`).
  - Browser entry points may use `Effect.runFork`, owning the fiber's lifetime and reporting
    unhandled failures.
  - Frameworks calling Effect code run through a `ManagedRuntime` created and disposed by their
    adapter.
  - Never call `Effect.runSync` at module load time in test support; return setup Effects and run
    them inside each test.

## Errors

- `effect-tagged-error`: Make every failure a caller branches on its own `Schema.TaggedError`
  class in the error channel so it can cross serialization boundaries.
  - Use `Schema.Defect()` for a field that stores an unknown cause.
  - Keep failed platform operations as the platform's own error unless a caller branches on a
    wrapped condition.
- `effect-defect`: Throw a bug where it happens or call `Effect.die`. Never put a bug in the error
  channel.
- `effect-schema-boundary`: Parse untrusted data once at entry, using Effect Schema by default.
  - Synchronous Schema decoders may return plain values.
  - Binary frame boundaries may use a checked decoder that reports invalid frames as a
    `Schema.TaggedError` in the error channel.

## Services

- `effect-service`: Pass every side effect as a service yielded where used.
  - Use Effect's built-in services when available: `FileSystem` for files, `Clock` and `DateTime`
    for time, `Config` (with `Config.Redacted` for secrets) for environment variables, `Effect.log`
    for diagnostics, and `Console` for program output.
  - Code outside a layer must not import I/O modules (`node:fs`, etc.) or read globals (`Date.now`,
    `process.env`).
  - Define project services as `Context.Service` classes whose identifier names the package and
    path (such as `"myapp/db/Database"`), with the live implementation in `static readonly layer`.
  - When a service declares a port implemented by a separate adapter module, that adapter may
    define and export the live layer.
- `effect-provide-entry`: The entry point provides all layers once. A layer that requires `effect`
  may replace this rule in the `ui` and `app` roles.

## Tests

- `effect-test-run`: Run Effect tests with `it.effect` from `@effect/vitest` and assert inside the
  Effect.
  - Import `it` under its own name and call `it.effect` or `it.live` directly, because the `vitest`
    preset recognizes only those names as test blocks.
  - Use `it.live` only when a test needs the real clock or `Console`, and `it.effect.prop` with
    schemas for property tests.
  - Provide layers per test with `Effect.provide`, or build them inside the test scope with
    `Layer.build`. Never share layers across a suite with `layer()`.
  - File tests use the real platform layer and follow
    [ADR 0007](../../shared/adr/0007-test-placement-and-fakes.md). Fake only operations the real
    boundary cannot produce, using `Effect.updateService`.
  - Enable the `vitest` preset from `@sqve/stomme-style` so focused and skipped Effect tests fail
    linting.
