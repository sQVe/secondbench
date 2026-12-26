# ADR 0004: Use real open KiCad boards

**Date**: 2026-12-05\
**Status**: Accepted

## Context

The project wants many boards. Generated boards look plausible but fail engineering review; the best
model passed under one in ten hardware-engineering benchmark tasks.

## Decision

Only the owner publishes boards and cases, using real open-hardware KiCad projects. Learners open
only these boards, and someone checks each one first.

Never offer to import a learner's own layout. The app opens only finished board packs. The importer
is a separate command-line tool that the owner runs.

Add an importer rule only for a fault in how a file is read, not for one more kind of part.

## Consequences

Topology and part choices are realistic because they are real designs. Phones and consoles have no
open KiCad sources yet. Someone who wants to practise on their own board has to wait until it is in
the library, which needs an open licence and a check.

## Alternatives considered

AI-generated whole boards are not realistic enough for repair training.

Letting learners import any layout would give far more boards. But a layout often does not say how
big a part is, or that it is there at all, and a wrong body makes the probe name the wrong contact.
On ten new boards, our rules got 3 right enough. With a language model that named each part and
right answers to its questions, it was 4, where we needed 7. A learner cannot tell which boards
those are.

More importer rules for more kinds of parts would need no input from anyone. But in two blind trials
on new boards, the rules gave 56% and 64% of the bodies right, and more rules fixed little beyond
the boards at hand.
