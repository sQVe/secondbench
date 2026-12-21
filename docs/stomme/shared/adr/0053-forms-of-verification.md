# ADR 0053: Use six complementary forms of verification

**Date**: 2026-12-21\
**Status**: Accepted

## Context

Different checks answer different questions about a change. A change checked only one way leaves the
other questions open without saying so.

## Decision

Choose evidence from six forms by what the change must prove: static checks, tests, journeys, laws,
code review, and independent QA. One run can answer several questions. The [verification
guide](../verification.md#forms-of-verification) holds the table.

## Consequences

A reader can name which question a piece of evidence answers and which stay open. One integration
test can exercise a journey and check a law at once.

## Alternatives considered

Requiring a separate run for each form would repeat work the evidence already covers.
