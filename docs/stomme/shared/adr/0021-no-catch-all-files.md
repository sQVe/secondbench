# ADR 0021: Add no catch-all files

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A file such as `types`, `utils`, `helpers`, or `common` collects code that has no owner. Every slice
adds to that file, so parallel branches conflict there. A reader also cannot tell who owns the code
in it.

## Decision

Code lives with the owner it serves. Do not add catch-all files such as `types` or `utils`, and do
not split a module by kind of code. The [structure guide](../structure.md#no-catch-all-files) holds
the rules.

## Consequences

A reader finds code by its owner's noun, and parallel slices for different owners conflict less.
Code that serves no single owner is harder to place.

## Alternatives considered

Splitting by kind of code spreads one feature across every file, and a shared `types` file becomes a
catch-all.
