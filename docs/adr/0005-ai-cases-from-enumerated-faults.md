# ADR 0005: Choose AI cases from simulator-enumerated faults

**Date**: 2026-12-05\
**Status**: Accepted

## Context

New cases keep the bench interesting, and an LLM can write a believable complaint and history. An
LLM cannot be trusted to invent fault physics.

## Decision

The simulator lists the faults, and the LLM only chooses among them and writes the story.

- The owner CLI simulates every candidate single fault into a fault-effect table and drops faults
  with no visible effect or no convergence.
- It samples a cause event and a local fault cluster, weighted by published failure-mode shares.
- The LLM picks candidate IDs and writes the complaint, history and visual clues.
- A scripted solver must isolate the fault with the player's instruments, without the story. Repairs
  that stay indistinguishable are accepted as equivalent, or the case is withheld.
- A coverage matrix of fault class against method step gates generation.
- The owner reviews every case. LLM calls run offline on the owner's key; users never trigger them.

## Consequences

Every case is solvable and physically consistent. Users need no API key, and the service has no
per-user LLM cost. New cases need the owner's time and key.

## Alternatives considered

Letting users bring their own key and generate cases could teach wrong habits from unchecked cases,
and the service should stay free.
