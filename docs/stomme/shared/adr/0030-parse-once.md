# ADR 0030: Parse untrusted data once at the boundary

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Data enters from files, config, command output, and outside services. None of it can be trusted
until it is parsed. When each function checks the raw data it receives, the checks repeat, and one
caller misses a check.

## Decision

Parse untrusted data once, where it enters, and check its meaning there. Pass trusted types inward,
so code inside the boundary needs no defensive checks. Validate every identifier at its boundary and
pass the validated value inward. The [coding guide](../coding.md#write-straightforward-code) and the
[TypeScript guide](../../languages/typescript/guide.md#types) hold the rules.

## Consequences

Code inside a boundary trusts its types. Each boundary needs its own parser, and a wrong parser
affects everything behind it.

## Alternatives considered

Letting each caller parse its own input repeats the checks, and one caller misses a check.
