"""Bound private previews before native parsing and again before rendering."""

from collections import defaultdict
import re
import sys

RAW_LIMIT = 32 * 1024**2
LAYOUT_LIMIT = 24 * 1024**2
TOKEN_LIMIT = 8_000_000
QUOTED_LIMIT = 100_000
DEPTH_LIMIT = 128
FOOTPRINT_LIMIT = 2000
PAD_LIMIT = 12_000
TRACK_LIMIT = 80_000
OUTPUT_LIMIT = 32 * 1024**2

# The worker gives each of these exit codes its own message.
OUTLINE, DRILLS, LAYOUT, FILE, DEPTH, TOKENS, FOOTPRINTS, PADS, TRACKS, VIAS, LANDS, OUTPUT, NEWER, NO_KICAD = 12, 14, 15, *range(17, 28)

# Split text exactly as KiCad does, or an asset could hide from this scan and still load. KiCad reads
# line by line: a string ends on its own line, "#" starts a comment only at the start of a line, and
# a quote inside a bare word is part of that word. A bare "|" only encloses embedded data.
GAP = rb"[ \t\r]++|\n[ \t\r]*+#[^\n]*+|\n"
WORD = rb"[^ \t\r\n()\"|][^ \t\r\n()|]*+"
STRING = rb'"(?:[^"\\\n]|\\[^\n])*+"'
SPLIT = rb"\((?:%s)*+(%s)?|(\))|((?:%s|%s|%s)++)|\|"
TOKEN = re.compile(SPLIT % (GAP, WORD, GAP, WORD, STRING))
FIELD = re.compile(rb"%s|%s" % (WORD, STRING))
WORDS = rb"%s|(%s)|%s"
TEXT = re.compile(WORDS % (GAP, WORD, STRING))

# In layouts from before this version, "|" is a letter like any other. Some of KiCad's own parsers still split a word
# there, so KiCad must get such a word in quotes, which all of them read alike.
BAR = 20240706
OLD_WORD = WORD.replace(b"|", b"")
OLD_TOKEN = re.compile(SPLIT % (GAP, OLD_WORD, GAP, OLD_WORD, STRING))
OLD_TEXT = re.compile(WORDS % (GAP, OLD_WORD, STRING))
HEADER = re.compile(rb"\(kicad_pcb[ \t\r\n]+\(version (\d{8}|\d)\)")

# KiCad saves the shapes of text in a custom font, but reads them only if it has the font. The container has none.
ASSETS = {b"embedded_files": "files", b"image": "images", b"render_cache": "fonts"}
# KiCad also reads an asset whose name lacks its bracket. In quotes, the name is only text.
UNSAFE = re.compile(rb"\||%s" % b"|".join(ASSETS))
SHAPES = {b"%s_%s" % (owner, shape) for owner in (b"fp", b"gr") for shape in b"line arc circle rect poly curve".split()}
COMMENT = re.compile(rb"[ \t\r]*+#")
INDENT = re.compile(rb"(?:\n[ \t\r]*+(?:#[^\n]*+)?)++")
UNDISPLAYED = re.compile(rb"User\.\d+|(?:Dwgs|Cmts|Eco1|Eco2)\.User")


class Item:
    __slots__ = ("head", "start", "layer")

    def __init__(self, head, start):
        self.head, self.start, self.layer = head, start, None


def quoted(word):
    return b'"' + word.replace(b"\\", b"\\\\").replace(b'"', b'\\"') + b'"'


def without(source, spans, words=()):
    """Cut the spans and put quotes around the words that lie outside them."""
    kept, position = [], 0
    for start, end, word in sorted([*((*span, False) for span in spans), *((*span, True) for span in words)]):
        # An asset can lie inside a drawing that goes too.
        if start < position:
            continue
        # The rest of this line could otherwise become a comment.
        if not word and COMMENT.match(source, end):
            sys.exit(10)
        kept.append(source[position:start])
        if word:
            kept.append(quoted(source[start:end]))
        position = end
    return b" ".join([*kept, source[position:]])


def compact(source):
    """Cut indents, empty lines and comments. No string holds a line break, and KiCad limits the length of a line."""
    return INDENT.sub(b"\n", source)


def reads_bar_as_letter(source):
    header = HEADER.match(source)
    return bool(header) and int(header[1]) < BAR


def undisplayed_layers(rows):
    """Name the user layers no view shows, unless another layer also goes by that name."""
    names, taken = set(), set()
    for row in rows:
        name, kind, *aliases = [field.strip(b'"') for field in FIELD.findall(row)] + [b"", b""]
        (names if kind == b"user" and UNDISPLAYED.fullmatch(name) else taken).add(name)
        taken.update(aliases)
    return names - taken


def scan(source):
    """Find the assets, the drawings by layer, the layer table's rows, what to leave out and the words to quote."""
    stack, assets, drawings, rows, omitted = [], [], [], [], set()
    asset = None
    position = footprints = 0
    old, words = reads_bar_as_letter(source), []
    for count, token in enumerate((OLD_TOKEN if old else TOKEN).finditer(source)):
        if token.start() != position or (count and not stack):
            sys.exit(10)
        if count == TOKEN_LIMIT:
            sys.exit(TOKENS)
        position = token.end()
        head, close, fields = token.groups()
        if old and b"|" in (head or b""):
            sys.exit(10)
        if fields and UNSAFE.search(fields):
            for word in (OLD_TEXT if old else TEXT).finditer(source, token.start(), token.end()):
                if word[1] in ASSETS or b"|" in (word[1] or b""):
                    if len(words) == QUOTED_LIMIT:
                        sys.exit(TOKENS)
                    words.append(word.span())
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
            # Without this entry, the next word would become the name of its parent.
            if head and stack and stack[-1].head is None:
                sys.exit(10)
            stack.append(Item(head, token.start()))
            if len(stack) > DEPTH_LIMIT:
                sys.exit(DEPTH)
            if head in (b"footprint", b"module"):
                footprints += 1
                if footprints > FOOTPRINT_LIMIT:
                    sys.exit(FOOTPRINTS)
            if asset:
                omitted.add(ASSETS[asset.head])
            elif head == b"face":
                omitted.add("fonts")
            elif head in ASSETS:
                asset = stack[-1]
    if stack or not position or position != len(source):
        sys.exit(10)
    return assets, drawings, rows, sorted(omitted), words


def read_layout(source):
    """Return the layout KiCad may read and what was left out, or exit with the reason to refuse it."""
    if len(source) > RAW_LIMIT:
        sys.exit(FILE)
    if b"\0" in source:
        sys.exit(10)
    source = source.strip(b" \t\r\n")
    assets, drawings, rows, omitted, words = scan(source)
    layout = compact(without(source, assets, words))
    if len(layout) > LAYOUT_LIMIT:
        layers = undisplayed_layers(rows)
        layout = compact(without(source, assets + [span for layer, span in drawings if layer in layers], words))
    if len(layout) > LAYOUT_LIMIT:
        sys.exit(LAYOUT)
    return layout, omitted


def saved_by_newer(source, installed):
    """Tell whether the layout names a later KiCad than the installed "major.minor"."""
    saved = re.search(rb'\(generator "pcbnew"\)\s*\(generator_version "(\d+)\.(\d+)', source[:1000])
    return bool(saved) and tuple(map(int, saved.groups())) > tuple(map(int, installed.split(".")[:2]))


def check_counts(board):
    footprints = board.GetFootprints()
    if len(footprints) > FOOTPRINT_LIMIT:
        sys.exit(FOOTPRINTS)
    if sum(len(fp.Pads()) for fp in footprints) > PAD_LIMIT:
        sys.exit(PADS)
    if len(board.GetTracks()) > TRACK_LIMIT:
        sys.exit(TRACKS)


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


def check_outline(outline, width, height):
    if not outline or any(len(ring) < 3 for ring in outline):
        sys.exit(11)
    if not (1 <= width <= 600 and 1 <= height <= 600):
        sys.exit(11)
    if sum(map(len, outline)) > 10_000 or len(outline) > 256:
        sys.exit(OUTLINE)


def check_geometry(result):
    if not 0 < result["thickness"] <= 10:
        sys.exit(11)
    check_outline(result["outline"], result["width"], result["height"])
    for side in (result, result["back"]):
        if len({part["footprintId"] for part in side["parts"]}) != len(side["parts"]):
            sys.exit(11)
        pads = [pad for part in side["parts"] for key in ("pads", "copperOnly") for pad in part.get(key, ())]
        if len({pad["id"] for pad in pads}) != len(pads):
            sys.exit(11)
        if any(not pad["outline"] or len(pad["outline"][0]) < 3 for pad in pads):
            sys.exit(11)
        vertices = sum(len(ring) for p in pads for field in ("outline", "exposed") for ring in p.get(field, ()))
        if len(side["vias"]) > 3000:
            sys.exit(VIAS)
        if vertices > 250_000:
            sys.exit(LANDS)
