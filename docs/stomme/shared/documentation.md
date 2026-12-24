# Documentation guide

Apply these rules when you add or change a document, an ADR, or the ADR index.

## Where content lives

- ADRs record lasting decisions and their reasons. Include only the details needed to understand or
  follow the decision.
- `docs/` holds only what no feature owns: the documentation index, the development guide, the
  synced guides in `docs/stomme/`, and the ADRs. List any extra documents in `extra_docs` under
  `[exceptions]` in `stomme.toml`. Use project-relative paths under `docs/` outside `docs/stomme/`,
  with no `..` segments. `stomme check` checks each listed path. Extra documents cover checks,
  settings, or local changes and their reasons, such as a record of changes to vendored code.
- `verification/` holds how to check the project: its journeys, laws, and evidence instructions.
  The [verification guide](./verification.md#what-the-project-owns) holds the rules.
- The root README introduces the project and links to the rest. Put topic details in `docs/` and
  link them from the documentation index.
- A published package may keep a usage reference for its public interface in its README. The README
  ships with the package and gives users a direct entry point.

## Adding and changing documents

Do not add a page that explains how a feature works. Write an ADR only for a choice with a lasting
reason and a credible alternative. Every ADR follows the template, with Context, Decision,
Consequences, and Alternatives considered.

## Keeping ADRs current

- Record one decision per ADR. Give separate ADRs to choices you can reverse on their own, even
  when they come from one discussion.
- Edit an ADR in place when its details change. Make the edit in the same change as the code. When
  its choice reverses, write a new ADR that stands on its own. Delete the old file and add it to the
  Retired table.
- When several ADRs split one choice into parts you cannot reverse on their own, merge those ADRs
  into one and retire the others.
- The only status is Accepted. Merging the change approves it, so there is no Proposed stage.
- The metadata is Date and Status only.
- Do not write ticket IDs, benchmark tables, version numbers, or file lists that go stale. Name a
  file only when the decision is about that file, or when it holds the evidence the ADR rests on.

## The index

The index in the ADR folder's `README.md` groups current ADRs by area. Each entry is a list item
that holds only the link `[NNNN: Title](./NNNN-slug.md)`. The link label gives the ADR's number
and title. Write it on one line as `- [NNNN: Title](./NNNN-slug.md)`. Any list marker works, and you
may nest an entry in another list item. Name each ADR file `NNNN-slug.md` with a kebab-case slug.
Its first heading is the level-one heading `ADR NNNN: Title`, written as `# ADR NNNN: Title`. The
index ends with a Retired table that gives each retired ADR's number, title, replacement, and last
commit. Never reuse numbers. Git keeps the history, and `git show <commit>:<folder>/<file>` prints
a retired ADR. `stomme check` checks the index against the files.
