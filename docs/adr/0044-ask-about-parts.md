# ADR 0044: Ask the user about parts instead of adding rules

**Date**: 2026-12-24\
**Status**: Accepted

## Context

A KiCad layout often does not say how big a part is. The importer estimates bodies with rules, but
each new set of boards brings footprints that no rule covers. In two blind trials on new boards, the
rules gave 56% and 64% of the bodies right. More rules fixed the boards at hand and little else.

A wrong or missing body also gives wrong probe contacts, because a body hides the metal beneath it.

## Decision

Before a private board opens, ask about the footprints whose bodies matter most. Rank them by size,
count and whether a body was found. The user can give the kind, size and side of a part, or say that
it is not fitted. One answer covers every part with that footprint. The user can always skip.

Treat an answer as final. No estimate may override it. Label it in the inspector as coming from the
user. Never fill in an unanswered question silently.

Add an importer rule only for a fault in how the file is read, not for one more kind of part.

When a trial reports results with answers, publish the results without them beside it.

## Consequences

On the 30 boards of the third trial, perfect answers to five questions per board raise right bodies
from 68% to 92%. Those boards also informed the ranking, so this is not a blind result, and real
answers will be worse. The user has to know or measure their parts.

The answers stay in the open page and are lost when it closes.

## Alternatives considered

More footprint rules would need no input from the user, but new boards did not gain from them.

Matching parts to KiCad's 3D models would help few parts, because most layouts name no model that is
available.
