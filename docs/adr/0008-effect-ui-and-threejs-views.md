# ADR 0008: Effect UI draws the panels; a renderer service draws the board with three.js

**Date**: 2026-12-06\
**Status**: Accepted\
**Related**: [ADR 0011 (The server owns each bench session)](./0011-server-owns-the-bench-session.md)

## Context

The bench needs a FlexBV-style 2D boardview, a 3D board and a schematic, linked by reference
designator and net, plus instrument panels, inspectors and toolbars. It is a desktop-first web app
with dockable panels. Boards have thousands of parts, pads and copper segments, so the board views
must draw on the GPU with instancing. A UI toolkit that draws one element per part would be too
slow.

The rest of the code uses Effect, so a UI framework built on Effect shares its Schemas, services and
Layers. Effect UI ships inside `effect` as `effect/ui`, and every module in it is marked unstable.
Its experimental APIs may change in patch releases. It hosts imperative work through mounts, and a
mount stops when its element leaves the page, such as when a panel docks or a tab hides.

## Decision

Effect UI draws every panel, and a renderer service outside Effect UI draws the board views with
three.js.

### Panels

- Panels are Effect UI components in `src/ui`. Our design system is in `src/kit`, on top of
  `effect/ui/kit`.
- A component may provide its own domain Layers. The entry point still provides the platform Layers.
- What an instrument shows (digits, range, overload, settling) is a pure function of the bench
  projection in `src/core/instruments`. A component only maps that value to the DOM, so an Effect UI
  change never touches instrument behavior.
- KiCanvas is a candidate for the schematic, bound as a custom element, used only if it works
  without custom work.

### Renderer

- A scoped service in `src/ui/render` owns the WebGL context and the GPU buffers. The bench page
  provides it, so docking a panel or hiding a tab does not rebuild buffers.
- Each view attaches its drawing surface through one mount and returns pick results. A pick names a
  stable pad ID from the board pack, never a net or a draw index.
- A pure function turns the board, the projection and the selection into instance buffers, and is
  tested without WebGL.
- The renderer does not import `effect/ui`.

### Upgrades

- Two `effect` upgrades in a row that each cost more than one day of view changes trigger a review
  of this decision.

## Consequences

### Positive

- One framework for the whole stack: Schemas, services and tests are the same in views and core.
- Effect UI churn stays in `src/ui` and `src/kit`. Instrument behavior and the renderer do not
  depend on it.
- One rendering stack and one picking model for all board views.

### Negative

- Effect UI is weeks old. Its API changes and its missing features, such as docking panels, land on
  us.
- Every `effect` upgrade for `core` or `server` also brings Effect UI changes.
- secondbench does not select stomme's `effect-ui` layer, so views get only the `effect` layer and
  the general TypeScript rules.
- Some shared style rules clash with Effect conventions, such as PascalCase Schema and component
  names, so the code uses camelCase names instead.
- 2D drawing in three.js needs more setup than a canvas library.

## Alternatives considered

### React for the panels

The usual choice, with a stomme layer. Rejected because the owner chose the Effect ecosystem, and
React would add a second state and service model beside Effect.

### A framework-free engine with a thin Effect UI shell

The engine owns drawing and bench state, and Effect UI only draws panels. Deferred because it joins
two state worlds by hand. It becomes the fallback for the view layer only if the first render spike
shows the renderer service misses the frame budget and this approach meets it.

### A 2D canvas library for the boardview and three.js for 3D only

Rejected because two rendering stacks would need two picking and highlight models.
