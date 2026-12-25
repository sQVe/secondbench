"""Describe each footprint for a model that names parts. Leave out what does not identify the part."""

from itertools import islice, takewhile
import json
from math import cos, sin
import re

import pcbnew as k

VARIANTS, PADS, SHAPES, TEXTS, MODELS = 12, 44, 14, 8, 4
# A drawing can have millions of points. These bounds keep the time and memory of an import nearly the same.
ITEMS, BOARD_ITEMS, POINTS = 2_000, 20_000, 100
# The longest text of a known board has about 6,000 characters.
LONGEST = 20_000
# Any other field can say who made the board or where a part sits.
FIELDS = re.compile(
    r"descr|manufact|mfr|mfg|^mf$|^mp$|mpn|(^|[\s_])part[\s_]?(number|no|type|rev|name)?[\s#]*$|\bpn\b|_pn$|p/n|sku|lcsc|jlc|digi-?key|mouser|supplier|package|footprint|height"
    r"|function|voltage|current|rated|rating|dielectric|tolerance|temperature|power|resist|capacit|induct|type|category"
    r"|family|standard|number_of_positions|sim\.(device|pins?|type)", re.I)  # fmt: skip
# A reference can repeat the name of a net, so only these usual letters go through.
LETTERS = re.compile(
    r"(AE|A|BT|BZ|B|CONN|CON|CN|CR|C|DS|D|E|FAN|FB|FD|FID|F|GDT|G|H|IC|JP|J|K|kibuzzard|LED|LD|LOGO|LS|L|MH|MK|MX|M|NT"
    r"|PS|P|Q|REF|RN|RP|RV|R|SW|S|TB|TH|TP|TR|T|USB|U|V|W|XO|X|Y|Z)(?![A-Z])", re.I)  # fmt: skip
PATH = re.compile(r"""\b[a-z]:[\\/]|\\|file:|\$\{|(^|[^\w.:/])(~|\.{1,2})?/\w[^/]*/""", re.I)
KINDS = {
    k.PAD_ATTRIB_SMD: "smd", k.PAD_ATTRIB_PTH: "hole", k.PAD_ATTRIB_NPTH: "plainhole", k.PAD_ATTRIB_CONN: "edge",
}  # fmt: skip
SHAPE_NAMES = {
    k.SHAPE_T_SEGMENT: "line", k.SHAPE_T_RECT: "rect", k.SHAPE_T_ARC: "arc", k.SHAPE_T_CIRCLE: "circle",
    k.SHAPE_T_POLY: "poly", k.SHAPE_T_BEZIER: "curve",
}  # fmt: skip
ATTRIBUTES = (
    (k.FP_SMD, "smd"), (k.FP_THROUGH_HOLE, "through_hole"), (k.FP_BOARD_ONLY, "board_only"),
    (k.FP_EXCLUDE_FROM_POS_FILES, "exclude_from_pos_files"), (k.FP_EXCLUDE_FROM_BOM, "exclude_from_bom"),
)  # fmt: skip


def short(nanometres):
    """Return a length in millimetres. A turned part is off by a nanometre, so leave that out before rounding."""
    return round(round(nanometres, -1) / 1_000_000, 2) + 0.0


def public(text, longest):
    """Return the start of a text, up to a path. A path can hold the name of a person, also with spaces."""
    words = text[:2000].split(" ")
    return " ".join(takewhile(lambda word: not PATH.search(word), words))[:longest].strip()


def outline_points(item):
    shape = item.GetShape()
    if shape in (k.SHAPE_T_SEGMENT, k.SHAPE_T_RECT):
        return [item.GetStart(), item.GetEnd()]
    if shape == k.SHAPE_T_ARC:
        return [item.GetStart(), item.GetArcMid(), item.GetEnd()]
    if shape == k.SHAPE_T_CIRCLE:
        return [item.GetCenter(), item.GetEnd()]
    if shape == k.SHAPE_T_BEZIER:
        return [item.GetStart(), item.GetBezierC1(), item.GetBezierC2(), item.GetEnd()]
    polygon = item.GetPolyShape()
    if not polygon.OutlineCount():
        return []
    line = polygon.Outline(0)
    count = line.PointCount()
    return [line.CPoint(i) for i in range(0, count, count // POINTS + 1)]


def pad_facts(footprint):
    facts = []
    for pad in islice(footprint.Pads(), PADS):
        place, size = pad.GetFPRelativePosition(), pad.GetSize()
        turned = round(pad.GetFPRelativeOrientation().AsDegrees() / 90) % 2
        width, height = (size.y, size.x) if turned else (size.x, size.y)
        drill = pad.GetDrillSize().x
        facts.append([pad.GetNumber()[:12], KINDS[pad.GetAttribute()], short(place.x), short(place.y),
                      short(width), short(height), *([short(drill)] if drill else [])])
    return facts


def drawing_facts(footprint, references):
    layers, texts = {}, []
    center, turn = footprint.GetPosition(), footprint.GetOrientation().AsRadians()

    def local(place):
        x, y = place.x - center.x, place.y - center.y
        return short(x * cos(turn) - y * sin(turn)), short(x * sin(turn) + y * cos(turn))

    for item in islice(footprint.GraphicalItems(), ITEMS):
        if isinstance(item, k.PCB_TEXT) and not isinstance(item, k.PCB_FIELD):
            text = "" if item.GetText() in ("%R", *references) else public(item.GetText(), 60)
            if text and len(texts) < TEXTS:
                texts.append(text)
            continue
        if not isinstance(item, k.PCB_SHAPE) or item.GetShape() not in SHAPE_NAMES:
            continue
        name = k.LSET.Name(item.GetLayer()).split(".")[-1]
        places = [local(place) for place in outline_points(item)]
        if name in ("Cu", "Mask", "Paste") or not places:
            continue
        reach = places
        if item.GetShape() == k.SHAPE_T_CIRCLE:
            (x, y), radius = places[0], short(item.GetRadius())
            reach = [(x - radius, y - radius), (x + radius, y + radius)]
        across, down = zip(*reach)
        box = min(across), min(down), max(across), max(down)
        layers.setdefault(name, []).append((SHAPE_NAMES[item.GetShape()], places[:20], box))

    found = {}
    for name, shapes in layers.items():
        left, top, right, bottom = zip(*(box for _, _, box in shapes))
        extent = [box[2] - box[0] + box[3] - box[1] for _, _, box in shapes]
        order = sorted(range(len(shapes)), key=lambda i: -extent[i])[:SHAPES]
        found[name] = dict(
            box=[round(v, 2) for v in (min(left), min(top), max(right), max(bottom))],
            shapes=[[shapes[i][0], *(value for place in shapes[i][1] for value in place)] for i in order],
            count=len(shapes),
        )
    if texts:
        found["text"] = texts
    return found


def variant(footprint):
    fields = {}
    for field in footprint.GetFields():
        name, text = field.GetName(), public(field.GetText(), 300)
        if name not in ("Reference", "Value") and text.strip(" ~*") and FIELDS.search(name):
            fields[name[:60]] = text
    return public(footprint.GetValue(), 60), json.dumps(fields)[:300] if fields else ""


def describe(footprints, absent):
    """Return one description per footprint name, without the parts that the file marks as not fitted."""
    references = {footprint.GetReference() for footprint in footprints}
    groups, drawn = {}, 0
    for i, footprint in enumerate(footprints):
        if i not in absent:
            groups.setdefault(footprint.GetFPIDAsString(), []).append(footprint)
    found = []
    for name, members in groups.items():
        first, variants = members[0], {}
        for member in members:
            letters = LETTERS.match(member.GetReference())
            variants.setdefault(variant(member), set()).update([letters[1]] if letters else [])
        flags = first.GetAttributes()
        drawn += min(len(first.GraphicalItems()), ITEMS)
        part = dict(
            footprint=public(name, 120), descr=public(first.GetLibDescription(), 300),
            tags=public(first.GetKeywords(), 150),
            attr=[word for flag, word in ATTRIBUTES if flags & flag],
            on="back" if first.GetLayer() == k.B_Cu else "front",
            parts=[dict(refs=sorted(letters), value=value, **(dict(fields=fields) if fields else {}))
                   for (value, fields), letters in sorted(variants.items(), key=lambda pair: pair[0])[:VARIANTS]],
            models=[re.split(r"[\\/]", model.m_Filename)[-1][:80] for model in islice(first.Models(), MODELS)],
            pads=pad_facts(first), padCount=len(first.Pads()),
            drawings=drawing_facts(first, references) if drawn <= BOARD_ITEMS else {},
        )  # fmt: skip
        text = json.dumps(part, separators=(",", ":"))
        if len(text) <= LONGEST:
            found.append(dict(package=name, part=text))
    return found
