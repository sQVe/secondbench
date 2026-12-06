# ADR 0008: React and three.js render the bench views

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The bench needs a FlexBV-style 2D boardview, a 3D board and a schematic, linked by reference
designator and net. Boards have thousands of parts and copper segments, so the views must draw on
the GPU.

## Decision

React owns the UI, and three.js renders the 2D boardview, the 3D board from the GLB that `kicad-cli`
exports, and the schematic.

- One scene library serves all three views, so selection and highlight share one model.
- KiCanvas is a candidate for the schematic, used only if it works without custom work.

## Consequences

### Positive

- One rendering stack and one picking model for all views.

### Negative

- 2D drawing in three.js needs more setup than a canvas library.

## Alternatives considered

### A 2D canvas library for the boardview and three.js for 3D only

Rejected because two rendering stacks would need two picking and highlight models.
