# ADR 0005: AI cases are chosen from simulator-enumerated faults

**Date**: 2026-12-05\
**Status**: Accepted\
**Related**: [ADR 0001 (Realism means behavior)](./0001-realism-means-behavior.md)

## Context

New cases keep the bench interesting, and an LLM can write a believable complaint and history. An
LLM cannot be trusted to invent fault physics.

## Decision

The simulator enumerates the faults; the LLM only chooses among them and writes the story.

- The owner CLI simulates every candidate single fault into a fault-effect table and drops faults
  with no visible effect or no convergence.
- It samples a cause event and a local fault cluster, weighted by published failure-mode shares.
- The LLM picks candidate IDs and writes the complaint, history and visual clues.
- A scripted solver must isolate the fault through the player's instruments, with the story hidden.
  Repairs that stay indistinguishable are accepted as equivalent, or the case is withheld.
- A coverage matrix of fault class against method step gates generation.
- The owner reviews every case. LLM calls run offline on the owner's key; users never trigger them.

## Consequences

### Positive

- Every case is solvable and physically consistent.
- Users need no API key, and the service has no per-user LLM cost.

### Negative

- New cases need the owner's time and key.

## Alternatives considered

### Users bring their own key and generate cases

Rejected because unchecked cases could teach wrong habits, and the service should stay free.
