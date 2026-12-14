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
- Search for an existing helper before writing one. Reuse or extend it when it serves the same
  purpose.
- Use the standard library or an installed dependency before adding one.
- Fix a bug once at its root cause, in the function all callers share, not only the caller the
  report names.
- Parse untrusted values once at the boundary and pass trusted types inward. Follow
  [ADR 0005](../shared/adr/0005-results-and-parse-once.md) for results and parsing.
- Reject invalid states where they enter the system, and report the error there.
- Check each reason to reject in its own guard, with its own error message.

## Drop backwards compatibility by default

Follow [ADR 0008](../shared/adr/0008-backwards-compatibility.md) for compatibility and saved formats.

- On an interface change, update its callers in the repository and delete the old path.
- Do not keep deprecated aliases, optional parameters for the old call shape, branches for old
  config keys, or re-exports of moved symbols.
- Ask before choosing when something outside the repository may use the old surface: a published
  package, API, or CLI, a user config file, or data an earlier version saved.
- If deleting the old path is outside the task, say so instead of silently keeping both.

## Keep functions small

Follow [ADR 0009](../shared/adr/0009-advisory-review-signals.md) for size review signals.

- One function, one job. Split anything that does two.
- Review test files over 1,000 lines and other files over 500 lines.
- Review functions over 60 lines or with more than 4 parameters.
- Keep related control flow and state together when splitting hurts traceability.
- Do not add inheritance or parameter objects only to meet a size threshold.
- Extract a phase or callback when its name and boundary make the caller clearer.
- Declare a helper before the function that uses it. Do not define one in the middle of unrelated
  steps.
- When a linter flags complexity, simplify the code. The [weakened-test ratchet](../shared/ratchet.md)
  rejects new lint and type-check suppressions.

## Separate logical steps

- Separate the logical steps in every function with one blank line, never two.

## Keep conditions short

- Join at most 3 checks in one condition and move the rest into named booleans or predicates, one
  per idea: `escapesRepository(file)` not `file === '..' || file.startsWith('../')`.
- Do not mix "and" with "or" in one condition. Name the inner group first.
- When a condition appears twice, replace both with one named predicate.

## Keep statements readable

- Give each statement one job. Split a line that computes a value and also decides what to do with
  it.
- Assign call chains and ternaries to named variables before using them in arguments, conditions,
  templates, or literals. A chain that builds a view tree from a builder that a layer names may
  stay inline as an argument.
- Spread a ternary only for an optional property: `...(model === undefined ? {} : { model })`.
- Build lists with optional items step by step: `push` each in its own `if`, or spread a helper
  returning `[]` when absent.

## Comment only what the code cannot say

- Default to no comment or doc comment. Add one only when a reader would otherwise make a wrong
  change: a constraint, invariant, workaround, or surprising behavior the code cannot show.
- State the rule itself: never cite an ADR, ticket, PR, or review, and never describe the code's
  history.
- Never state a cause or measurement you have not checked in this session, even if a ticket says it.
- Never restate the name, type, or signature below the comment.
- Match the comment density and style already in the file.
- Keep required documentation and tool directives. Delete commented-out code and temporary notes.

## Write tests that can fail

Follow [ADR 0007](../shared/adr/0007-test-placement-and-fakes.md) for test placement and fakes, and
[ADR 0006](../shared/adr/0006-side-effect-records.md) for side effects.

- Make each test defend one observable behavior: an output, a state change, or an error. If you
  cannot say what breaks for the caller, do not write it.
- When code must refuse, assert the error and that nothing else changed.
- Do not assert inside a fake or callback whose errors the production code may catch. Record the
  value and assert after the call.
- Before refactoring, reuse existing coverage or add a characterization test of observable behavior
  that passes before and after. Do not force a failing test. For a rename, also check strings,
  docs, and serialized names.

## Decide when a module gets a property test

A property test generates inputs or call orders and checks one rule against each of them.

- Write a property test for a module when one of these triggers holds:
  - Its output depends on state from earlier calls, such as dedupe, retry, cancellation, ownership,
    or queues.
  - A bug in it was caused by event order.
  - One of its functions has a law: a round trip, idempotence, or agreement with a simpler oracle.
- When a trigger holds and you write no property test, state in one PR line why examples are enough.
- When no trigger holds, the PR needs no such line.

File: docs/stomme/languages/typescript/guide.md

# TypeScript coding guide

Apply these rules with the [general coding guide](../shared/coding.md) to every TypeScript file,
tests included.

## Types

Follow [ADR 0005](../shared/adr/0005-results-and-parse-once.md) for results, errors, and parsing.

- Model variants as a discriminated union, not as a bag of optional fields or a second boolean that
  must stay in sync with the first.
- Use the simplest total type. Make a type stricter, such as `[T, ...T[]]`, only where the loose
  type forces a `!`, a cast, or a "should never happen" throw.
- Infer types from the repository's schema library, such as TypeBox `Static<typeof Schema>`, before
  you write a type guard by hand.
- A type guard must check every claim its type makes.
- Brand a non-identifier primitive only when a concrete signature shows a real risk of mixing
  values up.
- Validate every identifier at its boundary and pass the validated value inward. Give it its own
  type only when a concrete signature shows a real risk of mixing values up. Construct that type
  only through a validating function at the boundary.
- Use `satisfies` instead of `as` to check a literal without widening it.
- Let TypeScript infer return types for internal functions. Annotate a return type only when
  inference fails or when you can point to a caller that needs the annotated type.

## Test placement

A unit test sits beside its owner as `<owner>.test.ts` or `<owner><Behavior>.test.ts`, following
[ADR 0007](../shared/adr/0007-test-placement-and-fakes.md).

A layer guide may narrow this rule.

File: docs/stomme/layers/effect/guide.md

# Effect guide

Apply these rules with the [TypeScript coding guide](../languages/typescript/guide.md) to every
package whose source imports `effect` or an `effect/*` module. Other packages keep the default
mechanisms. Each rule starts with its ID in the [rules table](../shared/rules.md).

These rules replace the default mechanisms of
[ADR 0005](../shared/adr/0005-results-and-parse-once.md) and
[ADR 0006](../shared/adr/0006-side-effect-records.md), while keeping their principles. See
[ADR 0012](../shared/adr/0012-effect-mechanism.md) for the reasons.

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
    [ADR 0007](../shared/adr/0007-test-placement-and-fakes.md). Fake only operations the real
    boundary cannot produce, using `Effect.updateService`.
  - Enable the `vitest` preset from `@sqve/stomme-style` so focused and skipped Effect tests fail
    linting.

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
