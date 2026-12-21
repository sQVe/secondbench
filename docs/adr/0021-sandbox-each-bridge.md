# ADR 0021: Run each ngspice bridge in a bubblewrap sandbox

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Parsed decks ([ADR 0020](./0020-decks-from-parsed-values.md)) stop injected commands, but a parser
or libngspice bug could still reach the server's files.

## Decision

Each bridge runs inside bubblewrap with no network, no secrets, no `/bin/sh` and no database access.
It sees only library and ngspice data paths and its session folder, all read-only, because the host
writes decks into that folder and must never follow a link the bridge planted. The bridge writes
only to a small tmpfs. The sandbox is on by default; only tests with stand-in bridges and the
benchmark baseline turn it off.

## Consequences

A compromised bridge cannot touch the server. The sandbox costs a few milliseconds at session start
and nothing measurable per solve, so a pool of warm bridges is not needed. Each host needs
bubblewrap 0.8 or later and unprivileged user namespaces, which Ubuntu 24.04 blocks through AppArmor
unless allowed.

## Alternatives considered

Relying on parsed decks alone leaves any ngspice bug open to the server. A container per session
costs more to start and needs a container runtime on every host.
