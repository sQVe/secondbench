# ADR 0001: Realism means behavior, checked per diagnostic decision

**Date**: 2026-12-05\
**Status**: Accepted

## Context

secondbench exists so people can build board-repair experience without buying faulty boards. That
only works if a skill learned here transfers to a real bench: debugging a MOSFET on a simulated
console must work the same way on a real one.

No simulator matches one physical bench exactly. Part tolerances, meter models and board revisions
all move readings. Chasing exact numbers per board would also mean buying every board we import, and
the project wants many boards.

## Decision

Diagnostic behavior must be realistic, and numbers must be plausible: close to real-world values and
never "completely wrong" to an experienced repair technician, but not matched to one bench.

### Behavior signatures

- Each fault class has a behavior signature: the readings and responses a technician relies on, with
  cited repair sources.
- A signature states its preconditions, the permitted outcomes, a competing explanation, and a
  condition where the cue disappears or moves. "Inconclusive" stays a valid reading.
- Every case must show the signatures of its faults, in the right direction, with numbers in a
  plausible range. Signatures are the acceptance tests for realism.

### Checking realism

Realism is checked per diagnostic decision and per physical effect, never per board.

- A sensitivity audit perturbs each `estimated` model value to half and to double. Only values that
  change the diagnostic path need an outside source.
- Datasheet test benches are written from the datasheet before the model, with held-out points.
- Eval-board guides and datasheet plots anchor transient and scope behavior.
- Fault cases come from repair sources, with the source and settings stored.
- Two technicians review cases blind before launch.
- Loose parts answer questions about one model. A whole board is bought only when a value is
  decision-critical for a scheduled case and no document, loan or contributor answers it.
- Each imported board gets a trust report that names which cues are measured, carried over or
  estimated.

### Mismatches with hardware

The simulator never changes ngspice and never fits a per-board fudge factor. A mismatch is checked
in this order: the reading (revision, fitted parts, meter mode), the board data, the instrument
model, the part model (refit, provenance `measured`), then tolerance. Each fix adds a regression
reading.

## Consequences

### Positive

- New boards cost model work, not hardware.
- A fix to a part or instrument model improves every board that uses it.

### Negative

- Without bench readings for most boards, realism rests on documents, repair sources and reviewers.
- Public claims must follow the evidence tier of each board.

## Alternatives considered

### Exact numeric match per board

Calibrate each board against a real unit. Rejected because it needs one purchase per board and still
only matches that one unit.

### Validation against design intent only

Check rail set points and datasheet values, with no outside source for fault behavior. Rejected
because it cannot show that a diagnostic cue, such as where heat appears on a short, is real.
