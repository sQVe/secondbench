# Learning and assessment

Review criteria for [ADR 0001](../adr/0001-realism-means-behavior.md),
[ADR 0005](../adr/0005-ai-cases-from-enumerated-faults.md),
[ADR 0013](../adr/0013-verify-repairs-from-recorded-evidence.md),
[ADR 0014](../adr/0014-train-rework-by-tool-choice.md) and
[ADR 0038](../adr/0038-case-advice-only-through-hints.md).

## Direction

- **Transfer over speed.** Judge learning by unaided diagnosis on an unfamiliar board. Keep one
  shared workspace across lessons and practice, varying only case evidence (schematic, net names)
  rather than building separate beginner and pro UIs.
- **Four error classes.** Prevent UI slips rather than grading them. Let intentional setup mistakes
  (such as mismatched scope attenuation) produce realistic readings with a control guide on request.
  Block unsafe live-clip moves with explicit unchanged state. Mark server disconnects unconfirmed
  and never grade them as learner error.
- **Help versus Hints.** Keep `Help` limited to operation and controls, using a numbered arrow and
  filled amber target. Keep `Hints` to one evidence-aware prompt at a time without naming the failed
  part. Skipping to `Reveal solution` requires confirmation and closes the attempt as unresolved.
- **Observation versus diagnosis.** Keep observations, inferences and verification checks distinct
  so the UI never turns a reading into a diagnosis automatically.

## Key rejections

Front-loaded tours, unsolicited explanations on every mistake, auto-revealing solutions after the
last hint and parallel beginner layouts weakened independent reasoning.

## Illustrative mock

[bench.html](mockups/bench.html) shows separate top-bar `Help` and `Hints` opening below the rack,
progressive prompts and confirmed solution reveal on one scripted case.

## Unproven

Whether requested `Help` opens with brief text or a live guided step, where rework instruction
belongs, cross-case hint authoring and real electrical consequence transfer all need testing.
