# ADR 0015: Board-first desktop workspace with a fixed instrument rack

**Date**: 2026-12-21\
**Status**: Accepted\
**Related**: [ADR 0008](./0008-effect-ui-and-threejs-views.md),
[ADR 0011](./0011-server-owns-the-bench-session.md),
[ADR 0012](./0012-separate-selection-active-lead-and-panel-focus.md)

## Context

Technicians need a large PCB for probing while live readings and power stay fixed. Equipment bodies,
verbose lead tags or extra sidebars shrink working room. Pre-placed probes on fresh cases hint at
the fault.

## Decision

Use a board-first Graphite layout with top modes, toolbar source toggles, a fixed instrument rack,
icon-only board badges and ticket-first intake.

- Open the physical green board alone and add a second view only on explicit split. Keep equipment
  bodies and controls off the canvas.
- Put `Probe`, `Inspect` and `Pan` in the top mode bar, source toggles in the toolbar, and `Help`
  and `Hints` as top-bar actions opening below the rack.
- Pin live reading rows in a fixed rack above `Controls`, `Inspector` and `Notebook` tabs so
  readings never shift. Layout actions never alter electrical state.
- Use icon-only board badges by default, including the active lead (rounded gauge for meter,
  rectangular bolt for supply, color and centered sign for polarity, amber outline for active). Keep
  names in the dock and optional on the board, falling back to icons in tight areas.
- Open new repairs on the job ticket with no leads placed, and resumed attempts directly on the
  bench.

## Consequences

### Positive

- The board dominates while power state stays fixed, dense parts stay clear and fresh cases stay
  neutral.

### Negative

- Detail panes share space below the rack unless split, and dense docks need user validation.

## Alternatives considered

### Bottom strips, left rails, extra sidebars, inline accordions, verbose tags or pre-placed leads

Rejected because they cut board room, shifted readings, obscured parts or hinted at the fault.
