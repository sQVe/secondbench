# ADR 0036: Keep power under explicit control

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Interlocks between the meter and the power sources would hide explicit power control.

## Decision

Meter modes and power sources operate independently: no meter setting turns a supply on or off, and
no supply blocks a meter mode. On a powered board, ohms gives no valid reading, because the supply
drives its own current through the leads. The meter takes no damage. Supply clips stay locked while
the output is on.

## Consequences

The learner makes every power decision explicitly. A learner who forgets the power in ohms sees that
the reading is not valid, but no number and no harm.

## Alternatives considered

Power interlocks hid explicit power control.
