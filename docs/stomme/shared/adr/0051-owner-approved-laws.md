# ADR 0051: Reserve changes to laws for the owner

**Date**: 2026-12-21\
**Status**: Accepted

## Context

A law states a lasting guarantee, and the project checks it in its test suite. An agent can make a
failing check pass by weakening the guarantee or its check.

## Decision

Laws are written in `verification/laws/`, and the checks that run only to hold them live in a
`tests/laws/` folder. Nobody adds, changes or removes a law in either folder without the owner's
approval. The [verification guide](../verification.md#laws) holds the rules.

## Consequences

The owner reviews changes to guarantees apart from routine test upkeep, and a reader finds each
guarantee in words beside its check. A check named for a law that also covers other behavior stays
outside the gate.

## Alternatives considered

Treating laws as ordinary tests lets the same agent change both the code and the standard it must
meet. Reading the checks a law names from its text would need a format for law files.
