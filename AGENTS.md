# secondbench

A free, open-source board-level electronics repair simulator, hosted on the owner's server. Users
build repair experience without buying faulty boards: they open a real board, read its complaint,
probe it with simulated instruments, rework it and prove the fix. Read the
[development guide](docs/development.md) for setup and checks, and the
[ADR index](docs/adr/README.md) before you change a decision.

## Realism

- Diagnostic behavior must be realistic. Numbers must be plausible to an experienced repair
  technician but need not match one bench. See [ADR 0001](docs/adr/0001-realism-means-behavior.md).
- Every reading comes from one simulated fault state, so all instruments agree.
- Behavior signatures are the acceptance tests for realism. Never weaken a signature to make a case
  pass; fix the model or withhold the case.
- Every model value carries a provenance label: `datasheet`, `ibis`, `measured`, `estimated` or
  `vendor-reference`. Never invent a value without the `estimated` label.
- Never change ngspice or add a per-board fudge factor to match a reading.

## Architecture

[ADR 0007](docs/adr/0007-one-package-with-stomme-roles.md) holds the layout, and `stomme.toml`
holds the module table.

- `src/core/` holds the domain: board model, circuit description, faults, instruments, event layer,
  thermal, signatures, the bench session and its projection. It does no browser or server I/O and
  never imports Effect UI.
- `src/ui/` holds the bench views and the renderer service. `src/kit/` holds our design system.
  `src/app/` is the browser entry. `src/cli/` holds the owner tools.
- `server/` holds the HTTP and RPC server, auth, the bench sessions and the simulation service. It
  has its own `tsconfig.json`. `server/engine/` drives ngspice.
- The server owns each bench session; the browser holds a projection without fault state. See
  [ADR 0011](docs/adr/0011-server-owns-the-bench-session.md).
- Lint rules bar browser code (`src/app`, `src/kit`, `src/ui`) from importing Node built-ins,
  `server/`, `cli`, or the `core` modules `faults`, `circuit`, `library`, `session` and `thermal`.
- Use Effect 4 for errors and services, not shared ADRs 0005 and 0006. See
  [ADR 0010](docs/adr/0010-effect-for-errors-and-services.md).
- Never pass raw text from a KiCad file to ngspice. Build decks from parsed values only.

## Data and licences

- Code is MIT.
- `models/` holds the part-model library, MIT. A `vendor-reference` or ODbL-derived value needs a
  licence review file.
- `signatures/` holds behavior signatures. Cite repair sources and paraphrase them; never copy
  CC BY-SA text.
- `boards/<board>/` holds one board pack with its own `LICENSE` and notices. Never move board data
  out of its pack.

<!-- prettier-ignore-start -->
<!-- stomme:start -->
# Shared rules

- Run the full check before finishing changes: `pnpm run check`.
- Format with the `format` script in `package.json`.
- Follow the decisions in [docs/adr](docs/adr/README.md).
- Follow the shared ADRs in [docs/stomme/shared/adr](docs/stomme/shared/adr/README.md).
- Record new decisions in [docs/adr](docs/adr/README.md).
- Edit an ADR in place when its details change.
- Comment only what the code cannot say. Never describe history.
- Document decisions, not features. See [ADR 0001](docs/stomme/shared/adr/0001-documentation-scope.md).
- Read [the general guide](docs/stomme/shared/coding.md).
- Read [the TypeScript guide](docs/stomme/languages/typescript/guide.md).
- Read [the effect guide](docs/stomme/layers/effect/guide.md).
<!-- stomme:end -->
<!-- prettier-ignore-end -->
