# ADR 0045: Measure ohms with a test source on the unpowered board

**Date**: 2026-12-26\
**Status**: Accepted

## Context

A learner measures a coil or a resistor in circuit with the power off. The answer depends on every
path between the leads and on which junctions the small test voltage opens. An unpowered network has
no supply to hold its nodes, and the regulator models describe a chip that has power.

## Decision

The ohmmeter is a source in the circuit. It drives the leads through a reference resistor and
compares the two voltages, as the manual of our reference meter, the Fluke 87, describes. Each range
has the test current of that manual. The meter tries its ranges from the lowest up and reads `OL`
above the last one.

The net of the black lead is the ground of that solve, so the meter needs no other path to ground. A
chip without power has its own idle model: the leakage of its data sheet and the junctions between
its pins and ground. The library never reuses the powered model there.

## Consequences

Parallel parts, junctions and swapped leads change a reading as they do on a bench. A reading can
need one solve for each range. The junctions of a chip are estimates, so a reading of megohms
through a chip shows only the order of size. Every new chip model needs idle values. The models hold
no charge, so a reading never drifts while a capacitor charges.

## Alternatives considered

Adding up resistors along the paths between the leads needs no solve, but it cannot judge a
junction. One fixed test voltage without ranges is simpler, but it opens junctions that a real meter
leaves shut. The powered chip model puts about a kilohm from supply to ground, which an unpowered
chip does not show. Refusing every reading that a chip can affect would hide the reading across an
open coil, which is the one a learner needs.
