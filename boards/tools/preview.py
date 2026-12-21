"""Bound private previews before native parsing and again before rendering."""

import sys

from stackup import layout_tokens


def check_layout(source):
    # KiCad can return just the first board when more data follows it.
    tokens = layout_tokens(source)
    if next(tokens, None) != b"(" or next(tokens, None) != b"kicad_pcb":
        sys.exit(10)
    depth = 1
    for token in tokens:
        if depth == 0 or token == b'"' or b"\0" in token:
            sys.exit(10)
        if token == b"(":
            depth += 1
            if depth > 128:
                sys.exit(12)
        elif token == b")":
            depth -= 1
        elif token == b"embedded_files":
            sys.exit(13)
    if depth:
        sys.exit(10)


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
