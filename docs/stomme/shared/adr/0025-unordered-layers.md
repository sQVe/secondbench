# ADR 0025: Select framework layers as an unordered set

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Language, framework, and application shape are independent choices. A project can combine
frameworks, or provide both a desktop app and a command line tool. Treating each combination as one
category would make the shared rules grow with the number of combinations rather than with the rules
themselves.

## Decision

A framework layer adds rules for one framework. A project selects its layers as an unordered set in
`stomme.toml`. Layer order never changes meaning. A layer that requires another layer does not add
it. A missing required layer is an error, so the project controls the selection. An unknown or
repeated layer is a broken installation, so a fallback never hides invalid shared rules. The
[structure guide](../structure.md#layers) holds the rules for combining layers.

## Consequences

Projects can combine frameworks without a new category for every combination. Project owners must
list required layers themselves.

## Alternatives considered

One category per project mixes independent choices and needs a new category for each new
combination.

Ordered layers, where the last one wins, would let order change meaning and silently weaken shared
rules.
