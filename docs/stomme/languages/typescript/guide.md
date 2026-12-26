# TypeScript coding guide

Apply these rules with the [general coding guide](../../shared/coding.md) to every TypeScript file,
tests included.

## Types

Follow [Handle failures](../../shared/coding.md#handle-failures) for results and errors, and
[Write straightforward code](../../shared/coding.md#write-straightforward-code) for parsing.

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

<!-- ocr:skip:start -->
## Test placement

A unit test sits beside its owner as `<owner>.test.ts` or `<owner><Behavior>.test.ts`, following the
[testing guide](../../shared/testing.md#placement-and-names).

A layer guide may narrow this rule.
<!-- ocr:skip:end -->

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
