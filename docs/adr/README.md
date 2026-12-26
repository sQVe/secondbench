# Architecture decision records

Each ADR records one decision and why it matters. Write a record only for a choice with a lasting
reason and a credible alternative. The [shared ADRs](../stomme/shared/adr/README.md) already decide
module structure, file names, results, tests and compatibility; project ADRs do not repeat them.

## Index

### Realism

- [0001: Realism means plausible behavior, not one bench's numbers](./0001-realism-means-behavior.md)
- [0016: Behavior signatures are the acceptance tests for realism](./0016-behavior-signatures-are-acceptance-tests.md)
- [0017: Check realism per diagnostic decision, not per board](./0017-check-realism-per-decision.md)
- [0018: Fix hardware mismatches in the models, never in the solver](./0018-fix-mismatches-in-the-models.md)

### Simulation

- [0002: Simulate with native ngspice on the server](./0002-native-ngspice-on-the-server.md)
- [0019: Drive libngspice through a small C bridge, one process per session](./0019-c-bridge-per-session.md)
- [0020: Build ngspice decks from parsed values only](./0020-decks-from-parsed-values.md)
- [0021: Run each ngspice bridge in a bubblewrap sandbox](./0021-sandbox-each-bridge.md)
- [0022: Cache readings by the state they depend on](./0022-cache-readings-by-state.md)
- [0023: A solve answers as a fresh session would](./0023-solve-as-a-fresh-session.md)
- [0024: Run IC logic and thermal in TypeScript between solves](./0024-ic-logic-and-thermal-in-typescript.md)
- [0033: Keep behavioral templates smooth](./0033-smooth-behavioral-templates.md)
- [0045: Measure ohms with a test source on the unpowered board](./0045-measure-ohms-with-a-test-source.md)

### Models, boards and cases

- [0003: Keep our own MIT part-model library](./0003-own-part-model-library.md)
- [0025: Label every model value with its provenance](./0025-label-model-value-provenance.md)
- [0004: Use real open KiCad boards](./0004-open-kicad-boards-first.md)
- [0026: Keep each board in a pack with its own licence](./0026-board-packs-with-own-licence.md)
- [0034: Import third-party boards in an isolated container](./0034-isolate-board-imports.md)
- [0005: Choose AI cases from simulator-enumerated faults](./0005-ai-cases-from-enumerated-faults.md)

### Bench session

- [0011: The server owns each bench session; the browser holds a projection](./0011-server-owns-the-bench-session.md)
- [0027: Replay sessions on recorded simulated time](./0027-replay-on-recorded-time.md)
- [0028: Restart a session when a deploy changes its versions](./0028-restart-outdated-sessions.md)
- [0029: Show a reading as current only when its state key matches](./0029-current-only-on-matching-key.md)
- [0030: Send discrete commands with session-long IDs](./0030-commands-with-session-ids.md)

### Bench design

- [0015: Board-first workspace with a fixed instrument rack](./0015-board-first-workspace-with-fixed-rack.md)
- [0042: Mark leads on the board with icon-only badges](./0042-icon-only-board-badges.md)
- [0043: Open new repairs on the job ticket, with no leads placed](./0043-open-new-repairs-on-the-ticket.md)
- [0012: Keep focus, selection and the active lead independent](./0012-keep-focus-selection-and-active-lead-independent.md)
- [0035: Place leads freely, without snapping](./0035-place-leads-without-snapping.md)
- [0036: Keep power under explicit control](./0036-keep-power-under-explicit-control.md)
- [0014: Train rework by tool choice, not timed gestures](./0014-train-rework-by-tool-choice.md)
- [0039: Separate removal from fitting](./0039-separate-removal-from-fitting.md)
- [0040: Keep rework controls in the Inspector](./0040-rework-controls-in-the-inspector.md)
- [0041: Keep unvalidated damage out of the attempt](./0041-keep-unvalidated-damage-out-of-the-attempt.md)
- [0013: Verify a repair from recorded evidence at Finish](./0013-verify-repairs-from-recorded-evidence.md)
- [0037: Keep the notebook a personal aid](./0037-keep-the-notebook-a-personal-aid.md)
- [0038: Give case advice only through Hints](./0038-case-advice-only-through-hints.md)

### Accounts

- [0006: Log users in with Better Auth on our own server](./0006-better-auth-on-the-server.md)

### Code and views

- [0007: One package with stomme roles; the server sits outside them](./0007-one-package-with-stomme-roles.md)
- [0008: Draw the panels with Effect UI](./0008-effect-ui-for-panels.md)
- [0031: Draw every board view with one three.js renderer service](./0031-one-threejs-renderer.md)

### Repository

- [0009: Use no changesets or release versions](./0009-no-changesets.md)
- [0032: Run the full check before each commit](./0032-full-check-before-each-commit.md)

## Maintaining the records

1. Copy the [ADR template](./TEMPLATE.md) to `NNNN-short-name.md` using the next unused number.
2. Fill in the record and add a link above with the same number and title. Merging the change
   accepts the record.
3. Edit details in place when they change. If the choice reverses, write a new record that stands on
   its own. Move the old entry to Retired and remove its file. Record the last commit that still
   contains it.

## Retired

| ADR  | Title                                            | Replaced by                                                           | Last commit |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------- | ----------- |
| 0010 | Effect 4 for errors and services                 | [Effect guide](../stomme/layers/effect/guide.md)                      | `16610e1`   |
| 0044 | Ask the user about parts instead of adding rules | [0004: Use real open KiCad boards](./0004-open-kicad-boards-first.md) | `4976393`   |
