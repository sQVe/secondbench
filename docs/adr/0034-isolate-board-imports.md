# ADR 0034: Import third-party boards in an isolated container

**Date**: 2026-12-05\
**Status**: Accepted

## Context

Boards come from third-party KiCad repositories ([ADR 0004](./0004-open-kicad-boards-first.md)).
Their files are untrusted input to the importer.

## Decision

All imports run in a container with no network and no secrets. A private layout gets no pack mounts
or STEP conversion. Run one job at a time in a resource-limited systemd scope. Reject the import if
isolation fails. Cap input, geometry and output before handing the result to the viewer.

A private layout may be 16 MiB. Inside the container, cut out embedded files and images before KiCad
reads the layout, and never decode them. Tell the user what was left out, and that custom fonts may
look different. KiCad gets at most 8 MiB. If a layout is still larger, also cut drawings on user
layers that no view shows. Refuse it if that isn't enough. A part that is outlined only on a cut
layer then gets no case and its pads stay open, because a missing case never hides a contact. Never
cut copper, mask, silkscreen, paste or fabrication drawings to make a layout fit. The scan must
split text exactly as KiCad does, because an asset it misses would load.

Refuse a private layout whose outline is open. If its only fault is one gap of at most 0.05 mm
between two ends whose strokes overlap, offer to close it. Close it only for the bytes the user was
asked about, with one straight line inside the container, and label the preview as an estimate.
Never raise KiCad's own joining distance, because that moves other corners. Refuse the gap if
another end or stroke is near it, or if any outline touches itself or another. A measured import
closes a gap only if the owner names the exact bytes for that run. Published boards never close one.

## Consequences

A hostile repository cannot reach the network or the owner's keys during an import. Imports need a
container runtime on the owner's machine.

## Alternatives considered

Importing on the host would be simpler but would trust every repository we import.

Refusing layouts with embedded assets would need no scan, but KiCad embeds fonts and models in
ordinary boards.

Closing small gaps without asking would hide a fault in the user's file.
