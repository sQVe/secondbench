# ADR 0036: Keep power under explicit control

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Interlocks between the meter and the power sources would hide explicit power control.

## Decision

Meter modes and power sources operate independently: no meter setting turns a supply on or off, and
no supply blocks a meter mode. Supply clips stay locked while the output is on.

## Consequences

The learner makes every power decision explicitly.

## Alternatives considered

Power interlocks hid explicit power control.
