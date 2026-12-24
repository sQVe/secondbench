# ADR 0052: Approve law changes with a pull request label

**Date**: 2026-12-21\
**Status**: Accepted

## Context

The owner's approval of a law change needs a record that a check can read. The check can also run
locally or in a pre-commit hook, before any pull request exists.

## Decision

`stomme check` reports each added, edited, or deleted file in `verification/laws/` or a
`tests/laws/` folder against the merge base with the target branch. The `stomme:law-change` label on
the pull request approves them, read from the GitHub event payload like `stomme:deleted-tests`.
Outside a pull request run the check prints each law change as a notice and does not fail. A pull
request run that cannot read its event has no label, so its law changes fail. The
[verification guide](../verification.md#approving-a-law-change) holds the rules.

## Consequences

An approved law change can be committed locally, and the pull request cannot merge without the
label. Anyone who can label the pull request can approve, the author included, so the label records
approval without showing who gave it.

## Alternatives considered

Failing local runs too would block the commit of an approved change before its pull request exists.
An approving review cannot work for a solo owner, because GitHub forbids authors from approving
their own pull requests.
