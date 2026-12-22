"""Bound private previews before native parsing and again before rendering."""

from collections import defaultdict
import re
import sys

RAW_LIMIT = 16 * 1024**2
LAYOUT_LIMIT = 8 * 1024**2
TOKEN_LIMIT = 4_000_000
DEPTH_LIMIT = 128

# Split text exactly as KiCad does, or an asset could hide from this scan and still load. KiCad reads
# line by line: a string ends on its own line, "#" starts a comment only at the start of a line, and
# a quote inside a bare word is part of that word. Only embedded data contains a bare "|".
GAP = rb"[ \t\r]++|\n[ \t\r]*+#[^\n]*+|\n"
WORD = rb"[^ \t\r\n()\"|][^ \t\r\n()|]*+"
STRING = rb'"(?:[^"\\\n]|\\[^\n])*+"'
TOKEN = re.compile(rb"\((?:%s)*+(%s)?|(\))|((?:%s|%s|%s)++)|\|" % (GAP, WORD, GAP, WORD, STRING))
FIELD = re.compile(rb"%s|%s" % (WORD, STRING))

ASSETS = {b"embedded_files": "files", b"image": "images"}
SHAPES = {b"%s_%s" % (owner, shape) for owner in (b"fp", b"gr") for shape in b"line arc circle rect poly curve".split()}
COMMENT = re.compile(rb"[ \t\r]*+#")
UNDISPLAYED = re.compile(rb"User\.\d+|(?:Dwgs|Cmts|Eco1|Eco2)\.User")


class Item:
    __slots__ = ("head", "start", "layer")

    def __init__(self, head, start):
        self.head, self.start, self.layer = head, start, None


def without(source, spans):
    kept, position = [], 0
    for start, end in sorted(spans):
        # The rest of this line could otherwise become a comment.
        if COMMENT.match(source, end):
            sys.exit(10)
        kept.append(source[position:start])
        position = end
    return b" ".join([*kept, source[position:]])


def undisplayed_layers(rows):
    """Name the user layers no view shows, unless another layer also goes by that name."""
    names, taken = set(), set()
    for row in rows:
        name, kind, *aliases = [field.strip(b'"') for field in FIELD.findall(row)] + [b"", b""]
        (names if kind == b"user" and UNDISPLAYED.fullmatch(name) else taken).add(name)
        taken.update(aliases)
    return names - taken


def scan(source):
    """Find the assets, the drawings by layer, the layer table's rows and what a preview must leave out."""
    stack, assets, drawings, rows, omitted = [], [], [], [], set()
    asset = None
    position = 0
    for count, token in enumerate(TOKEN.finditer(source)):
        if token.start() != position or (count and not stack):
            sys.exit(10)
        if count == TOKEN_LIMIT:
            sys.exit(15)
        position = token.end()
        head, close, fields = token.groups()
        if count == 0 and head != b"kicad_pcb":
            sys.exit(10)
        if fields:
            if len(stack) > 1 and stack[-1].head == b"layer":
                stack[-2].layer = fields.strip(b' \t\r\n"')
            elif len(stack) == 3 and stack[1].head == b"layers":
                rows.append(fields)
        elif close:
            item = stack.pop()
            if item is asset:
                assets.append((item.start, position))
                asset = None
            elif not asset and item.head in SHAPES:
                drawings.append((item.layer, (item.start, position)))
        elif token[0] == b"|":
            if not asset:
                sys.exit(10)
        else:
            stack.append(Item(head, token.start()))
            if len(stack) > DEPTH_LIMIT:
                sys.exit(12)
            if asset:
                omitted.add(ASSETS[asset.head])
            elif head == b"face":
                omitted.add("fonts")
            elif head in ASSETS:
                asset = stack[-1]
    if stack or not position or position != len(source):
        sys.exit(10)
    return assets, drawings, rows, sorted(omitted)


def read_layout(source):
    """Return the layout KiCad may read and what was left out, or exit with the reason to refuse it."""
    if len(source) > RAW_LIMIT:
        sys.exit(15)
    if b"\0" in source:
        sys.exit(10)
    source = source.strip(b" \t\r\n")
    assets, drawings, rows, omitted = scan(source)
    layout = without(source, assets)
    if len(layout) > LAYOUT_LIMIT:
        layers = undisplayed_layers(rows)
        layout = without(source, assets + [span for layer, span in drawings if layer in layers])
    if len(layout) > LAYOUT_LIMIT:
        sys.exit(15)
    return layout, omitted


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
