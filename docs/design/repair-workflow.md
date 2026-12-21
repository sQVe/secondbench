# Repair workflow

Review criteria for [ADR 0011](../adr/0011-server-owns-the-bench-session.md),
[ADR 0013](../adr/0013-verify-repairs-from-recorded-evidence.md),
[ADR 0014](../adr/0014-train-rework-by-tool-choice.md),
[ADR 0015](../adr/0015-board-first-workspace-with-fixed-rack.md),
[ADR 0037](../adr/0037-keep-the-notebook-a-personal-aid.md),
[ADR 0039](../adr/0039-separate-removal-from-fitting.md),
[ADR 0040](../adr/0040-rework-controls-in-the-inspector.md),
[ADR 0041](../adr/0041-keep-unvalidated-damage-out-of-the-attempt.md) and
[ADR 0043](../adr/0043-open-new-repairs-on-the-ticket.md).

## Direction

- **Open loop.** New cases open on the job ticket with no leads placed. Resumed cases return
  directly to the bench, keeping the short complaint visible and the ticket reachable via `Case`.
  Inspection, measurement, rework and verification stay non-linear.
- **Rework cadence.** Confirm removal and fitting separately in the Inspector with power off. One
  post-repair prompt may link experienced learners to the off-bench tool-practice setting after
  repeated independent suitable choices across different tasks.
- **One notebook timeline.** `N` or `Save reading` saves the confirmed display immediately with
  editable notes later. Standalone notes look distinct, annotations attach to their reading and
  sticky rework dividers prevent grouping across board changes. Identical consecutive readings under
  matching conditions group cleanly. Expandable rows show saved contact sketches without moving live
  probes. Comparisons flag mismatched polarity, contacts, mode, power or load instead of showing a
  delta.
- **Finish check.** Evaluate evidence and independent board health separately without naming faults
  or offering setup-reset shortcuts.

## Key rejections

Draft modals, time-cut folding, separate History and Notebook tabs, inline bench preference switches
and Finish setup shortcuts slowed probing or weakened diagnosis.

## Illustrative mock

[bench.html](mockups/bench.html) opens on the ticket with no leads placed, prompts for a rework tool
by default while still offering simplified direct `Replace` alongside `Remove`, and resets on
reload.

## Unproven

KiCad rework across SMD, through-hole, QFN and BGA packages, the prompt threshold, opposite-side
sketches and long-session logging remain untested.
