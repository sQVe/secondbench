# ADR 0033: Keep behavioral templates smooth

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Part templates use behavioral expressions inside the ngspice deck. Large boards are hard for ngspice
to converge.

## Decision

Behavioral templates use only smooth expressions. A deck test bans `min`, `max`, `abs` and `if` in
template expressions.

## Consequences

Smooth templates alone do not stop gmin stepping on a large board.

## Alternatives considered

Allowing sharp expressions would make some templates simpler to write, at the cost of convergence.
