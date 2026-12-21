# ADR 0019: Drive libngspice through a small C bridge, one process per session

**Date**: 2026-12-05\
**Status**: Accepted

## Context

A fresh ngspice process per probe is too slow, so each bench needs a long-lived session. The tested
`ngspice` command crashes without an X display in every long-lived mode, and the server has no
display. libngspice needs no display.

## Decision

Each session is one process of `ngspice-bridge`, a small C program that links libngspice and answers
in length-prefixed frames on stdout. One request returns every vector of a solve, because one
request per net is more than ten times slower on a 3,000-part deck. A session that fails in an
unknown state is dropped, and the next solve opens a new one. Session state is a pure fold of
events, so nothing needs recovery.

## Consequences

An ngspice crash ends only its own session. We build and own a small C program, so each host needs a
C compiler and the libngspice headers.

## Alternatives considered

`ngspice -p` over stdin crashes at start without a display. libngspice through an FFI package adds a
native npm dependency and a Node runtime per session, and gives no better errors than the bridge.
