# ADR 0020: Build ngspice decks from parsed values only

**Date**: 2026-12-05\
**Status**: Accepted

## Context

libngspice parses deck text and can run shell commands from control blocks. KiCad's own SPICE export
copies raw `Sim.*` text and include paths into the deck, so a hostile board file could inject
commands.

## Decision

The engine builds each deck from parsed board and model values only. No raw text from a KiCad file
reaches ngspice, and we never use the KiCad SPICE export.

## Consequences

A board file cannot inject deck commands. Every SPICE feature a board needs must go through our
circuit description first.

## Alternatives considered

The KiCad SPICE export would give us decks for free, but it passes untrusted text straight to
ngspice.
