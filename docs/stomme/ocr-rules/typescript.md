Apply stomme's coding guides below. Each guide starts with its repository path. Resolve relative links from docs/stomme/ocr-rules/, and read linked files with file_read.

File: docs/stomme/shared/coding.md

# Coding guide

Apply these rules to every file you write or edit, tests included. Language guides refine these
rules for their language. Follow explicit user instructions and repository conventions over these
defaults.

## Write straightforward code

- Before writing code, ask whether it needs to exist. Skip work for a need nobody has shown.
- Prefer deleting code over adding it.
- Use descriptive names. No abbreviations, even idiomatic: `getUserByIdentifier` not `getUsr`, and
  no `btn`, `cb`, or `errMsg`.
- Search for an existing helper before writing one. Reuse or extend it when it does the same job.
- Use the standard library or an installed dependency before adding one.
- Fix a bug once at its root cause, in the function all callers share, not only the caller the
  report names.
- Parse untrusted values once at the boundary, check their meaning there, and pass trusted types
  inward. Follow
  [Handle failures](#handle-failures) for results.
- Reject invalid states at system entry and report the error there.
- Check each reason to reject in its own guard, with its own error message.

## Handle failures

- A function's type names each outcome a caller branches on. A test that tells failures apart
  counts as a branching caller.
- Turn an error into user text once, at the boundary that shows it.
- Fail where a bug happens. Never report one as an outcome a caller branches on.
- Run checks for impossible states in every build. Never use them to check input.
- Run outside tools with argument lists, never through a shell string. A shell string mixes data
  with syntax, so an argument can change the command.

## Drop backwards compatibility by default

Follow the [compatibility guide](../shared/compatibility.md) for saved formats.

- On an interface change, update its callers in the repository and delete the old path. The rule
  covers the interface the change touches.
- Do not keep deprecated aliases, optional parameters for the old call shape, branches for old
  config keys, or re-exports of moved symbols.
- Ask before choosing when something outside the repository may use the old surface: a published
  package, API, or CLI, a user config file, or data an earlier version saved. A repository package
  with outside users still counts as published.
- Follow a project decision that already settles compatibility, such as the
  [saved-format rules](../shared/compatibility.md#version-each-saved-format), without asking.
- If deleting the old path is outside the task, say so instead of keeping both.

## Keep functions small

Follow [ADR 0042](../shared/adr/0042-review-signals.md) for size limits and review signals.

- One function, one job. Split anything that does two.
- Review test files over 1,000 lines and other files over 500 lines.
- `stomme check` adds up the lines over 800 in production TypeScript files, and over 1,000 in tests
  and other TypeScript files. It fails when a change raises that total against the target branch. An
  old large file passes until it grows. Moving or splitting it passes too.
- When the check fails, split the file by responsibility. When a split would make it harder to
  follow, list it in `stomme.toml` with a line count and a reason:

  ```toml
  [[large_files]]
  path = "src/ui/viewport.ts"
  lines = 1200
  reason = "One scroll state machine"
  ```

  The count is that file's own limit. A file split off from a listed file gets the shared limit, so
  a new file over it fails. When a change removes a listed file or brings it back under the shared
  limit, remove the entry in the same change. The check does not report an entry that was never
  needed.
- Review functions over 60 lines or with more than 4 parameters.
- Keep related control flow and state together when splitting hurts traceability.
- Do not add inheritance or parameter objects, or split an exhaustive `switch`, only to meet a size
  threshold.
- Extract a phase or callback when its name and boundary make the caller clearer.
- Define a helper before the function that uses it. Do not define one between unrelated steps.
- When a linter flags complexity, simplify the code. The [weakened-test ratchet](../shared/ratchet.md)
  rejects new lint and type-check suppressions.

## Separate logical steps

- Separate logical steps in every function with one blank line, never two.

## Keep conditions short

- Join at most 3 checks in one condition. Move the rest into named booleans or predicates, one per
  idea: `escapesRepository(file)` not `file === '..' || file.startsWith('../')`.
- Do not mix "and" with "or" in one condition. Name the inner group first.
- When a condition appears twice, replace both with one named predicate.

## Keep statements readable

- Give each statement one job. Split a line that computes a value and decides what to do with it.
- Assign call chains and ternaries to named variables before using them in arguments, conditions,
  templates, or literals. A chain that builds a view tree with a builder that a layer names may stay
  inline as an argument.
- Spread a ternary only for an optional property: `...(model === undefined ? {} : { model })`.
- Build lists with optional items step by step: `push` each in its own `if`, or spread a helper
  returning `[]` when absent.

## Comment only what the code cannot say

- Default to no comment or doc comment. Add one only when a reader would otherwise make a wrong
  change: a constraint, invariant, workaround, or surprising behavior the code cannot show.
- State the rule itself. Never cite an ADR, ticket, PR, or review, and never describe code history.
- Never state a cause or measurement you have not checked in this session, even if a ticket says it.
- Never restate the name, type, or signature below the comment.
- Match the file's comment density and style.
- Keep required documentation and tool directives. Delete commented-out code and temporary notes.

## Write tests that can fail

Follow the [testing guide](../shared/testing.md) for test placement and fakes, and
[Narrow effects](../shared/structure.md#narrow-effects) for side effects.

- Make each test check one observable behavior: an output, a state change, or an error. If you
  cannot say what breaks for the caller, do not write it.
- When code must refuse, assert the error and that nothing else changed.
- Do not assert inside a fake or callback when production code may catch its errors. Record the
  value and assert after the call.
- Before refactoring, reuse existing coverage or add a characterization test of observable behavior
  that passes before and after. Do not force a failing test. For a rename, also check strings,
  docs, and serialized names.
- Never add, change or remove a law in `verification/laws/` or `tests/laws/` without the owner's approval.

## Decide when a module gets a property test

A property test generates inputs or call orders and checks one rule against each.

- Write a property test for a module when one of these triggers holds:
  - Its output depends on state from earlier calls, such as dedupe, retry, cancellation, ownership,
    or queues.
  - Event order caused a bug in it.
  - One of its functions has a law: a round trip, idempotence, or agreement with a simpler oracle.
- When a trigger holds and you write no property test, state in one PR line why examples are enough.
- When no trigger holds, the PR needs no such line.

File: docs/stomme/languages/typescript/guide.md

# TypeScript coding guide

Apply these rules with the [general coding guide](../shared/coding.md) to every TypeScript file,
tests included.

## Types

Follow [Handle failures](../shared/coding.md#handle-failures) for results and errors, and
[Write straightforward code](../shared/coding.md#write-straightforward-code) for parsing.

- Model variants as a discriminated union, not a bag of optional fields or a second boolean
  that must stay in sync with the first.
- Use the simplest total type. Make a type stricter, such as `[T, ...T[]]`, only where the loose
  type forces a `!`, a cast, or a "should never happen" throw.
- Infer types from the repository's schema library, such as TypeBox `Static<typeof Schema>`, before
  writing a type guard by hand.
- A type guard must check every claim its type makes.
- Brand a non-identifier primitive only when a concrete signature shows a real risk of mixing
  values up.
- Validate every identifier at its boundary and pass the validated value inward. Give it its own
  type only when a concrete signature shows a real risk of mixing values up. Construct that type
  only through a validating function at the boundary.
- Use `satisfies` instead of `as` to check a literal without widening it.
- Let TypeScript infer return types for internal functions. Annotate a return type only when
  inference fails or you can name a caller that needs that type.

## Test placement

A unit test sits beside its owner as `<owner>.test.ts` or `<owner><Behavior>.test.ts`, following the
[testing guide](../shared/testing.md#placement-and-names).

A layer guide may narrow this rule.

## Default mechanisms for packages that do not import `effect`

These defaults apply when a package imports neither `effect` nor an `effect/*` module. When it
imports either, the `effect` layer's guide replaces them.

- Return a discriminated union of the outcomes a caller branches on.
- Throw for invalid input and failed operations no caller tells apart. Add an `Error` subclass only
  when production code catches that exact condition.
- Throw where a bug happens.
- Pass side effects to a module as a narrow record of functions. Each module declares its own record
  as an object type beside its code.
- An action that needs a lock, a file write, and the clock declares a record with those three
  functions and nothing else.
- The entry point builds the production functions. Tests pass fakes.
- Do not use service containers or interfaces with one implementation.

File: docs/stomme/layers/effect/guide.md

# Effect guide

Apply these rules with the [TypeScript coding guide](../languages/typescript/guide.md) to every
package whose source imports `effect` or an `effect/*` module. Other packages keep the default
mechanisms. Each rule starts with its ID in the [rules table](../shared/rules.md).

In a package whose source imports `effect` or an `effect/*` module, these rules replace the
[default mechanisms](../languages/typescript/guide.md#default-mechanisms-for-packages-that-do-not-import-effect),
while keeping the principles of [ADR 0027](../shared/adr/0027-name-outcomes-in-types.md), [ADR 0029](../shared/adr/0029-fail-where-bugs-happen.md), [ADR 0030](../shared/adr/0030-parse-once.md), and [ADR 0031](../shared/adr/0031-narrow-side-effects.md). See
[ADR 0037](../shared/adr/0037-effect-errors-and-services.md) and
[ADR 0038](../shared/adr/0038-effect-tsgo.md) for the reasons.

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
  - File tests use the real platform layer and follow [the testing guide](../shared/testing.md).
    Fake only operations the real boundary cannot produce, using `Effect.updateService`.
  - Enable the `vitest` preset from `@sqve/stomme-style` so focused and skipped Effect tests fail
    linting.

Read each topic guide below with file_read when the change under review matches its condition:

- Read [the structure guide](../shared/structure.md) when you add, move, or name code, add an import between modules, or edit the module table.
- Read [the documentation guide](../shared/documentation.md) when you add or change a document or an ADR.
- Read [the testing guide](../shared/testing.md) when you add, move, rename, or edit a test, fake, or fixture.
- Read [the stylesheet guide](../shared/stylesheet.md) when you add or edit CSS.
- Read [the ratchet guide](../shared/ratchet.md) for weakened tests and recorded violations.
- Read [the compatibility guide](../shared/compatibility.md) when a program saves a file and reads it back.
- Read [the verification guide](../shared/verification.md) when you add or change a journey or a law, or choose how to check a change.

If the file path starts with src/core/, apply: `core` holds the domain: its types, rules, and the I/O that every entry point shares. It depends on
no other role.

If the file path starts with src/ui/, apply: `ui` holds the project's views and UI state. It depends on `core` and
`kit`.

If the file path starts with src/kit/, apply: `kit` holds reusable UI building blocks with no domain logic, such as wrapped components. It
depends on no other role.

If the file path starts with src/app/, apply: `app` is the graphical entry point. It wires effects and owns the app's lifetime. It may depend
on every other role.

If the file path starts with src/cli/, apply: `cli` is the command line entry point. It depends on `core` and on no UI role.

Also apply the rules in the project's AGENTS.md and the decisions in docs/adr/ that cover the change. Read them with file_read.
