# ADR 0046: Ask the AI about a footprint once and keep the answer

**Date**: 2026-12-25\
**Status**: Accepted

## Context

People open the same board more than once, and different people open the same open-hardware board.
Each request to the hosted model costs money and sends part data away, although the same question
already has an answer.

## Decision

Keep each accepted answer on the server and reuse it for anyone whose board has the same footprint.
Look there first. Ask the user and the model only about footprints without an answer.

An answer that makes no sense or is cut off counts too. Keep that there was one, or the same part
would cost money each time.

Find an answer by a fingerprint of everything the model would get, made with a secret key. Leave out
what does not describe the part, such as its number on the board, its position and its rotation. If
the name, value, pads or drawings differ, the fingerprint differs too.

Keep only the fingerprint, the kind, the size, the side, whether the part is fitted, the confidence,
and which model and instructions gave the answer. Never keep the layout, its text, the user or the
time. Tell users about this before they agree to send anything.

Never keep a correction from a user here. It holds for that board in that tab, as
[ADR 0044](./0044-ask-about-parts.md) says. A new model or new instructions do not replace answers
by themselves. Only the owner starts a new run, by deleting the saved answers.

## Consequences

Opening the same board again costs nothing, and moving a trace or a part costs nothing. A changed
board costs only its new footprints. Different boards save almost nothing, because a footprint
rarely comes back with the same values and drawings.

A wrong answer returns for everyone until the owner removes it. Someone who opens a board can tell
that its footprints were seen before, but not by whom.

## Alternatives considered

One answer per file would be simpler, but any edit to the board would pay for all of it again.

Keeping user corrections for others would improve answers for free, but one mistake would spread to
every board without anyone noticing.

Keeping nothing is the most private, but it pays for the same answer again and sends the same data
again.
