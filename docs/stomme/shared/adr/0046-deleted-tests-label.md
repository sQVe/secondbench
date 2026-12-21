# ADR 0046: Approve deleted tests with a pull request label

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A change that removes a behavior must delete its tests, so a deleted case is sometimes right. Its
approval must be visible on the pull request and usable by a solo owner. The change must not be able
to grant approval to itself.

## Decision

A pull request that removes a behavior and its tests carries the `stomme:deleted-tests` label.
`stomme check` reads the labels from the GitHub event payload, with no token and no network call.
With the label, the check ignores deleted-case problems only. Added skips, todos, and suppressions
still fail. The [ratchet guide](../ratchet.md#approving-a-deleted-case) holds the rules.

## Consequences

A solo owner can approve a deleted case, and the approval is visible on the pull request. Anyone who
can label the pull request can approve, the author included. A pull request that edits its own
workflow can approve its deletions.

## Alternatives considered

A solo owner cannot use an approving pull request review, because GitHub forbids authors from
approving their own pull requests. Reading reviews also needs an API call and a token.

An approval in a workflow input or environment variable lets the change edit the workflow to approve
itself. `workflow_dispatch` workflows do not run on pull requests.
