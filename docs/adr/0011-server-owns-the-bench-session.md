# ADR 0011: The server owns each bench session; the browser holds a projection

**Date**: 2026-12-06\
**Status**: Accepted

## Context

The fault state is the answer to the case, so the browser must not hold it. Readings come from
ngspice on the server ([ADR 0002](./0002-native-ngspice-on-the-server.md)). The board views and
every instrument must agree.

## Decision

The server owns each bench session as an event log. Commands produce numbered events, and the
session state is a pure fold of them, faults included. The browser holds one projection of that
state without faults, `PlayerBench`, and every view reads it through one shared stream.

One `Bench` interface has two Layers: a session Layer for the server, CLI and tests, and a remote
Layer for the browser over Effect RPC. RPC and command Schemas live in `src/core/api` and reference
only `PlayerBench`. The browser, server and CLI encode and decode each message with the same Schema.
A lint rule bars browser code from the server-only `core` modules `faults`, `circuit`, `library`,
`session` and `thermal`.

Sessions live in the server's memory, and each has its own simulation. A session ends after half an
hour without use. When the server cannot solve a circuit, it answers only that the bench is
unavailable and logs the reason, because the reason can name the fault.

## Consequences

The CLI, the tests and the browser see the same fold and the same readings. The event log gives
replay, cache keys and solver traces from one source. A restart of the server ends every session.
Every probe and rework needs a round trip, and fault secrecy only stops casual peeking while cases
live in the public repository.

## Alternatives considered

Keeping bench state in each panel's Model lets panels disagree. A full bench simulation in the
browser fails because ngspice runs on the server and the fault state must not reach the browser.
