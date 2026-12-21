# Interactions

Review criteria for [ADR 0008](../adr/0008-effect-ui-for-panels.md),
[ADR 0012](../adr/0012-keep-focus-selection-and-active-lead-independent.md),
[ADR 0031](../adr/0031-one-threejs-renderer.md),
[ADR 0035](../adr/0035-place-leads-without-snapping.md) and
[ADR 0036](../adr/0036-keep-power-under-explicit-control.md).

## Direction

- **State separation.** Check every gesture against focus, hover preview, selection, active tool,
  contact and per-pane navigation so none silently alters another.
- **Honest probing.** Preview the exact click effect near the pointer before committing. Keep
  `Not placed` distinct from `No contact`, with no target snapping, candidate rings or auto-zoom.
- **Camera discipline.** Wheel zoom centers on the pointer. Search centers edge parts cleanly at
  zoomed scale. `Back` restores camera history only and never undoes rework, contacts or power.
- **Cancellation and access.** `Escape` cancels the innermost unfinished action. Lost capture or
  blur cancels active drags or sprays. Pause single-key shortcuts in text inputs and provide
  non-drag pointer and keyboard paths for placement and panel moves.

## Key rejections

Enlarged pin-target rows, plain-click body selection in `Probe`, schematic selection switching to
`Inspect`, focus-driven lead switching and magnetic snapping either interrupted probing or leaked
targets.

## Illustrative mock

In [bench.html](mockups/bench.html), clicking a badge selects that lead, clicking the active lead's
current contact lifts it, panning uses `Pan` mode or middle-button drag (no general background pan
in `Probe`), and 250% search zoom is a sample floor.

## Unproven

[ADR 0031](../adr/0031-one-threejs-renderer.md) pad-ID picking must evolve to board-relative
coordinates for free placement and bridging. Mask scraping and trace cutting stay withdrawn until
KiCad import and solver checks prove them. Dense-board zoom and non-visual access remain untested.
