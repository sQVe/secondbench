# Shared architecture decision records

These ADRs record the decisions that every project using stomme shares. Each ADR records one
decision and why it matters. Give separate records to choices you can reverse on their own, even
when they come from the same discussion.

A project keeps its decisions in `docs/adr/` with separate numbering. Shared ADR numbers do not
follow a project's numbers.

A shared ADR never names a project, a package, or a capability. Where a project must fill in a
value, the ADR names the bounded field in `stomme.toml` that holds it. An ADR that applies only with
one layer says so in its first sentence, and may name that layer's library.

## Index

### Documentation

- [0013: Document decisions, not features](./0013-document-decisions.md)
- [0014: Edit an ADR in place until its choice reverses](./0014-edit-adrs-in-place.md)
- [0015: Keep shared decisions in stomme and project decisions in the project](./0015-shared-and-project-adrs.md)
- [0047: Record one decision per ADR](./0047-one-decision-per-adr.md)

### Structure

- [0016: Name shared code as modules in a project-owned import table](./0016-module-import-table.md)
- [0017: Check module boundaries mechanically](./0017-check-module-boundaries.md)
- [0018: Keep pure modules free of I/O](./0018-pure-modules.md)
- [0019: Share code only once two consumers need it](./0019-share-after-two-consumers.md)
- [0020: Grow a module from a file into a folder with an entry file](./0020-module-folders.md)
- [0021: Add no catch-all files](./0021-no-catch-all-files.md)
- [0022: Name files for their owner noun](./0022-owner-noun-file-names.md)
- [0023: Name five shared roles](./0023-shared-roles.md)
- [0024: Support TypeScript only](./0024-typescript-only.md)
- [0025: Select framework layers as an unordered set](./0025-unordered-layers.md)
- [0026: Let a layer replace only default mechanisms and rules that allow it](./0026-layer-default-mechanisms.md)

### Code

- [0027: Name each outcome a caller branches on in the type](./0027-name-outcomes-in-types.md)
- [0028: Return outcomes as discriminated unions by default](./0028-discriminated-unions.md)
- [0029: Fail where a bug happens](./0029-fail-where-bugs-happen.md)
- [0030: Parse untrusted data once at the boundary](./0030-parse-once.md)
- [0031: Pass each module only the side effects it names](./0031-narrow-side-effects.md)
- [0032: Run outside tools as argument lists](./0032-argument-lists.md)
- [0033: Use records of functions as the default effect mechanism](./0033-records-of-functions.md)
- [0034: Delete the old path when an interface changes](./0034-delete-the-old-path.md)
- [0035: Ask before changing a surface that outside users may use](./0035-ask-about-outside-users.md)
- [0036: Version each saved format](./0036-version-saved-formats.md)
- [0037: Use Effect for errors and services under the `effect` layer](./0037-effect-errors-and-services.md)
- [0038: Check Effect code with `effect-tsgo`](./0038-effect-tsgo.md)

### Tests

- [0039: Place a test beside its owner](./0039-test-placement.md)
- [0040: Fake only I/O boundaries](./0040-fake-io-boundaries.md)
- [0041: Test each behavior in one place](./0041-one-home-per-behavior.md)

### Review

- [0042: Stop crowded folders and large files from growing](./0042-review-signals.md)
- [0043: Record existing violations in a list that only shrinks](./0043-recorded-violations.md)
- [0044: Compare against the target branch's merge base](./0044-merge-base-comparison.md)
- [0045: Fail a change that weakens tests](./0045-weakened-tests.md)
- [0046: Approve deleted tests with a pull request label](./0046-deleted-tests-label.md)

### Verification

- [0048: Keep verification guidance in the project](./0048-project-owned-verification.md)
- [0049: Group journeys and laws under `verification/`](./0049-verification-folder.md)
- [0050: Describe a journey as a repeatable user scenario](./0050-repeatable-journeys.md)
- [0051: Reserve changes to laws for the owner](./0051-owner-approved-laws.md)
- [0052: Approve law changes with a pull request label](./0052-law-change-label.md)
- [0053: Use six complementary forms of verification](./0053-forms-of-verification.md)
- [0054: State what to prove before choosing how to check it](./0054-promise-before-check.md)
- [0055: Add the cheapest check that reliably catches a missed failure](./0055-cheapest-reliable-check.md)
- [0056: Show that important checks detect violations](./0056-show-checks-can-fail.md)
- [0057: Reserve formal verification for hard-to-test guarantees](./0057-targeted-formal-verification.md)

## Maintaining the records

1. Copy the [ADR template](./TEMPLATE.md) to `NNNN-short-name.md` using the next unused number.
2. Fill in the record and add a link above with the same number and title. Merging the change
   accepts the record.
3. Edit details in place when they change. If the choice reverses, write a new record that stands on
   its own. Move the old entry to Retired and remove its file. Record the last commit that still
   contains it. To read a retired ADR, run `git show <commit>:foundation/shared/adr/<file>` in the
   stomme repository.

Never reuse numbers.

## Retired

| ADR  | Title                                                    | Replaced by                                                                                                                                                   | Last commit |
| ---- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 0001 | Documentation scope and the ADR process                  | [0013](./0013-document-decisions.md), [0014](./0014-edit-adrs-in-place.md), [0015](./0015-shared-and-project-adrs.md), [0047](./0047-one-decision-per-adr.md) | `92861069`  |
| 0002 | Capability modules with a project-owned import table     | [0016](./0016-module-import-table.md), [0017](./0017-check-module-boundaries.md), [0018](./0018-pure-modules.md), [0019](./0019-share-after-two-consumers.md) | `92861069`  |
| 0003 | Owner folders, entry files, and file names               | [0020](./0020-module-folders.md), [0021](./0021-no-catch-all-files.md), [0022](./0022-owner-noun-file-names.md)                                               | `92861069`  |
| 0004 | Shared roles, TypeScript, and framework layers           | [0023](./0023-shared-roles.md), [0024](./0024-typescript-only.md), [0025](./0025-unordered-layers.md), [0026](./0026-layer-default-mechanisms.md)             | `92861069`  |
| 0005 | Typed results, throws for bugs, and parsing once         | [0027](./0027-name-outcomes-in-types.md), [0028](./0028-discriminated-unions.md), [0029](./0029-fail-where-bugs-happen.md), [0030](./0030-parse-once.md)      | `92861069`  |
| 0006 | Narrow side effects, as records of functions by default  | [0031](./0031-narrow-side-effects.md), [0032](./0032-argument-lists.md), [0033](./0033-records-of-functions.md)                                               | `92861069`  |
| 0007 | Test placement, names, and fakes                         | [0039](./0039-test-placement.md), [0040](./0040-fake-io-boundaries.md), [0041](./0041-one-home-per-behavior.md)                                               | `92861069`  |
| 0008 | Drop backwards compatibility by default                  | [0034](./0034-delete-the-old-path.md), [0035](./0035-ask-about-outside-users.md), [0036](./0036-version-saved-formats.md)                                     | `92861069`  |
| 0009 | Size and structure as review signals                     | [0042](./0042-review-signals.md)                                                                                                                              | `92861069`  |
| 0010 | Recorded violations with a stale check and a growth gate | [0043](./0043-recorded-violations.md), [0044](./0044-merge-base-comparison.md)                                                                                | `92861069`  |
| 0011 | A weakened-test ratchet against the target branch        | [0044](./0044-merge-base-comparison.md), [0045](./0045-weakened-tests.md), [0046](./0046-deleted-tests-label.md)                                              | `92861069`  |
| 0012 | Effect for errors and services under the `effect` layer  | [0037](./0037-effect-errors-and-services.md), [0038](./0038-effect-tsgo.md)                                                                                   | `92861069`  |
