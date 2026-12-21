# ADR 0012: Separate selection, active lead, instrument focus and contacts

**Date**: 2026-12-21\
**Status**: Accepted\
**Related**: [ADR 0008](./0008-effect-ui-and-threejs-views.md),
[ADR 0011](./0011-server-owns-the-bench-session.md)

## Context

Technicians inspect parts, read schematics, adjust instruments and move leads together. If focus or
selection silently switches the active lead, routine edits misdirect clicks. If probing snaps to
pads or outlines targets, the UI leaks electrical contacts.

## Decision

Keep keyboard focus, cross-view selection, active lead, physical contacts, per-pane navigation and
panel focus independent.

- Only selecting or dragging a lead switches the active lead. Instrument edits, tab changes and
  schematic clicks never redirect board clicks.
- Clicking or dragging in `Probe` places the active lead on any reachable surface with no snapping,
  target rings or auto-zoom. Clicking an occupied contact lifts that lead.
- `Shift`-click and `Inspect` examine parts or ports without moving leads. Starting placement clears
  or passes through obstructing tool graphics while keeping contact dots visible.
- Schematics stay reference-only and keep `Probe` active until `Show on board` is requested.
- Meter modes and power sources operate independently. Supply clips stay locked while output is on
  in practice.

## Consequences

### Positive

- Routine edits cannot misdirect measurements, and finding metal remains diagnostic work.

### Negative

- Switching leads needs an explicit click, and free placement extends ADR 0008 beyond pad ID picks.

## Alternatives considered

### Focus-driven switching, snapping or power interlocks

Rejected because focus switching misdirected clicks, snapping leaked targets and interlocks hid
explicit power control.
