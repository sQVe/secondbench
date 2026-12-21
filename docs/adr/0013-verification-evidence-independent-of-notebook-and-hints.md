# ADR 0013: Verification evidence stays separate from the notebook, hints and solutions

**Date**: 2026-12-21\
**Status**: Accepted\
**Related**: [ADR 0001](./0001-realism-means-behavior.md),
[ADR 0005](./0005-ai-cases-from-enumerated-faults.md),
[ADR 0011](./0011-server-owns-the-bench-session.md)

## Context

Auto-completing when a circuit recovers rewards lucky swaps without proof. Grading notes or reports
adds friction. Mixing UI help with diagnostic clues spoils cases for learners who only need control
guidance.

## Decision

Separate automatic verification evidence, the manual notebook, software `Help` and diagnostic
`Hints`.

- At `Finish`, Secondbench checks qualifying learner observations and independent board operation
  against the case goal without a written report.
- Qualifying checks capture confirmed readings with contacts, mode, conditions and board state.
  Relevant rework invalidates prior checks.
- Missing evidence explains immediately why each reading falls short and withholds the board result.
  A failed board check returns to the unchanged bench.
- The default meter keeps no automatic history. Manual saves, annotations and pins share one
  chronological timeline with rework dividers as personal aids only.
- `Help` covers controls with zero case advice. `Hints` reveals one prompt at a time.
  `Reveal solution` requires confirmation, closes the attempt as unresolved and offers a fresh
  retry.
- Withheld case facts never leak through search, tooltips, accessible names, pickers or layouts.

## Consequences

### Positive

- Completion proves post-rework verification without paperwork, and help never spoils cases.

### Negative

- Cases need fair equivalent-evidence rules, and unsaved default-meter values are lost on change.

## Alternatives considered

### Auto-completion, graded notebooks, default logging or combined Help and Hints

Rejected because they skip verification, add bookkeeping, weaken meter realism or spoil diagnosis.
