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

A private layout may be 32 MiB, because an embedded picture or model alone can take over half of
that. The server holds at most two uploads and runs one import at a time, so layouts take at most 64
MiB of its memory, however many people upload.

Inside the container, cut out embedded files, images and saved text shapes before KiCad reads the
layout, and never decode them. KiCad uses saved text shapes only if it has their font, and the
container has no fonts. Tell the user what was left out, and that custom fonts may look different.
Also cut indents, empty lines and comments, but never change a string. KiCad gets at most 24 MiB. If
a layout is still larger, also cut drawings on user layers that no view shows. Refuse it if that
isn't enough. A part that is outlined only on a cut layer then gets no case and its pads stay open,
because a missing case never hides a contact. Never cut copper, mask, silkscreen, paste or
fabrication drawings to make a layout fit. The scan must split text exactly as KiCad does, because
an asset it misses would load.

KiCad's parsers disagree about a bare "|" in layouts from before version 20240706: most read it as a
letter, but some split the word there. So put quotes around such a word before KiCad reads it, and
refuse the layout if the word names an entry.

KiCad skips some brackets that it does not expect, so it can read an entry at another depth than the
scan does, or without its bracket. So also put quotes around a bare word that names an embedded
file, image or saved text shape, and count footprints at every depth.

A preview has at most 2,000 footprints, 12,000 pads and 64,000 points around drilled holes, and 32
MiB of output. It may use 50 seconds of processor time and 1 GiB of memory. Count footprints before
KiCad reads the layout, because each empty one takes it several kilobytes. Every limit is fixed, and
a refusal names the one that was reached. Raise a limit only after measuring the import and the
drawing of a board near it.

If KiCad can't close the outline of a private layout, offer an estimate and show its size. The
estimate is what the outermost closed stroke encloses, less the closed cutouts inside it. A closed
line around a numbered pad is no cutout. Refuse the layout if no single stroke encloses every pad.
If no stroke lies on the edge layer, offer a rectangle around the footprints, tracks and copper
areas, with 1 mm to spare, and say that the real board can have another size and shape. Many layouts
are shared before their edge is drawn: 7 of 100 random public ones had none. Use the estimate only
for the bytes the user was asked about, and label the preview. Never raise KiCad's own joining
distance, because that moves other corners. A measured import estimates an outline only if the owner
names the exact bytes for that run. The first run of a blind trial and published boards never do.

## Consequences

A hostile repository cannot reach the network or the owner's keys during an import. Imports need a
container runtime on the owner's machine.

## Alternatives considered

Importing on the host would be simpler but would trust every repository we import.

Refusing layouts with embedded assets would need no scan, but KiCad embeds fonts and models in
ordinary boards.

Estimating an outline without asking would hide a fault in the user's file.
