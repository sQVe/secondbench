# secondbench

A free, open-source board-level electronics repair simulator. Read
[the development guide](docs/development.md) for local setup and verification.

- Read [the ADR index](docs/adr/README.md) before you change a decision.
- Never send fault state to the browser. It holds only the projection. See
  [ADR 0011](docs/adr/0011-server-owns-the-bench-session.md).
- Never weaken a behavior signature to make a case pass. Fix the model or withhold the case. See
  [ADR 0016](docs/adr/0016-behavior-signatures-are-acceptance-tests.md).
- Never invent a model value without the `estimated` label. See
  [ADR 0025](docs/adr/0025-label-model-value-provenance.md).
- Never change ngspice or add a per-board fudge factor to match a reading. See
  [ADR 0018](docs/adr/0018-fix-mismatches-in-the-models.md).
- Never pass raw text from a KiCad file to ngspice. See
  [ADR 0020](docs/adr/0020-decks-from-parsed-values.md).
- Never move board data out of its pack in `boards/<board>/`. See
  [ADR 0026](docs/adr/0026-board-packs-with-own-licence.md).
- Cite repair sources in `signatures/` and paraphrase them. Never copy CC BY-SA text. See
  [ADR 0016](docs/adr/0016-behavior-signatures-are-acceptance-tests.md).

<!-- prettier-ignore-start -->
<!-- stomme:start -->
## Shared rules

- Run the full check before finishing changes: `pnpm run check`.
- Format with the `format` script in `package.json`.
- Follow and record project decisions in [docs/adr](docs/adr/README.md). Edit an ADR in place when its details change.
- Follow the shared ADRs in [docs/stomme/shared/adr](docs/stomme/shared/adr/README.md).
- Comment only what the code cannot say. Never describe history.
- Document decisions, not features. See [ADR 0013](docs/stomme/shared/adr/0013-document-decisions.md).
- Read [the general guide](docs/stomme/shared/coding.md).
- Read [the TypeScript guide](docs/stomme/languages/typescript/guide.md).
- Read [the structure guide](docs/stomme/shared/structure.md) when you add, move, or name code, add an import between modules, or edit the module table.
- Read [the documentation guide](docs/stomme/shared/documentation.md) when you add or change a document or an ADR.
- Read [the testing guide](docs/stomme/shared/testing.md) when you add, move, rename, or edit a test, fake, or fixture.
- Read [the stylesheet guide](docs/stomme/shared/stylesheet.md) when you add or edit CSS.
- Read [the ratchet guide](docs/stomme/shared/ratchet.md) for weakened tests and recorded violations.
- Read [the compatibility guide](docs/stomme/shared/compatibility.md) when a program saves a file and reads it back.
- Read [the verification guide](docs/stomme/shared/verification.md) when you add or change a journey or a law, or choose how to check a change.
- Never add, change or remove a law in `verification/laws/` or `tests/laws/` without the owner's approval.
- Read [the Effect guide](docs/stomme/layers/effect/guide.md).
<!-- stomme:end -->
<!-- prettier-ignore-end -->
