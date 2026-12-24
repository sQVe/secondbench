# ADR 0016: Name shared code as modules in a project-owned import table

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Agents build features as slices in parallel branches. Each slice adds the shared helper it needs, so
the same helper appears in several files. Shared files also import each other in whichever direction
is convenient. A reader cannot tell which file owns a concept or which files may depend on it.

Each project has its own capabilities, so shared rules cannot name the modules. Shared rules can
only say how a project names its modules and which directions imports between them may take.

## Decision

Shared production code forms a closed list of capability modules. The project owns an import table
that allows one direction between modules. It keeps the list and the table in the `[modules]` table
of `stomme.toml`. Naming the modules and their edges in one place gives every agent the same answer
to "where does this go" and "may this use that". The
[structure guide](../structure.md#modules-and-the-table) holds the rules for modules, and
[Rows](../structure.md#rows) holds the rules for table rows.

## Consequences

One list and one table answer where shared code goes and which modules may depend on it. A folder
row covers a whole folder, so a module with many files needs one row. A new shared module or edge
needs a table change, which adds a step for small helpers. An open module has no private files, so
other modules may come to depend on any of its files.

## Alternatives considered

Layer folders such as `domain/`, `application/`, and `adapters/` say little about who owns a job,
and they invite empty scaffolding.

A row that names only an entry file covers one file when the entry has a different name from its
folder. The rest of the folder then belongs to no module.

A documented copy of the table needs updates whenever the real table changes, though the real table
already gives the answer. One shared list of module names would force names on projects, because
projects own different capabilities.
