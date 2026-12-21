# ADR 0027: Name each outcome a caller branches on in the type

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Agents and scripts call project tools many times at once. When a call fails, the caller must be able
to read the failure. A hand-edited file can be broken, and the tool must keep running when it is.

## Decision

A function's type names each outcome that a caller branches on. A test that tells failures apart
counts as a branching caller. Turn an error into user text once, at the boundary that shows it. The
[coding guide](../coding.md#handle-failures) holds the rules.

## Consequences

A caller sees each outcome it must handle in the function's type. Typed outcomes add code at every
call that can fail.

## Alternatives considered

Throwing for every failure keeps the code short. A caller cannot see from a signature which outcomes
to expect.
