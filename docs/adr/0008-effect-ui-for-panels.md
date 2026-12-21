# ADR 0008: Draw the panels with Effect UI

**Date**: 2026-12-06\
**Status**: Accepted

## Context

The bench needs instrument panels, inspectors and toolbars in a desktop-first web app. The rest of
the code uses Effect, and Effect UI ships inside `effect` as `effect/ui`. Every module in it is
marked unstable, and its experimental APIs may change in patch releases.

## Decision

Effect UI draws every panel. Panels live in `src/ui`, and our design system in `src/kit` builds on
`effect/ui/kit`. A component may provide its own domain Layers; the entry point provides the
platform Layers. What an instrument shows is a pure function of the bench projection in `src/core`,
so a component only maps that value to the DOM and an Effect UI change never touches instrument
behavior.

## Consequences

Views and core share the same Schemas, services and tests. Effect UI churn and its missing features,
such as docking panels, land on us, but stay in `src/ui` and `src/kit`. Two `effect` upgrades in a
row that each cost more than a day of view changes trigger a review of this decision.

Every `effect` upgrade for `core` or `server` also brings Effect UI changes. The project does not
select stomme's `effect-ui` layer, so views get only the `effect` layer and the general TypeScript
rules. Some shared style rules clash with Effect's PascalCase Schema and component names, so the
code uses camelCase names instead.

## Alternatives considered

React would add a second state and service model beside Effect, and the owner chose the Effect
ecosystem. A framework-free engine with a thin Effect UI shell joins two state worlds by hand; it is
the fallback if the renderer in [ADR 0031](./0031-one-threejs-renderer.md) misses the frame budget
and this approach meets it.
