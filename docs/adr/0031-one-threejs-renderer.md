# ADR 0031: Draw every board view with one three.js renderer service

**Date**: 2026-12-06\
**Status**: Accepted

## Context

The bench needs a 2D boardview, a 3D board and a schematic, linked by reference designator and net.
Boards have thousands of parts, pads and copper segments, so the views must draw on the GPU with
instancing. An Effect UI mount stops when its element leaves the page, such as when a panel docks or
a tab hides.

## Decision

A scoped renderer service in `src/ui/render` draws every board view with three.js. It owns the WebGL
context and the GPU buffers, does not import `effect/ui`, and lives as long as the bench page, so
docking a panel does not rebuild buffers. Each view attaches through one mount, and a pick names a
stable pad ID from the board pack. A pure function turns the board, projection and selection into
instance buffers, so it can be tested without WebGL.

Top and 3D share one board assembly and microscope lighting. Top locks an orthographic camera for
precise probing, and the orbit camera uses perspective. Both pick the nearest visible surface.
Boardview hides the assembly to expose the imported lands for inspection and cannot move the probe.
Estimated package dimensions and lighting never change board data or electrical behavior.

## Consequences

All board views share one rendering stack and one picking model. 2D drawing in three.js needs more
setup than a canvas library.

## Alternatives considered

A 2D canvas library for the boardview and three.js for 3D would need two picking and highlight
models.
