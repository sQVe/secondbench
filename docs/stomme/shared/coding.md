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

Follow the [compatibility guide](./compatibility.md) for saved formats.

- On an interface change, update its callers in the repository and delete the old path. The rule
  covers the interface the change touches.
- Do not keep deprecated aliases, optional parameters for the old call shape, branches for old
  config keys, or re-exports of moved symbols.
- Ask before choosing when something outside the repository may use the old surface: a published
  package, API, or CLI, a user config file, or data an earlier version saved. A repository package
  with outside users still counts as published.
- Follow a project decision that already settles compatibility, such as the
  [saved-format rules](./compatibility.md#version-each-saved-format), without asking.
- If deleting the old path is outside the task, say so instead of keeping both.

## Keep functions small

Follow [ADR 0042](./adr/0042-review-signals.md) for size limits and review signals.

- One function, one job. Split anything that does two.
- Review test files over 1,000 lines and other files over 500 lines.
- `stomme check` adds up the lines over 800 in production TypeScript files, and over 1,000 in tests
  and other TypeScript files. It fails when a change raises that total against the target branch. An
  old large file passes until it grows. Moving or splitting it passes too. <!-- ocr:skip -->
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
  needed. <!-- ocr:skip -->
- Review functions over 60 lines or with more than 4 parameters.
- Keep related control flow and state together when splitting hurts traceability.
- Do not add inheritance or parameter objects, or split an exhaustive `switch`, only to meet a size
  threshold.
- Extract a phase or callback when its name and boundary make the caller clearer.
- Define a helper before the function that uses it. Do not define one between unrelated steps.
- When a linter flags complexity, simplify the code. The [weakened-test ratchet](./ratchet.md)
  rejects new lint and type-check suppressions. <!-- ocr:skip -->

## Separate logical steps

- Separate logical steps in every function with one blank line, never two.

## Keep conditions short

- Join at most 3 checks in one condition. Move the rest into named booleans or predicates, one per
  idea: `escapesRepository(file)` not `file === '..' || file.startsWith('../')`. <!-- ocr:skip -->
- Do not mix "and" with "or" in one condition. Name the inner group first. <!-- ocr:skip -->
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

<!-- ocr:skip:start -->
## Write tests that can fail

Follow the [testing guide](./testing.md) for test placement and fakes, and
[Narrow effects](./structure.md#narrow-effects) for side effects.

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
<!-- ocr:skip:end -->
