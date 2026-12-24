# ADR 0042: Stop crowded folders and large files from growing

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Agents add code one change at a time, in parallel branches, and copy the files next to them. No
single change looks wrong, so review does not see a folder fill up or a file grow to thousands of
lines. A signal that only gives advice does not stop it. A count is also a poor judge: it does not
show ownership, and a low limit forces splits of cohesive files.

## Decision

`stomme check` fails a change that raises the number of names over the folder limit, or the number
of lines over the file limit. It sums each over the project and compares with the target branch.
Projects record no old breaks, because the target branch already holds them. A project may list a
large file in `stomme.toml` with its own limit and a reason. The limits are high enough that few
cohesive files reach them. Smaller file sizes and function size stay review signals, and none of
them fails a check, a merge, or a review step on its own. The
[structure guide](../structure.md#crowded-folders) holds the folder rules, and the
[coding guide](../coding.md#keep-functions-small) holds the file and function sizes.

## Consequences

Folders and files cannot grow without end unnoticed, and an old one does not block unrelated work.
Two branches can together pass a limit, and the next change that adds more fails. Because the check
sums over the project, a cleanup in one place can hide growth in another. An agent can list a file
or raise its number, but the change shows it. The check cannot tell whether code sits in the right
place, so review still judges that.

## Alternatives considered

A failing check on files that share a first word flagged files that do not belong together.

A failing check on helpers that only one module imports flagged entry files and coordinators, and
one new import could change its result.

A fixed limit that also fails old folders and files would need a recorded exception for each, and
two branches that pass alone could break the target branch together.

A limit of 500 lines failed many changes that added a line or two to a cohesive file.

A pull request label for exceptions needs manual work on GitHub and does nothing in a local check.
