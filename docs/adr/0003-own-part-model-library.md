# ADR 0003: Keep our own MIT part-model library

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Vendor SPICE libraries are large, but their terms almost never allow use in a hosted service, and
half of the tested files failed in ngspice. Repair also needs failure modes, which vendor models do
not ship.

## Decision

secondbench keeps its own part-model library in `models/`, under MIT. Each entry covers one part
number or class and builds on a template, such as an MLCC with ESR, a MOSFET, a buck or a PMIC.
Every IC template ships its failure modes, such as a shorted pin or a stuck enable, with their
behavior signatures. Vendor SPICE files are used offline only, where their terms allow, to fit and
check entries.

## Consequences

The library can be shared and hosted without licence risk. Each new IC class costs modelling work.

## Alternatives considered

Shipping vendor libraries fails because their terms rarely allow hosted use and many files do not
run in ngspice.
