# ADR 0024: Support TypeScript only

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Each language needs its own guide, checks, and examples. A shared rule written for a language that
has no guide cannot be checked or followed the same way.

## Decision

TypeScript is the only supported language. `stomme.toml` has no `language` field, and shared rules
may assume TypeScript.

## Consequences

Shared rules and guides can use TypeScript terms and examples. A project in another language gets no
language guide and no checks for its source code. Adding a language later needs a new decision.

## Alternatives considered

A `language` field in `stomme.toml` would have one valid value, because only TypeScript has a guide.
Supporting several languages needs a guide and checks for each, and only TypeScript has them.
