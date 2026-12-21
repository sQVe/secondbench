# ADR 0057: Reserve formal verification for hard-to-test guarantees

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Retries and concurrent operations can interact in orders that examples rarely cover.

## Decision

Use formal verification when an important guarantee is hard to check with ordinary tests. State the
model's assumptions, its bounds, and how it connects to the code. The [verification
guide](../verification.md#choosing-a-check) holds the rules.

## Consequences

A model can check every order of retries within a bound. Its result covers only the modeled
operations and assumptions.

## Alternatives considered

Modeling every law would add upkeep where a direct test catches the failure.
