# ADR 0014: Rework prioritizes tool choice and separates removal from fitting

**Date**: 2026-12-21\
**Status**: Accepted\
**Related**: [ADR 0001](./0001-realism-means-behavior.md),
[ADR 0004](./0004-open-kicad-boards-first.md), [ADR 0011](./0011-server-owns-the-bench-session.md)

## Context

Real rework centers on choosing suitable tools for a package and clearance, then checking an empty
footprint before fitting a spare. Browser mouse drills transfer poorly across stations, and KiCad
layouts lack validated solder and damage physics.

## Decision

Focus rework on explicit tool selection, separate removal from fitting and isolate unvalidated
damage in practice.

- Keep rework controls in the Inspector so nearby components stay visible.
- Separate removal from fitting so the learner can test an empty footprint before fitting a spare.
  Require power off and explicit named confirmation before committing.
- Prioritize suitable tool choice over timed manual gestures. Experienced learners can disable tool
  practice in Settings, kept off the bench. Automatic setups follow mounting style and access only,
  never hidden fault data, and never credit tool mastery.
- Flag unsafe measurement or rework risks immediately, keep corrections behind `Explain` and preview
  reliably modeled consequences outside the attempt by default.

## Consequences

### Positive

- Tool selection and post-removal checks transfer across real stations without arbitrary damage
  rules.

### Negative

- Browser sessions do not train hand steadiness, and each package class needs real board validation.

## Alternatives considered

### Instant replacement, timed drills, floating menus or permanent unvalidated damage

Rejected because they skip removal checks, lack transfer, hide nearby parts or teach arbitrary
rules.
