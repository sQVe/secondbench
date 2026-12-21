# Workspace

Review criteria for [ADR 0008](../adr/0008-effect-ui-and-threejs-views.md),
[ADR 0011](../adr/0011-server-owns-the-bench-session.md) and
[ADR 0015](../adr/0015-board-first-desktop-workspace-with-fixed-instrument-rack.md).

## Direction

- **Board first.** Open the green PCB alone and keep equipment bodies and wiring diagrams off the
  canvas.
- **Clear zones.** Top bar holds case actions, `Help`, `Hints`, `Pause` and `Finish`. Toolbar holds
  view tools and independent `USB` and `Supply` switches. Top mode bar holds `Probe`, `Inspect` and
  `Pan`.
- **Fixed rack.** Pin live reading rows above `Controls`, `Inspector` and `Notebook` tabs. `Help`
  and `Hints` open below the rack from the top bar rather than as extra tabs. Part selection updates
  the `Inspector` label without leaving open controls.
- **Scale-first splits.** Pick whichever split axis (beside or below) gives the larger fitted board
  scale until chosen manually. Preserve magnification across splits, keep `Fit` explicit and allow
  temporary maximize and restore.
- **Safe recovery.** `Reset layout` never alters bench state. Reconnecting marks uncertain power and
  readings unknown until server confirmation.

## Key rejections

Bottom strips, left tool rails, extra sidebars, default splits and floating windows cut board area
or hid pads. Inline expanding accordions remain only as a future comparison test.

## Illustrative mock

[bench.html](mockups/bench.html) compares fitted board scales for split orientation, includes an
experimental zoomed corner navigator and disconnected placeholder rows, and cannot resume across
reloads.

## Unproven

No technician tests have run. Check six live rack rows on laptop screens, split pointing accuracy on
real boards and status visibility during maximize.
