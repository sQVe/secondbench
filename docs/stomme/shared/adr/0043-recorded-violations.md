# ADR 0043: Record existing violations in a list that only shrinks

**Date**: 2026-12-18\
**Status**: Accepted

## Context

A project can adopt the shared rules while it still breaks some of them. To report only new breaks,
the check needs a stable identity for each break. One file can break one rule more than once, so a
stored path and rule alone cannot tell the breaks apart. The list cannot record a break without that
identity, because one entry would hide every break of that rule in the file.

## Decision

`stomme check` reads recorded breaks from `[[violations]]` entries in `stomme.toml`. Each entry has
a path, a rule, and a key that names the specific break. The list may only shrink. For a rule that
the CLI checks, fixing a break makes its entry stale. The check fails on that entry until the
project removes it. An entry that the target branch does not record fails too, so a change cannot
record its own new break. The check reads the target as [ADR 0044](./0044-merge-base-comparison.md)
says. It reads only the target's entries and does not validate the rest of the target installation.
When the target branch has no `stomme.toml`, the project is adopting the rules and may record its
existing breaks. The [ratchet guide](../ratchet.md#recorded-violations) holds the entry format and
the [stale entry](../ratchet.md#stale-entries) rules.

## Consequences

A project can adopt the shared rules before it fixes every existing break. Because stale entries
fail the check, the list shrinks as the project fixes breaks of rules that the CLI checks. Every
recorded break needs a stable key, and removing a fixed break's entry is a manual edit.

## Alternatives considered

Requiring a project to fix every break before the first check passes keeps the rules out of old
projects.

Ratchet tools such as Betterer store issue locations and hashes in a committed results file. Keyed
entries give each known break a hand-written identity across shared rules. Comparing against the
target branch stops a change from approving its own new break.
