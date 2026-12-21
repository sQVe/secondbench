# ADR 0018: Keep pure modules free of I/O

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A module that reads the clock, the environment, or a file needs a fake or a real resource in its
tests. So does every module that uses it. Rules that depend on the outside world are hard to test
and to reason about.

## Decision

Modules that hold pure rules use no I/O module and do no I/O themselves. The caller reads the clock,
randomness, and the environment, and passes them in as facts. I/O modules use pure modules, not each
other. I/O modules reach each other through the effect mechanism. The
[structure guide](../structure.md#dependency-direction) holds the rules for dependency direction.

## Consequences

Pure modules run in tests without fakes. The import check cannot detect direct I/O in a pure module,
such as a call to `Date.now()`, so review must catch it.

## Alternatives considered

Letting each module do its own I/O is simpler to write. Every test of a rule would then need fakes,
and pure rules would depend on the environment.
