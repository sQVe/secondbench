# Application design

These pages hold design review criteria, rationale and open risks for the bench. Lasting target
rules live in the linked ADRs rather than here. Nothing in this folder claims production
implementation.

## Standalone mockup

Open [bench.html](mockups/bench.html) offline to inspect the layout on one illustrative
short-hunting case. It opens on the job ticket with no leads placed. Compared to the target ADRs,
the mockup uses simplified direct `Replace`, click-to-lift on the active contact only, scripted
readings and no persistence across reloads.

## Index

| Page                                                  | Review scope                                     | Governing ADRs                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Workspace](workspace.md)                             | Board-first layout, fixed rack, splits, recovery | [0008](../adr/0008-effect-ui-and-threejs-views.md), [0011](../adr/0011-server-owns-the-bench-session.md), [0015](../adr/0015-board-first-desktop-workspace-with-fixed-instrument-rack.md)                                                                                                             |
| [Visual language](visual-language.md)                 | Graphite look, badges, meter housing, states     | [0008](../adr/0008-effect-ui-and-threejs-views.md), [0011](../adr/0011-server-owns-the-bench-session.md), [0015](../adr/0015-board-first-desktop-workspace-with-fixed-instrument-rack.md)                                                                                                             |
| [Interactions](interactions.md)                       | Modes, placement, camera rules, access           | [0008](../adr/0008-effect-ui-and-threejs-views.md), [0012](../adr/0012-separate-selection-active-lead-and-panel-focus.md)                                                                                                                                                                             |
| [Instruments](instruments.md)                         | Meter, supply, ports, thermal, scope             | [0001](../adr/0001-realism-means-behavior.md), [0002](../adr/0002-ngspice-sessions-on-the-server.md), [0012](../adr/0012-separate-selection-active-lead-and-panel-focus.md)                                                                                                                           |
| [Repair workflow](repair-workflow.md)                 | Intake, rework, timeline, Finish review          | [0011](../adr/0011-server-owns-the-bench-session.md), [0013](../adr/0013-verification-evidence-independent-of-notebook-and-hints.md), [0014](../adr/0014-rework-by-tool-choice-with-separate-removal-and-fitting.md), [0015](../adr/0015-board-first-desktop-workspace-with-fixed-instrument-rack.md) |
| [Learning and assessment](learning-and-assessment.md) | Transfer, Help, Hints, mistakes, boundaries      | [0001](../adr/0001-realism-means-behavior.md), [0005](../adr/0005-ai-cases-from-enumerated-faults.md), [0013](../adr/0013-verification-evidence-independent-of-notebook-and-hints.md), [0014](../adr/0014-rework-by-tool-choice-with-separate-removal-and-fitting.md)                                 |
| [Research](research.md)                               | External studies, precedents, test plan          | [0001](../adr/0001-realism-means-behavior.md), [0004](../adr/0004-open-kicad-boards-first.md)                                                                                                                                                                                                         |
