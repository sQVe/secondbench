# Structure guide

Apply these rules when you add, move, or name production code: its modules, folders, files, roles,
and layers. A project keeps its module table, role paths, and layers in `stomme.toml`.

## Modules and the table

- A capability module owns one job, such as a store, a parser, or a client for an outside service.
  The project chooses its name.
- The table lists each module and the modules it may use. Put a new shared production file in a
  listed module, or add a row in the same change.
- Test support under `tests/` needs no module row when it is outside the source root. In a package,
  put `tests/` beside `src/`. Without a `package.json`, the module-table check treats a file's
  nearest `src/` ancestor as its source root.
- An edge that keeps the table's directions is a table edit. An edge that reverses a listed direction
  needs a project ADR.
- When the check reports a use, fix the import or update the table instead of silencing the check.
- A project keeps a table only when its full check enforces it. The table lives in `stomme.toml`
  alone. Do not copy it into an ADR or another file.

## Rows

- A row claims one file or one folder by its path. A folder row claims every file below it, except
  the files that a row with a longer path claims.
- Every path in a row exists.
- A row is closed or open. Other modules use a closed folder module through its entry file and the
  files its row lists as public. Every file in an open module is public.
- Name a folder module's entry file after its folder, as
  [Folders and entry files](#folders-and-entry-files) says. The row does not name it.

## Dependency direction

- Modules that hold pure rules use no I/O module and do no I/O themselves. The caller reads the
  clock, randomness, and the environment and passes them in as facts.
- The import check cannot detect direct I/O in a pure module, such as a call to `Date.now()`.
- I/O modules use pure modules, not each other. They reach each other through the effect mechanism
  in [Narrow effects](#narrow-effects).
- A module imports another module only through the files that module makes public.
- Roles add default directions between their paths, as [Roles](#roles) says. A row cannot allow an
  edge that a role direction forbids.
- Module boundaries need no interfaces.

## Code placement

- Keep feature code with its feature. Move code to a shared module only once two existing consumers
  need it.
- Types live in the module that owns them, not in a catch-all file, as
  [No catch-all files](#no-catch-all-files) says.

## Folders and entry files

- A module stays a flat file until it owns two production source files. Then make it a folder and
  name its entry file after the folder. Count only the module's own production files. A file claimed
  by a row with a longer path counts toward that row's module.
- When you flatten `x/x.ts` to `x.ts`, move or rename the remaining `x/` folder if production files
  sit directly inside it. The `entry-outside-folder` rule applies no matter which rows own those
  files.
- The entry file for `report/` is `report/report.ts`. Source folders hold no `index` files.
- Other modules use a folder module as [Rows](#rows) says. Tests may use private files.
- An entry file may re-export the public API from the module's other files.
- A folder that only groups modules is not a module and has no entry file.

## Owners and coordinators

- An owner is a user-facing noun for behavior that changes on its own, whether an entity or a
  capability. Use the same noun for it in every module.
- Infrastructure that belongs to no feature has its own owner noun, such as `lock` or `clock`.
- An owner may have several files, one per behavior that changes on its own, such as parsing,
  transitions, and effects. Keep a resource's lifetime or one state machine in one file.
- An owner's files may stay flat beside other files. Group them when the folder gets
  crowded, as [Crowded folders](#crowded-folders) says.
- An entry file is the module's coordinator. It holds the public API, dispatch, lifecycle, and the
  order that must stay central. It holds no owner-specific behavior. A feature edits it only to
  register a command, action, or layout slot, or to change a public contract.

## No catch-all files

- Do not add `types`, `utils`, `helpers`, or `common` files.
- Do not add a file that only re-exports, except a module's entry file.
- Do not split a module by kind of code, such as `types`, `handlers`, and `parsers`. Code lives
  with the owner it serves.

## File names

Casing:

- Use camelCase for TypeScript files. Use PascalCase only when the file mainly exports one class
  with the same name, or one component that a selected layer names in PascalCase.
- Use kebab-case under `docs/`. ADR file names follow [The index](./documentation.md#the-index).
- Use uppercase file names only when an outside convention requires them, such as `LICENSE`,
  `README.md`, and `TEMPLATE.md`.

Naming inside a module:

- Use one noun for one concept inside a module. Flat files about the same concept form one local
  family that shares its noun, such as `report` and `reportIncomplete`, or `verify` and
  `verifyDecisions`.
- Do not repeat a folder's noun in files inside that folder, because the path already states it.
  Write `feedback/diff.ts`, not `feedback/feedbackDiff.ts`. Only the entry file repeats it.
- Do not name a file by reversing its module's name, such as `captureReview` beside
  `reviewCapture`.
- A singular noun alone names what the file holds, such as `record`. A plural noun alone names a
  collection.
- Keep an established domain phrase when it matches a config key or an exported concept, such as
  `allowedModels`. The owner noun does not need to come first in every name.

Renaming:

- Rename an existing file only for a real ambiguity. Check active unlanded work and the file's
  importers first. Make the rename its own small change.

## Roles

The shared roles are exactly `core`, `ui`, `kit`, `app`, and `cli`. A project maps each role it has
to one path in the `[roles]` table of `stomme.toml`. A project may have any subset, so the table
says whether it has an app, a command line tool, both, or neither.

- `core` holds the domain: its types, rules, and the I/O that every entry point shares. It depends on
  no other role. <!-- role:core -->
- `ui` holds the project's views and UI state. It depends on `core` and
  `kit`. <!-- role:ui -->
- `kit` holds reusable UI building blocks with no domain logic, such as wrapped components. It
  depends on no other role. <!-- role:kit -->
- `app` is the graphical entry point. It wires effects and owns the app's lifetime. It may depend
  on every other role. <!-- role:app -->
- `cli` is the command line entry point. It depends on `core` and on no UI role. <!-- role:cli -->

Code uses a role's name in the language's normal case. A project names its own capability modules
inside a role, as [Modules and the table](#modules-and-the-table) says.

The import check enforces these directions between role paths, with or without module rows. A file
belongs to the role whose path holds it. These directions do not apply to code outside every role
path. The check follows relative paths in `import` and `export` statements, `import()` with a
literal path, and import types. It does not follow `require()`, `import x = require()`, or an
import of another workspace package by name. A role's folder may have any name.

A project whose parts do not fit the five roles must map its paths to the closest ones, or leave a
part outside every role.

## Layers

- Layers only add or narrow rules, with two exceptions: one selected layer may replace a default
  mechanism, and a layer may replace another layer's rule where that rule allows it. Each rule has
  one owner and one ID, so combining layers cannot create competing definitions of a rule.
- A language guide may hold default mechanisms under one heading for packages that do not import a
  layer's package. In a package that imports that layer's package, the layer may replace the
  section. The layer may replace nothing else in a shared or language guide. At most one selected layer replaces each default, so
  two layers that replace the same one conflict.
- A layer's rule may allow a layer that requires the rule's layer to replace that rule in named
  roles.
- Conflicts count in both directions, even when only one layer declares the conflict.
- A layer that requires another layer does not add it. A missing required layer is an error, so the
  project controls the selection.
- Layer order never changes meaning.
- When the CLI detects a framework whose layer is missing, `layer-declared` reports it. Only layers
  with a detection signal take part in this check.

An unknown or repeated layer, or a layer without a required layer, is a broken installation.

## Narrow effects

- A module names only the effects it uses. Its signature shows the effects that its mechanism
  represents as requirements.
- Code that uses an effect does not build its production version.
- A long-running effect is a network call, a child process, or a wait loop. It accepts a
  cancellation signal that its owner sets.
- Reading the environment is an effect that a module names.

## Crowded folders

- Before you add a file, name its owner and the folder that owner belongs in. Do not follow the
  neighbouring files.
- A folder holds at most 20 names. A name is the part of a file name before the first dot, in any
  case, so `menu.ts`, `menu.test.ts`, and `menu.css` are one name. TypeScript, JavaScript, and CSS files count, also in test
  folders. Declaration files and skipped folders, such as `fixtures/` and `dist/`, do not.
- `stomme check` adds up the names over 20 in every folder and fails when a change raises that total
  against the target branch. A project that the target branch does not hold passes. A folder that was already crowded passes until it grows. Moving or
  splitting it passes too.
- To make room, move files that only one module uses into that module's folder. Group the rest by
  purpose, such as `controls/` and `overlays/`, in a folder that needs no entry file. Do not make a
  folder only to pass the check.
- The check counts names. Review asks whether code sits in the right role and whether a folder's
  name says what it holds.
- For shared code, review traces each export to its production callers. Move code with one
  production caller back to that caller.
- For running state, such as a timer, a queue, or an open handle, review names the owner that starts
  and stops it.
