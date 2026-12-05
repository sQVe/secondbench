# ADR 0003: Own MIT part-model library with provenance per value

**Date**: 2026-12-05\
**Status**: Accepted\
**Related**: [ADR 0001 (Realism means behavior)](./0001-realism-means-behavior.md)

## Context

Vendor SPICE libraries are large, but their terms almost never allow use in a hosted service, and
half of the tested files failed in ngspice. Repair also needs failure modes, which vendor models do
not ship.

## Decision

secondbench keeps its own part-model library in `models/`, under MIT, with a provenance label on
every value.

- One entry per part number or class, built on a template: resistor, MLCC with ESR, diode, MOSFET,
  LDO, buck, load switch, PMIC, embedded controller, CPU rail load, pin clamp set.
- Each value carries one label: `datasheet`, `ibis`, `measured`, `estimated` or `vendor-reference`.
  A `vendor-reference` or ODbL-derived value needs a licence review file.
- Every IC template ships its failure modes, such as a shorted pin, internal leakage, no output or a
  stuck enable, with their behavior signatures.
- Vendor SPICE files are used offline only, where their terms allow, to fit and check entries.

## Consequences

### Positive

- The library can be shared and hosted without licence risk.
- The provenance labels drive the sensitivity audit and each board's trust report.

### Negative

- Each new IC class costs modelling work.

## Alternatives considered

### Ship vendor model libraries

Rejected because their terms rarely allow hosted use, and many files do not run in ngspice.
