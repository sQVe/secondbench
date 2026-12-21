# ADR 0006: Log users in with Better Auth on our own server

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Simulation runs on the owner's server, so each bench session must belong to an account that can be
bounded. Progress also needs an account. The service is free, so a per-user auth bill is unwanted.

## Decision

Login is required. Users log in through Better Auth, which runs in our own server and database, with
GitHub, Google and magic-link sign-in.

## Consequences

There is no vendor account, per-user price or user data outside our server, and contributors can run
the whole stack locally. We run and patch the auth code ourselves.

## Alternatives considered

A hosted auth service, such as Clerk or WorkOS, adds a vendor, a future cost and user data outside
our server.
