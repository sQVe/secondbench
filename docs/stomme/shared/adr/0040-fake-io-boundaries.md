# ADR 0040: Fake only I/O boundaries

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A test that fakes a module instead of its boundary breaks when the module's internals change, even
when its behavior does not. A test that reads a list of calls breaks when the call order changes.

## Decision

Tests fake only an I/O boundary, such as a child process, the file system, the clock, or an outside
service. They assert outcomes, and read a list of calls only when the call is the behavior. The
[testing guide](../testing.md#fakes-and-assertions) holds the rules.

## Consequences

Callers' tests do not pin a module's internal calls, so a refactor inside the module rarely breaks
those tests. Shared fakes replace private copies of the same boundary. Some tests set up more of the
real module.

## Alternatives considered

Mocking each module's collaborators makes tests pin internal calls instead of behavior, so they
break on every refactor.
