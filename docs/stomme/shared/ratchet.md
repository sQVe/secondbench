# Ratchet guide

`stomme check` compares the working tree against the target branch and reports changes that
weaken tests under `weakened-test`. See [ADR 0045](./adr/0045-weakened-tests.md),
[ADR 0046](./adr/0046-deleted-tests-label.md), and
[ADR 0044](./adr/0044-merge-base-comparison.md) for the design reasons.

`stomme check` also reads recorded breaks from `[[violations]]` entries in `stomme.toml` and
compares them against the target branch. See [Recorded violations](#recorded-violations) and
[ADR 0043](./adr/0043-recorded-violations.md) for the design reasons.

## What the check reports

`stomme check` reports four forms of test weakening:

- Adding a test skip (`it.skip`, `test.skip`, `describe.skip`, `suite.skip`, `xit`, `xtest`,
  `xdescribe`, `.skip.each`, `@effect/vitest` `.skip` forms, or property test `.skip` forms such as
  `prop.skip`, `it.prop.skip`, `it.skip.prop`, and `it.effect.prop.skip`).
- Adding a todo (`it.todo`, `test.todo`, `describe.todo`, `suite.todo`, `@effect/vitest` `.todo`
  forms, or a chain such as `it.concurrent.todo`).
- Adding a lint, typecheck, or mutation-testing suppression (`eslint-disable`, `oxlint-disable`,
  `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `Stryker disable`).
- Deleting an existing test case.

The check matches added skips, todos, and suppressions by prefix on each trimmed added line. It
ignores text that only mentions a marker later on the line.

The check uses bounded text matching on added lines and test declarations in both trees, not a
framework-specific parser.

The check scans `.ts`, `.tsx`, `.mts`, and `.cts` files relative to the project folder. It skips
declaration files, hidden folders, and `node_modules`, `vendor`, `target`, `dist`, `fixtures`, and
`skeleton` folders.

## How a test case is identified

The check identifies each test case by its file path and quoted first-argument name. It matches
lines starting with standard test calls (`it`, `test`, `xit`, `xtest`, and `.skip`/`.only`
variants), `@effect/vitest` calls (`it.effect`, `it.live`, `it.scoped`, `it.scopedLive`, and
`.skip`/`.only` variants), or property test calls (`prop`, `it.prop`, `test.prop`, `it.effect.prop`,
`it.live.prop`, `it.scoped.prop`, `it.scopedLive.prop`, and `.skip`/`.only` variants). When the call
line ends at `(`, it reads the quoted name from the next line. It ignores computed names such as
`'case ' + suffix`.

Ordinary code can also call a function named `prop`. The check counts `prop` without `it` or `test`,
and forms such as `effect.prop`, only in a `.test` or `.spec` file or a file that names
`@effect/vitest`.

A base test case counts as deleted when no current case in the same file shares its name. One added
case with the same name elsewhere in the diff exempts one deleted case. Moving a test to another
file passes. Renaming a test counts as a deletion. The check reports a deleted case at its line in
the merge base.

Property tests and other tests count separately. Replacing one with the other counts as a deletion,
even when the name stays the same.

## Approving a deleted case

Outside a pull request, including in a pre-commit hook, `stomme check` prints a notice for each
deleted case. You can commit the change and open a pull request. Added skips, todos, suppressions,
and comparison errors still fail the check.

When a pull request removes a behavior and its tests, add the `stomme:deleted-tests` label to the
pull request. `stomme check` reads pull request labels from the GitHub event payload in
`GITHUB_EVENT_PATH` with no token or network call. With that label, the check ignores deleted-case
problems only. Without the label, deleted cases fail the pull request check. When
`GITHUB_EVENT_NAME` is `pull_request` or `pull_request_target`, a missing, unreadable, or malformed
event counts as a pull request without labels.

Add `labeled` and `unlabeled` triggers to pull request workflows that run `stomme check` so label
changes re-run the check:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]
```

A pull request that edits its own workflow can set `GITHUB_EVENT_PATH` and approve its deletions.
Such an edit can bypass any check the workflow runs. Review workflow changes.

## Target branch resolution

Every check that compares with the target branch shares one resolved target. `check --base <ref>`
sets the target ref. Without `--base`, the check uses the remote-tracking ref
`refs/remotes/origin/<GITHUB_BASE_REF>` when `GITHUB_BASE_REF` is set and not empty. Otherwise it
uses `refs/remotes/origin/main`. The full ref keeps a tag named `origin/<name>` from replacing the
fetched target. GitHub Actions sets `GITHUB_BASE_REF` in pull request runs. An empty value counts as
unset, because GitHub sets it to an empty string on push and schedule runs.

The check compares against the merge base of `HEAD` and the target ref. If the target ref does not
resolve or shares no history with `HEAD`, `stomme check` reports one `weakened-test` problem and
fails. That problem names the ref and asks the reader to fetch it. A `git` failure also fails the
run, so the check never skips the gate on an error.

A folder outside a repository or a repository with no commits has no target, so those checks
report nothing. In CI, fetch the target branch (`fetch-depth: 0` in `actions/checkout`). A project
needs no flag or wrapper to pass the base.

## Oxlint overrides and unused directives

Oxlint `overrides` can turn rules off for matching files. Oxlint alone does not stop new overrides
unless a project adds a shrink-only test for its override list. With
`reportUnusedDisableDirectives` enabled, Oxlint flags stale disable comments. It does not block new
active directives or deleted tests.

## What this check misses

Catch these cases in review:

- Conditional skips such as `it.skipIf(...)` or `it.runIf(...)`.
- Multi-line computed names where the operator starts on the next line. The check reads the string
  as the case name, such as `case ` for `it('case '` followed by `+ suffix`.
- Block-comment `/* @ts-ignore */`.
- Config-level suppressions such as Oxlint overrides, Vitest `exclude`, or CLI test flags.
- Table-driven tests such as `it.each`, and multi-line declarations whose name is not on the call
  line or the line right after `(`, such as a name separated from the call by a comment or blank
  line.
- Emptied test bodies that keep their names.
- Untracked files never added to the Git index.

## Recording a problem

`weakened-test` problems carry no key, so `[[violations]]` cannot record them. Fix the change
instead.

## Recorded violations

A project that adopts the shared rules may record its existing breaks. The recorded list may only
shrink.

`stomme check` reads recorded breaks from `[[violations]]` entries in `stomme.toml`. Each entry has
the required string fields `path`, `rule`, and `key`. An entry matches one problem when all three
are equal. The check reports an unknown rule ID, a missing or extra field, or two equal entries as a
broken installation and names the entry. Only keyed problems match an entry, so a rule without keys
cannot have recorded breaks.

### Stale entries

On a valid installation, the check drops each problem that an entry matches. For each unmatched
entry, the check reports a `violation-stale` problem at `stomme.toml` naming its `path`, `rule`, and
`key`. The check fails on a fixed break until its entry is removed. The CLI reports no problem for a
rule it does not check (such as a plugin-owned or unenforced rule). An entry for that rule is never
stale.

### Growth against the target branch

When the list is not empty, the check reads `stomme.toml` from the target branch with `git` in the
project root. It reads the file at the merge base of `HEAD` and the
[target ref](#target-branch-resolution), where the change forked. Entries added or removed on the
target branch after that commit belong to other changes. A branch behind the target or a release tag
compares only its own work. If the target branch has no `stomme.toml`, the project is adopting the
rules and the gate reports nothing.

The check reads only the target `violations` array as `(path, rule, key)` strings. It ignores every
other field and does not validate the target installation. For invalid TOML or an entry without
three strings, the check reports one `violation-growth` problem naming the ref. For each current
entry missing from the target list, the check reports one `violation-growth` problem naming the
entry. This catches an added entry and an entry the target branch removed.

When the list is empty, the check never reads the target `stomme.toml`.
