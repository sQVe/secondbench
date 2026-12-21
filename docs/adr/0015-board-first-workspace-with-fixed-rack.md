# ADR 0015: Board-first workspace with a fixed instrument rack

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Technicians need a large PCB for probing while live readings and power stay fixed. Equipment bodies
and extra sidebars shrink working room.

## Decision

The bench uses a board-first Graphite layout. It opens the physical green board alone and adds a
second view only on an explicit split. Equipment bodies and controls stay off the canvas. `Probe`,
`Inspect` and `Pan` sit in the top mode bar, source toggles in the toolbar, and `Help` and `Hints`
are top-bar actions that open below the rack. Live reading rows are pinned in a fixed rack above the
`Controls`, `Inspector` and `Notebook` tabs, so readings never shift. Layout actions never change
electrical state.

## Consequences

The board dominates while power state stays fixed. Detail panes share the space below the rack
unless split.

## Alternatives considered

Bottom strips, left rails, extra sidebars and inline accordions cut board room or shifted readings.
