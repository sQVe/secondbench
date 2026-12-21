# ADR 0012: Keep focus, selection and the active lead independent

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Technicians inspect parts, read schematics, adjust instruments and move leads together. If focus or
selection silently switches the active lead, routine edits misdirect clicks.

## Decision

Keyboard focus, cross-view selection, active lead, physical contacts, per-pane navigation and panel
focus stay independent. Only selecting or dragging a lead switches the active lead. Instrument
edits, tab changes and schematic clicks never redirect board clicks. `Shift`-click and `Inspect`
examine parts or ports without moving leads. Schematics stay reference-only and keep `Probe` active
until `Show on board` is requested.

## Consequences

Routine edits cannot misdirect measurements. Switching leads needs an explicit click.

## Alternatives considered

Switching the active lead with focus misdirected clicks.
