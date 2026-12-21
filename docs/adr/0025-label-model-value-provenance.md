# ADR 0025: Label every model value with its provenance

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Model values come from datasheets, IBIS files, measurements, vendor references and estimates. The
realism checks in [ADR 0017](./0017-check-realism-per-decision.md) need to know which values are
guesses.

## Decision

Every model value carries one label: `datasheet`, `ibis`, `measured`, `estimated` or
`vendor-reference`. A value without a source is labelled `estimated`. A `vendor-reference` or
ODbL-derived value needs a licence review file.

## Consequences

The labels drive the sensitivity audit and each board's trust report. Every new value costs a moment
to label.

## Alternatives considered

A label per model rather than per value hides the one estimated value in an otherwise sourced model.
