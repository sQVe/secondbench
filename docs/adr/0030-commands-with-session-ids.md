# ADR 0030: Send discrete commands with session-long IDs

**Date**: 2026-12-06\
**Status**: Accepted

## Context

The browser retries commands after a dropped link, and a power or rework command applied twice
changes the case. Dragging a lead or turning a knob produces many small changes that should not each
reach the server.

## Decision

Input in motion stays in the browser. Only a contact or a release becomes a command. Every command
carries an ID that lives as long as the session, and a repeated ID returns the original outcome
without applying it again. Opening a case has such an ID too. One desk in `src/core` holds the
outbox and sends one command at a time, so closing a panel does not interrupt a sent command. The
remote Layer repeats a request until the server answers. A pure `applyPending` shows sent commands
until the server confirms them.

## Consequences

Retries are safe, and a released lead does not snap back while the server answers. The server keeps
every command ID for the life of the session.

## Alternatives considered

Sending without IDs and never retrying loses commands on a dropped link. Sending every movement
floods the server with solves no one reads.
