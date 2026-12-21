# ADR 0039: Separate removal from fitting

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Technicians check an empty footprint before fitting a spare. A one-step replacement skips that
check.

## Decision

Removing a part and fitting a spare are separate steps, so the learner can test the empty footprint.
Each step requires power off and an explicit named confirmation before it commits.

## Consequences

Learners practise the check after removal.

## Alternatives considered

Instant replacement skips the removal check.
