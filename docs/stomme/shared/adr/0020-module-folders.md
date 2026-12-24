# ADR 0020: Grow a module from a file into a folder with an entry file

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Without a rule, features go into a few central files. Agents write most features as slices that run
in parallel branches. When every slice edits the same central file, the branches conflict. A reader
must also scan one long file to find one feature. The conflicts come from editing the same files,
not from file size.

## Decision

A module stays a flat file until it owns two production source files. Then it becomes a folder with
an entry file named after the folder. Owner behavior lives in private files named for their job. The
entry file is the coordinator, and it holds the public API, dispatch, lifecycle, and ordering. The
[structure guide](../structure.md#folders-and-entry-files) holds the rules for folders, and
[Owners and coordinators](../structure.md#owners-and-coordinators) holds the rules for owners.

## Consequences

Parallel slices for different owners edit different files, so they conflict less. The path shows
whether a module is one file or a folder, and coordinators stay short. One feature spans several
small files, so a change opens more files. Adding a second file to a module moves its first file
into a folder, so every use of that file changes. Adding a new command or layout slot still edits
its coordinator once.

## Alternatives considered

Keeping one file per module and relying on review to keep it readable fails, because every parallel
slice would edit the same blocks.

Grouping each feature into one folder across modules puts its store, command line, and UI code
together. Pure and UI code would then share one folder, so the import table could no longer tell
them apart.
