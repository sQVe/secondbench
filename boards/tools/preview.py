"""Bound private previews before native parsing and again before rendering."""

from collections import defaultdict
import sys

from stackup import layout_tokens


def check_layout(source):
    # KiCad can return just the first board when more data follows it.
    tokens = layout_tokens(source)
    if next(tokens, None) != b"(" or next(tokens, None) != b"kicad_pcb":
        sys.exit(10)
    depth = 1
    head = False
    for token in tokens:
        if depth == 0 or token == b'"' or b"\0" in token:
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


def pad_identities(footprints):
    # Assign occurrences before face filtering so a plated hole keeps one ID on both faces.
    groups = defaultdict(list)
    for i, footprint in enumerate(footprints):
        for j, pad in enumerate(footprint.Pads()):
            position = pad.GetPosition()
            groups[pad.m_Uuid.AsString()].append((position.x, position.y, i, j))
    result = {}
    for source, locations in groups.items():
        if len(locations) > 1:
            for index, (_, _, i, j) in enumerate(sorted(locations)):
                result[i, j] = dict(id=f"{source}:{index}", sourceId=source)
    return result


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
        pads = [pad for part in side["parts"] for pad in part["pads"]]
        if len({pad["id"] for pad in pads}) != len(pads):
            sys.exit(11)
        if any(not pad["outline"] or len(pad["outline"][0]) < 3 for pad in pads):
            sys.exit(11)
        if len(side["vias"]) > 3000 or sum(len(ring) for p in pads for ring in p["outline"]) > 60000:
            sys.exit(12)
