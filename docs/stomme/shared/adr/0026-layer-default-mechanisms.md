# ADR 0026: Let a layer replace only default mechanisms and rules that allow it

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A framework can meet the principles of a shared rule through its own mechanism, such as its own
typed error channel. A project that uses that framework cannot also follow the default mechanism
without using two styles for one job. If a layer could replace any shared rule, every layer could
weaken the shared rules.

## Decision

A layer only adds or narrows rules, with two exceptions. A selected layer may replace the default
mechanisms of a language guide, in a package that imports that layer's package. A layer may also
replace another layer's rule where that rule allows it. A layer that replaces a default mechanism
changes how a rule is met, never what it requires. The [structure guide](../structure.md#layers)
holds the rules for layers.

## Consequences

A project that uses such a layer follows the same principles without a second style. A layer cannot
override a shared rule to fit an incompatible choice. Two layers that replace the same default
conflict.

## Alternatives considered

A library can have its own mechanism, such as its own services or typed error channel. Making each
default the only mechanism would force a project that uses that library to adapt it to the default.
For example, the project would have to wrap each of the library's services in a record. The project
would also need its own ADR to override the shared one.

Letting a layer replace any shared rule that does not fit it would allow every layer to weaken
shared rules. Limiting replacement to default mechanisms and to layer rules that allow it keeps what
the shared rules require.
