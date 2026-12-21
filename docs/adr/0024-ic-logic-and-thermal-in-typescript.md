# ADR 0024: Run IC logic and thermal in TypeScript between solves

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Boards have PMICs, embedded controllers and load switches with state machines and power sequencing.
Heat changes readings over time. None of these is a single operating-point solve.

## Decision

IC state machines, power sequencing and thermal run in TypeScript between solves. They set the
circuit state that each ngspice solve takes.

## Consequences

ngspice stays a plain analog solver, and the logic can be tested without it. Each IC template needs
its logic written in TypeScript.

## Alternatives considered

Behavioral or digital models inside ngspice would keep everything in one solver, but they are hard
to make converge on large boards and hard to test.
