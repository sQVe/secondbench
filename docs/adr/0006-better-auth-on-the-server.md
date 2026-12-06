# ADR 0006: Better Auth on the server, login required

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Simulation runs on the owner's server, so each bench session must belong to an account that can be
bounded. Progress also needs an account. The service is free, so a per-user auth bill is unwanted.

## Decision

Users log in through Better Auth, which runs in our own server and database, with GitHub, Google and
magic-link sign-in.

## Consequences

### Positive

- No vendor account, per-user price or data outside our server.
- Contributors can run the whole stack locally.

### Negative

- We run and patch the auth code ourselves.

## Alternatives considered

### A hosted auth service, such as Clerk or WorkOS

Rejected because it adds a vendor, a future cost and user data outside our server.
