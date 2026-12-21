# ADR 0038: Give case advice only through Hints

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Some learners only need help with the controls. Mixing that help with diagnostic clues spoils the
case for them.

## Decision

`Help` covers the controls with no case advice. `Hints` reveals one prompt at a time.
`Reveal solution` asks for confirmation, closes the attempt as unresolved and offers a fresh retry.
Withheld case facts never leak through search, tooltips, accessible names, pickers or layouts.

## Consequences

Help never spoils a case.

## Alternatives considered

A combined Help and Hints spoils diagnosis for learners who only need control help.
