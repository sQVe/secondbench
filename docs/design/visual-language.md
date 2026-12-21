# Visual language

Review criteria for [ADR 0008](../adr/0008-effect-ui-for-panels.md),
[ADR 0011](../adr/0011-server-owns-the-bench-session.md),
[ADR 0015](../adr/0015-board-first-workspace-with-fixed-rack.md) and
[ADR 0042](../adr/0042-icon-only-board-badges.md).

## Direction

- **Graphite anchor.** Charcoal panels keep focus on the green physical PCB so packages stay
  recognizable by sight. One amber accent links active mode, active lead outline, selected part and
  guided controls.
- **Restrained labels.** Show designators on hover, focus or selection. `All labels` toggles all
  references and keeps selection when turned off.
- **Icon-only badges.** Default every board badge to instrument icon and centered SVG polarity sign,
  including the active lead, with an amber outline. Shape marks instrument (rounded gauge,
  rectangular bolt) while color and sign mark polarity. Keep names in the dock and optional in
  Workspace, falling back to icons in tight spaces. Stop leader lines behind pad rims.
- **Meter and port cues.** Draw the multimeter with segmented amber digits and centered square
  sockets. Show a small plug icon beside attached ports, separate from power.
- **Redundant states.** Pair text or shape with color for pending, stopped, reconnecting and live
  collapsed states. Control guides use a numbered arrow, filled amber target and dimmed controls.

## Key rejections

Blue boardviews, Linen and Navy themes, illustrated grips, permanent badge text, always-on labels
and thin guide outlines hid parts or weakened recognition.

## Illustrative mock

[bench.html](mockups/bench.html) uses synthetic PCB art, provisional icons and a fixed thermal
scale.

## Unproven

Test dense multi-layer KiCad boards, opposite-side badges, contrast accessibility and whether mask
or unmodeled-pin contacts need hollow or dashed markers beyond text status.
