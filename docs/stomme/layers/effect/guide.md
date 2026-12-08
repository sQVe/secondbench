# Effect guide

Apply these rules with the [TypeScript coding guide](../../languages/typescript/guide.md) to every
package whose source imports `effect` or an `effect/*` module. Other packages of the project keep
the default mechanisms. Each rule starts with its ID in the [rules table](../../shared/rules.md).

These rules replace the default mechanism of
[ADR 0005](../../shared/adr/0005-results-and-parse-once.md) and of
[ADR 0006](../../shared/adr/0006-side-effect-records.md). The principles of both ADRs still apply.
[ADR 0012](../../shared/adr/0012-effect-mechanism.md) gives the reasons.

The `effect` package ships its own docs for agents: `node_modules/effect/AGENTS.md` and the examples
in `node_modules/effect/ai-docs/`. Read them at the version the project pins, not on the web. Where
they differ from this guide, this guide wins. They share a layer across a suite with `layer()` and
fake whole services with `layerTest`, which `effect-test-run` replaces.

## Version

- `effect-pin`: Pin `effect` and every `@effect/*` package that releases with it to one exact
  version, and change them together. Treat every Effect upgrade, a minor one too, as a breaking
  upgrade: an API marked `@stability unstable`, such as `FileSystem`, may break in a minor
  release.
- `effect-diagnostics`: Type-check each Effect package with `effect-tsgo tsc` from `@effect/tsgo`,
  in the project's check. Turn on the plugin `@effect/language-service` in `tsconfig.json` with
  `unstableApiUsage` off, because `effect-pin` already decides when an unstable API changes. Set
  `ignoreEffectSuggestionsInTscExitCode` to `false`, so a suggestion fails the check too. Pin
  `@effect/tsgo` exactly. Upgrade `typescript` only to a version that the pinned `@effect/tsgo`
  ships, because `effect-tsgo tsc` otherwise checks with an older compiler without saying so. The
  layer's starter sets the `typecheck` script to `effect-tsgo tsc --noEmit`, so the check
  type-checks once. Set the editor to start `effect-tsgo tsc --lsp` as its only TypeScript language
  server, so it shows the same diagnostics. In a workspace with several packages, also install
  `@effect/tsgo` and `typescript` at the workspace root, at the packages' pins, because the editor
  starts the server there and it falls back to its own compiler when no `typescript` is installed.

## Where Effect applies

- `effect-pure-code`: Keep domain calculations as plain functions that return plain values and run
  without an Effect runtime. A synchronous decoder at a boundary may use `Schema` and return a plain
  value.
- `effect-signature`: Write out the full type of an exported function that returns an `Effect`.
  Define a function whose body is a generator with `Effect.fn("name")`, named after the function,
  and give the generator an `Effect.fn.Return<Value, Error, Services>` return type. When a step
  passed to `Effect.fn` changes the success or error type, such as `Effect.catchTag` that removes an
  error, annotate the exported constant with the function type instead. Annotate any other function
  with `Effect.Effect<Value, Error, Services>`. Use `Effect.gen` only inline, never as the whole
  body of a function.
- `effect-run-edge`: Run an `Effect` only in an entry point or a test. Other code returns it. A
  process entry runs it with `runMain` from the platform package, such as `NodeRuntime.runMain`. A
  framework that calls Effect code runs it through a `ManagedRuntime` that the framework's adapter
  creates and disposes.

## Errors

- `effect-tagged-error`: Make a failure that a caller branches on its own `Schema.TaggedError`
  class in the error channel, so it can be encoded where it crosses a boundary. A field that holds
  an unknown cause uses `Schema.Defect()`. Keep a failed platform operation as the platform's own
  error, unless a caller branches on the wrapped condition.
- `effect-defect`: Throw a bug where it happens, or use `Effect.die`. A bug never goes in the error
  channel.
- `effect-schema-boundary`: Parse untrusted data once with Effect Schema, where it enters.

## Services

- `effect-service`: A side effect reaches code as a service that the code yields where it uses it.
  Use Effect's own service when one exists: `FileSystem` for files, `Clock` and `DateTime` for time,
  `Config` for the environment, with `Config.Redacted` for secrets, `Effect.log` for diagnostics,
  and `Console` for program output. Code outside a layer imports no I/O module, such as `node:fs`,
  and reads neither the time nor the environment from a global, such as `Date.now` or `process.env`.
  Define a project service as a `Context.Service` class whose identifier names its package and path,
  such as `"myapp/db/Database"`, with its implementation in `static readonly layer`.
- `effect-provide-entry`: The entry point provides the layers, once. A layer that requires `effect`
  may replace this rule in the `ui` and `app` roles.

## Tests

- `effect-test-run`: Write a test that runs an `Effect` with `it.effect` from `@effect/vitest`, and
  assert inside the Effect. Import `it` under its own name and call `it.effect` and `it.live` on it,
  because the `vitest` preset knows only those names as tests. Use `it.live` only when the test
  needs the real clock or the real `Console`, and `it.effect.prop` with schemas for a property test.
  Provide the layers in each test with `Effect.provide`, never with `layer()`. A test that touches
  files uses a scoped temporary directory and the real platform layer. A test fakes only the service
  operation the real boundary cannot produce, with `Effect.updateService`. Add the `vitest` preset
  of `@sqve/stomme-style`, which treats `it.effect` as a test and bans its focused and skipped
  forms.
