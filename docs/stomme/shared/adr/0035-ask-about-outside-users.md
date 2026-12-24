# ADR 0035: Ask before changing a surface that outside users may use

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Some surfaces have users the agent cannot see. Users type commands and write config files, other
programs use published packages, and one version of a program reads data that another version saved.
Deleting the old path on these surfaces breaks something outside the checkout. What matters is who
uses the surface, not where its code lives.

## Decision

Ask before choosing when something outside the repository may use the old surface. A project
decision that already settles compatibility needs no question. The
[coding guide](../coding.md#drop-backwards-compatibility-by-default) names the surfaces that count.

## Consequences

Changes do not break outside users silently, and the agent does not guess whether to keep or delete
the old path. Agents may ask about surfaces that have no outside users, such as internal caches. An
instruction cannot stop an agent from claiming that an outside user might exist.

## Alternatives considered

Always deleting the old path, even on published surfaces, breaks outside users without warning.
