"""Bound private previews before native parsing and again before rendering."""

from collections import defaultdict
import re
import sys

from stackup import layout_tokens


def check_layout(source):
    # KiCad can return just the first board when more data follows it.
    if b"\0" in source:
        sys.exit(10)
    tokens = layout_tokens(source)
    if next(tokens, None) != b"(" or next(tokens, None) != b"kicad_pcb":
        sys.exit(10)
    depth = 1
    head = False
    for token in tokens:
        if depth == 0 or token == b'"':
            sys.exit(10)
        if token == b"(":
            depth += 1
            if depth > 128:
                sys.exit(12)
        elif token == b")":
            depth -= 1
        elif head and token == b"embedded_files":
            if next(tokens, None) != b")":
                sys.exit(13)
            depth -= 1
        head = token == b"("
    if depth:
        sys.exit(10)


def standalone_ids(source, footprints):
    # KiCad invents fresh UUIDs for missing fields on every load. Keep declared UUIDs and
    # legacy eight-digit timestamps. Ordinals are local to this exact layout revision.
    written = set()
    for match in re.finditer(rb'\(\s*(?:uuid|tstamp)\s+"?([0-9a-f-]{36}|[0-9a-f]{8})"?\s*\)', source, re.I):
        value = match[1].decode().lower()
        written.add("00000000-0000-0000-0000-0000" + value if len(value) == 8 else value)

    # Assign occurrences before face filtering so a plated hole keeps one ID on both faces.
    placements = defaultdict(list)
    contacts = defaultdict(list)
    parts = {}
    pads = {}
    for i, footprint in enumerate(footprints):
        key = footprint.m_Uuid.AsString()
        if key in written:
            position = footprint.GetPosition()
            placements[key].append((position.x, position.y, i))
        else:
            parts[i] = f"derived:footprint:{i}"
        for j, pad in enumerate(footprint.Pads()):
            key = pad.m_Uuid.AsString()
            if key not in written:
                pads[i, j] = dict(id=f"derived:pad:{i}:{j}")
                continue
            position = pad.GetPosition()
            contacts[key].append((position.x, position.y, i, j))
    for key, locations in placements.items():
        for index, (_, _, i) in enumerate(sorted(locations)):
            parts[i] = f"{key}:{index}" if len(locations) > 1 else key
    for key, locations in contacts.items():
        if len(locations) > 1:
            for index, (_, _, i, j) in enumerate(sorted(locations)):
                pads[i, j] = dict(id=f"{key}:{index}", sourceId=key)
    return parts, pads


def check_geometry(result):
    if not result["outline"] or any(len(ring) < 3 for ring in result["outline"]):
        sys.exit(11)
    if not (0 < result["thickness"] <= 10 and 1 <= result["width"] <= 600 and 1 <= result["height"] <= 600):
        sys.exit(11)
    if sum(map(len, result["outline"])) > 5000 or len(result["outline"]) > 256:
        sys.exit(12)
    for side in (result, result["back"]):
        if len({part["footprintId"] for part in side["parts"]}) != len(side["parts"]):
            sys.exit(11)
        pads = [pad for part in side["parts"] for key in ("pads", "copperOnly") for pad in part.get(key, ())]
        if len({pad["id"] for pad in pads}) != len(pads):
            sys.exit(11)
        if any(not pad["outline"] or len(pad["outline"][0]) < 3 for pad in pads):
            sys.exit(11)
        vertices = sum(len(ring) for p in pads for field in ("outline", "exposed") for ring in p.get(field, ()))
        if len(side["vias"]) > 3000 or vertices > 60000:
            sys.exit(12)
