# ADR 0035: Place leads freely, without snapping

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Finding the right metal to probe is part of diagnosis. If probing snaps to pads or outlines targets,
the UI leaks electrical contacts.

## Decision

Clicking or dragging in `Probe` places the active lead on any reachable surface, with no snapping,
target rings or auto-zoom. Clicking an occupied contact lifts that lead. Starting placement clears
or passes through obstructing tool graphics while contact dots stay visible. Placing a lead never
starts a highlight.

Inspecting a body identifies the part. Guessing a pad from the nearest edge could suggest the wrong
voltage. Inspecting a pad, choosing its row or using `Show` on a lead highlights that connection.
The highlight belongs to the chosen pad and stays while the learner probes other points. Choosing
the same pad again, `Clear` or Escape removes the highlight and keeps the part selected. A different
pad on the same copper changes the selected part without losing the connection.

The highlight shows the layout, so it is the same in every repair of a board.

## Consequences

Finding metal remains diagnostic work. Free placement extends the pad-ID picks of
[ADR 0031](./0031-one-threejs-renderer.md) to any surface.

## Alternatives considered

Snapping to pads leaked targets.
