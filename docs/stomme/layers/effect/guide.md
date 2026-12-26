# Effect guide

Apply these rules with the [TypeScript coding guide](../../languages/typescript/guide.md) to every
package whose source imports `effect` or an `effect/*` module. Other packages keep the default
mechanisms. Each rule starts with its ID in the [rules table](../../shared/rules.md).

In a package whose source imports `effect` or an `effect/*` module, these rules replace the
[default mechanisms](../../languages/typescript/guide.md#default-mechanisms-for-packages-that-do-not-import-effect),
while keeping the principles of [ADR 0027](../../shared/adr/0027-name-outcomes-in-types.md), [ADR 0029](../../shared/adr/0029-fail-where-bugs-happen.md), [ADR 0030](../../shared/adr/0030-parse-once.md), and [ADR 0031](../../shared/adr/0031-narrow-side-effects.md). See
[ADR 0037](../../shared/adr/0037-effect-errors-and-services.md) and
[ADR 0038](../../shared/adr/0038-effect-tsgo.md) for the reasons.

<!-- ocr:skip:start -->
Read the version-matched agent docs in `node_modules/effect/AGENTS.md` and
`node_modules/effect/ai-docs/`, not web docs. When they differ from this guide, follow this guide.
For example, `effect-test-run` forbids shared `layer()` blocks and whole-service `layerTest` fakes.

## Version and diagnostics

- `effect-pin`: Pin `effect` and every `@effect/*` package that releases with it to one exact
  version. Upgrade them together. Treat every upgrade, including minor releases, as breaking. APIs
  marked `@stability unstable`, such as `FileSystem`, may break in minor versions.
- `effect-diagnostics`: Typecheck each Effect package with `effect-tsgo tsc --noEmit` from
  `@effect/tsgo`.
  - Enable `@effect/language-service` in `tsconfig.json`. Turn `unstableApiUsage` off because
    version pins handle unstable APIs. Set `ignoreEffectSuggestionsInTscExitCode: false` so
    suggestions fail CI. Leave `ignoreEffectErrorsInTscExitCode` and
    `ignoreEffectWarningsInTscExitCode` unset or `false`, so errors and warnings fail too.
  - Set these diagnostics to `error`: `preferSchemaTaggedError`, `processEnv`, `globalConsole`,
    `globalDate`, `globalFetch`, `globalRandom`, `globalTimers`, and the `InEffect` form of each
    `global` and `processEnv` diagnostic. They are off by default, and `stomme init` sets them.
  - Pin `@effect/tsgo` to an exact version. Upgrade `typescript` only to a version the pinned
    `@effect/tsgo` ships, or `effect-tsgo tsc` silently falls back to an older compiler.
  - Configure editors to run `effect-tsgo tsc --lsp` as the only TypeScript language server.
  - In multi-package workspaces, also install `@effect/tsgo` and `typescript` at the root at the
    same pins so editors use the pinned compiler.
<!-- ocr:skip:end -->

## Where Effect applies

- `effect-pure-code`: Keep domain calculations as plain functions that return plain values and run
  without an Effect runtime.
- `effect-signature`: Return an `Effect` from every function that performs I/O or returns a
  failure a caller branches on. Write the full return type of every exported function that returns
  an `Effect`.
  - Define generator functions with `Effect.fn("name")`, named after the function, so each call
    carries a named span and stack frame. They return `Effect.fn.Return<Value, Error, Services>`.
  - When a pipe step passed to `Effect.fn`, such as `Effect.catchTag`, changes the success or error
    type, annotate the exported constant with its function type instead.
  - Annotate non-generator Effect functions with `Effect.Effect<Value, Error, Services>`.
  - Pass pipe steps to `Effect.fn` after the generator argument. Each step receives the previous
    result and original arguments. Wrap steps that accept extra arguments as
    `(effect) => step(effect)`.
  - Use `Effect.gen` only inline.
- `effect-run-edge`: Run an `Effect` only in an entry point or an individual test. Other
  Effect-producing code returns the `Effect` instead of running it.
  - Run a process entry point with the platform's `runMain`, such as `NodeRuntime.runMain`.
  - Browser entry points may use `Effect.runFork` if they own the fiber's lifetime and report
    unhandled failures.
  - Frameworks calling Effect code run through a `ManagedRuntime` that their adapter creates and
    disposes.
  - Never call `Effect.runSync` at module load time in test support. Return setup Effects and run
    them inside each test.

## Errors

- `effect-tagged-error`: Define each failure a caller branches on as its own `Schema.TaggedError`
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
  - Define project services as `Context.Service` classes with an identifier naming the package and
    path, such as `"myapp/db/Database"`. Put the live implementation in `static readonly layer`.
  - When a separate adapter module implements a service's port, that adapter may define and export
    the live layer.
- `effect-provide-entry`: The entry point provides all layers once. A framework layer that requires
  `effect` may replace this rule in the `ui` and `app` roles.

<!-- ocr:skip:start -->
## Tests

- `effect-test-run`: Run Effect tests with `it.effect` from `@effect/vitest` and assert inside the
  Effect.
  - Import `it` under its own name and call `it.effect` or `it.live` directly. The `vitest` preset
    recognizes only those names as test blocks.
  - Use `it.live` only when a test needs the real clock or `Console`. Use `it.effect.prop` with
    schemas for property tests.
  - Provide layers per test with `Effect.provide`, or build them inside the test scope with
    `Layer.build`. A group of tests may use `layer(services, { buildPerTest: true })` instead. Call
    the returned function right away with an inline callback whose parameter is `it`. Call its tests
    on that `it`, not through a copy or a helper, so the linter sees each focused and skipped test.
    Never share a layer between tests, so never use `layer()` without `buildPerTest: true`, not even
    around a per-test block.
  - File tests use the real platform layer and follow [the testing guide](../../shared/testing.md).
    Fake only operations the real boundary cannot produce, using `Effect.updateService`.
  - Enable the `vitest` preset from `@sqve/stomme-style` so focused and skipped Effect tests fail
    linting.
<!-- ocr:skip:end -->
