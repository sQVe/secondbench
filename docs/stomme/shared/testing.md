# Testing guide

Apply these rules when you place, name, or write a test, a fake, or a fixture. The
[TypeScript guide](../languages/typescript/guide.md#test-placement) and the
[coding guide](./coding.md#write-tests-that-can-fail) hold the rules for every session.

## Placement and names

- A unit test sits beside its owner, as the
  [TypeScript guide](../languages/typescript/guide.md#test-placement) says.
- `<Behavior>` starts with an uppercase letter. If several single-file module rows in the test's
  folder match, the row with the longest file stem owns the test. A test whose name without
  `.test` is a source file belongs to that file instead.
- Tests that use several modules, or the program from the outside, live in `tests/`. Name them for
  their owner and behavior.
- Tests that run real outside processes or sessions are integration tests. Use the integration
  suffix, as in `report.integration.test.ts`, so they can run separately.
- Do not name a test file after a campaign or a test technique, such as a mutation round or a fake.
- Existing files that break a rule stay until cleanup work moves them.

## One home per behavior

- A decision table holds every case of one decision.
- An adapter test holds one case per outcome kind and its side effects.
- Test a shared module's behavior once, in that module, not again through its callers.

## Fakes and assertions

- Production code must not import test support. This is part of the project-local `fixture-import`
  rule.
- Fake the boundary, not the module: a child process, the file system, the clock, or an outside
  service. Replace only the effects a module uses. Pass fakes through the package's effect
  mechanism: the
  [default mechanisms](../languages/typescript/guide.md#default-mechanisms-for-packages-that-do-not-import-effect),
  or the `effect` layer's services in a package that imports `effect` or an `effect/*` module.
- Do not fake pure code, and do not add an interface only so a test can fake it.
- Assert outcomes. Read a list of calls only when the call is the behavior.
- Follow the [coding guide](./coding.md#write-tests-that-can-fail) when you assert a refusal or use
  a fake that may throw.

## Fixtures and support files

- A fixture used by one folder module lives in that module's `fixtures/`. A flat module uses the
  `fixtures/` folder beside its source file. For example, `report.ts` can use
  `fixtures/reportEmpty.json`. A fixture used by two modules or by `tests/` lives in `tests/`.
- Setup shared by two or more test files lives in one support module in `tests/`. Setup used by one
  test file stays in it. [Fakes and assertions](#fakes-and-assertions) holds the import rule for
  this support code.
- Tests can read immutable shipped data, including checked-in fixtures, in place. A test writes
  files only in a scoped temporary directory.
- When you change a record writer, keep frozen fixture files for each supported version. Tests read
  the previous and current fixtures and check that newer and malformed fixtures are skipped without
  hiding other records.
