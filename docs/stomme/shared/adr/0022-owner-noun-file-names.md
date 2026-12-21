# ADR 0022: Name files for their owner noun

**Date**: 2026-12-18\
**Status**: Accepted

## Context

File names that mix word orders inside one module hide which file is the entry and which files
belong together. A strict rule that puts the owner noun first in every name fixes mixed modules, but
it makes some established names worse. A name such as `incompleteReport` becomes `reportIncomplete`,
and a reader can no longer tell the owner from the name.

## Decision

Use one noun for one concept inside a module. Flat files about the same concept form a local family
that shares its noun. Do not repeat a folder's noun in files inside that folder, because the path
already states it. Only the entry file repeats it. Rename an existing file only for a real
ambiguity, as its own small change. The [structure guide](../structure.md#file-names) holds the
rules for file names.

## Consequences

A reader finds a concept under one noun. Choosing a noun for a concept requires judgment, and two
slices can pick different nouns for one feature. File names repeat across folders, such as
`feedback/diff.ts` and `review/diff.ts`. A reader then needs the path to tell them apart in an
editor tab or a stack trace.

## Alternatives considered

An owner noun first in every file name made established names worse, such as `incompleteReport`
turning into `reportIncomplete`. The local-family rule already keeps one concept's files together.

Repeating the owner noun in every file inside a folder, such as `feedback/feedbackDiff.ts`, makes
every name longer without adding anything the path does not already show.

A check that each noun family sits in its owner's folder flagged correct families, such as `verify`
beside `verifyDecisions`, because a name-prefix match cannot tell them apart. Projects recorded most
reports as violations instead of moving files.

Renaming a file whenever a feature edits it also updates its importers and tests. That increases the
chance of merge conflicts with other branches.
