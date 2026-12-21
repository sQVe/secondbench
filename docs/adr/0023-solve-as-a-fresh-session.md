# ADR 0023: A solve answers as a fresh session would

**Date**: 2026-12-05\
**Status**: Accepted

## Context

ngspice starts an operating point from the state the last one left. The same circuit can therefore
solve to another answer after a different circuit. A `.nodeset` seed can also move a circuit with
two stable states to the other one. The cache ([ADR 0022](./0022-cache-readings-by-state.md))
assumes one state gives one reading.

## Decision

The `Simulation` port takes the whole circuit state and returns every node voltage with the solver's
notes, such as a singular matrix or gmin stepping, because ngspice can return a voltage for a node
with no DC path. Each solve gives the answer a fresh session would give for the same circuit. The
engine resets a loaded deck before it changes values, loads a new deck when elements or terminals
change, and takes seeds only from the folded state. A seeded solve must give the answer an unseeded
one gives. A property test compares warm solves with fresh ones.

## Consequences

Readings do not depend on what the learner did before. Callers never see alters, reloads or seeds,
so speed work stays behind the port.

## Alternatives considered

Letting each solve continue from the last state is faster, but the same bench could show two
different readings.
