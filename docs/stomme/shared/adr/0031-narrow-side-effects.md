# ADR 0031: Pass each module only the side effects it names

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Projects run outside tools, read and write files, take locks, and read the clock. Tests must run
without a network, an account, or a second machine. A test of a refused action must show that no
command ran and no file changed.

A broad set of effects that every module can reach couples all modules, and a signature no longer
shows what a module touches.

## Decision

A module names only the effects it uses. Its signature shows each effect that the chosen effect
mechanism represents as a requirement, such as a field of the record in
[ADR 0033](./0033-records-of-functions.md). Code that uses an effect does not build that effect's
production version. The [structure guide](../structure.md#narrow-effects) holds the rules for narrow
effects, and the [testing guide](../testing.md#fakes-and-assertions) holds the rule for faking them
in tests.

## Consequences

A function signature shows the effects the function requires. Tests pass only the fakes a module
uses. When a module needs a new effect that the chosen mechanism represents as a requirement, it
must add that effect to its signature.

## Alternatives considered

One shared record of effects for the whole app lets every consumer reach every effect, and one type
couples all modules.
