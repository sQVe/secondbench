# ADR 0032: Run outside tools as argument lists

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Projects run outside tools. A shell string mixes data with syntax, so an argument can change the
command that runs.

## Decision

Run outside tools with argument lists, never through a shell string. The
[coding guide](../coding.md#handle-failures) holds the rule.

## Consequences

Each argument reaches the program as one value, so data cannot add shell syntax, such as a second
command. Argument lists protect only the arguments. Data passed as the program name still picks the
program. A caller cannot use shell features, such as a pipe, in one string, and must combine steps
in code.

## Alternatives considered

Building a shell string and escaping each argument works until one escape is missed. Then data
changes the command.
