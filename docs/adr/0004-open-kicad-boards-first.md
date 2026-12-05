# ADR 0004: Real open KiCad boards first, in board packs with their own licences

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The project wants many boards, imported from KiCad. Open hardware boards come under several
licences, some share-alike, such as CERN-OHL-S and CC BY-SA. Generated boards look plausible but
fail engineering review; the best model passed under one in ten hardware-engineering benchmark
tasks.

## Decision

Boards come from real open KiCad projects, each kept as a board pack in `boards/<board>/` with its
own `LICENSE` and notices.

- The importer refuses a board whose licence is not on an allow-list.
- Each pack records its source revision, assets, parameter derivations, terms and notices.
- Imports of third-party repositories run in a container with no network and no secrets.
- Only the owner imports boards at launch. Users play published boards and cases.
- Reference circuit blocks, such as one regulator stage, come later.

## Consequences

### Positive

- Boards are real designs, so their topology and part choices are realistic.
- Share-alike data stays separate from the MIT code.

### Negative

- Phones and consoles have no open KiCad sources yet.

## Alternatives considered

### AI-generated whole boards

Rejected because generated boards are not realistic enough for repair training.
