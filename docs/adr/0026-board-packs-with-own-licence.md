# ADR 0026: Keep each board in a pack with its own licence

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Open hardware comes under several licences, some share-alike, such as CERN-OHL-S and CC BY-SA. The
code is MIT, and share-alike terms must not spread into it.

## Decision

Each published board lives in `boards/<board>/` with its own `LICENSE` and notices. The pack records
its source revision, assets, parameter derivations and terms. The importer refuses a licence that is
not on an allow-list. Published data never moves out of its pack.

## Consequences

Share-alike data stays separate from the MIT code, and each board's terms are clear on their own.

## Alternatives considered

One shared data folder would be simpler, but it would mix licences and make every notice harder to
keep.
