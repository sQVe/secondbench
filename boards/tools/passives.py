"""Size two-terminal chips from the code or size in their name, once their lands agree (millimetres, Y down)."""

import re

from land_patterns import fit
from leadless import agreed, corner_frame, length_width, outlines, split

# Each inch code with the metric code and the size of the same chip.
_CHIPS = {
    "01005": ("0402", (0.4, 0.2)),
    "0201": ("0603", (0.6, 0.3)),
    "0402": ("1005", (1.0, 0.5)),
    "0603": ("1608", (1.6, 0.8)),
    "0805": ("2012", (2.0, 1.25)),
    "0806": ("2016", (2.0, 1.6)),
    "1008": ("2520", (2.5, 2.0)),
    "1206": ("3216", (3.2, 1.6)),
    "1210": ("3225", (3.2, 2.5)),
    "1411": ("3528", (3.5, 2.8)),
    "1806": ("4516", (4.5, 1.6)),
    "1812": ("4532", (4.5, 3.2)),
    "2312": ("6032", (6.0, 3.2)),
    "2010": ("5025", (5.0, 2.5)),
    "2220": ("5750", (5.7, 5.0)),
    "2512": ("6332", (6.3, 3.2)),
    "2917": ("7343", (7.3, 4.3)),
}
_METRIC = dict(_CHIPS.values())
# Words that name a chip, so the digits after them are its size.
_WORDS = {
    *("r", "res", "resistor", "c", "cp", "eia", "cap", "capacitor", "l", "ind", "inductor"),
    *("f", "fuse", "ptc", "ntc", "thermistor", "fb", "bead", "ferrite", "led", "smd", "chip"),
}
_REFERENCES = {"R": "resistor", "F": "resistor", "C": "capacitor", "L": "inductor", "FB": "inductor", "TH": "resistor"}
# IPC-7351 ends the word with a C for a chip. A library can also put the word behind the code.
_CODE = re.compile(r"((?:res|cap|ind|led|fus|bead)c?|cp|fb|[rclf])?(\d{4,5})(?:(metric)|(res|cap|ind|led|fuse|fb|[rclf]))?")
_IPC = re.compile(r"(res|cap|ind|led|fus|bead)c?(\d{4})x\d{2,3}[lmn]?")
_SQUARE = re.compile(r"(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)(?:mm)?")
_CAN = re.compile(r"(?:^|_)(?:c|cp)_elec_(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)(?=$|_)")
_OTHER = {
    *("array", "network", "trimmer", "trim", "melf", "minimelf", "sod", "sot", "elec", "radial", "axial"),
    *("sw", "switch", "button", "socket", "holder", "header", "conn", "connector", "jumper"),
    *("crystal", "antenna", "heatsink"),
}
# Shares of the length, from KiCad's footprints with room for hand soldering: how much of each end lies
# on its land, and how far the lands reach. The last is the breadth of the lands against the chip.
_SEAT = (0.1, 0.4)
_REACH = (1, 3.3)
_BREADTH = (0.85, 2.3)
# Moulded tantalum parts stand on folded leads that are narrower than the case.
_NARROW = 0.5
_MOULDED = {(3.2, 1.6), (3.5, 2.8), (6.0, 3.2), (7.3, 4.3)}
# The sizes that lands alone can tell apart, and the usual lands for them: the distance between their middles as a share
# of the length, their breadth as a share of the width, then their gap and their reach as shares of the length. The
# ranges lie around those of KiCad's own footprints. Lands within the last factor of a second size name neither.
_COMMON = [_METRIC[code] for code in ("1005", "1608", "2012", "3216")]
# Lands for this size also suit a tantalum capacitor of 3528, so they name neither.
_BROADER = _METRIC["3225"]
_USUAL = (0.85, 1.2), (0.85, 1.35), (0.35, 0.72), (1.2, 1.95)
_BETWEEN = 1.08
_LETTERS = {"a": "3216", "b": "3528", "c": "6032", "d": "7343"}
# Millimetres. The least land under each end and past it, then how far a drawing may stray from the size
# it confirms, and from one it only orients.
_HEEL = 0.12
_TOE = 0.1
# This much land under an end carries a chip of any length.
_AMPLE = 0.5
_MATCH = 0.15
_NEAR = 0.25


def surface_can(part, pads):
    """Fit an electrolytic can to the diameter and height in its name. Its square base is a little wider."""
    stated = _CAN.search(split(part["package"])[1])
    if not stated or not re.match(r"C\d", part["reference"], re.I):
        return None
    lands = [p for p, d in zip(pads, part["pads"]) if not d["drill"]]
    numbers = {d["number"] for d in part["pads"] if not d["drill"]}
    # Holes for a leaded part can share the footprint, as long as they repeat its two contacts.
    if len(lands) != 2 or len(numbers) != 2 or not {d["number"] for d in part["pads"]} <= numbers:
        return None
    found = lands_along(lands)
    diameter, depth = map(float, stated.groups())
    if not found or not 1 <= depth <= 2 * diameter:
        return None
    axis, (x, y), gap, reach, breadth = found
    side = diameter + 0.3
    if rests((side, side), gap, reach) and breadth <= side:
        return fit("capacitor", "stated-size", (x - side / 2, y - side / 2, x + side / 2, y + side / 2), axis=axis)


def words(item):
    return [word for word in re.split(r"[^a-z0-9.]+", item) if word]


def coded_sizes(tokens):
    """List the sizes that every code in the name allows, or None without a code.

    An inch code can also be the metric code of a much smaller chip, so both stay possible here.
    """
    readings = []
    for i, token in enumerate(tokens):
        if ipc := _IPC.fullmatch(token):
            readings.append({_METRIC.get(ipc[2])})
            continue
        code = _CODE.fullmatch(token)
        if not code:
            continue
        # Digits after an unknown word can belong to the name of a series.
        follows = i == 0 or tokens[i - 1] in _WORDS or bool(readings)
        if not code[1] and not code[4] and not follows:
            continue
        sizes = {_METRIC.get(code[2])}
        if not code[3]:
            sizes.add(_CHIPS.get(code[2], (None, None))[1])
        if sizes != {None}:
            readings.append(sizes)
    return set.intersection(*readings) - {None} if readings else None


def case_letter(item):
    """Read the case letter of a tantalum capacitor. Makers agree on these four and not on the later ones."""
    stated = re.search(r"(?<![a-z])tant(?:al|alum)?[-_ ](?:case|size)?[-_ ]?([a-d])(?![a-z\d])", item)
    return {_METRIC[_LETTERS[stated[1]]]} if stated else None


def family(tokens, reference):
    """Name the part from its designator. A footprint for an LED proves itself under any designator."""
    letters = re.match(r"(?:R|F|C|L|FB|TH)(?=\d)", reference.upper())
    named = any(re.match(r"led(?:$|c?\d)|\d{4}led$", token) for token in tokens)
    if named and not (letters and letters[0] in "RC"):
        return "led"
    return _REFERENCES[letters[0]] if letters else None


def lands_along(pads, uneven=False):
    """Return the axis, the middle, the gap, the reach and the breadth of two matching lands.

    Under a polarised part the breadth of the two may differ.
    """
    axis = int(abs(pads[0][0] - pads[1][0]) < 0.05)
    a, b = sorted(pads, key=lambda p: p[axis])
    along = 1 - axis
    level = abs(a[along] - b[along]) < 0.05
    compared = (axis + 2,) if uneven else (2, 3)
    alike = all(abs(a[i] - b[i]) <= 0.05 + 0.1 * min(a[i], b[i]) for i in compared)
    near, far = b[axis] - b[axis + 2] / 2, b[axis] + b[axis + 2] / 2
    start, end = a[axis] - a[axis + 2] / 2, a[axis] + a[axis + 2] / 2
    if not level or not alike or near <= end:
        return None
    middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    return axis, middle, near - end, far - start, max(a[along + 2], b[along + 2])


def unnamed_chip(kind, lands, silk):
    """Fit the one common size whose usual lands these are, for a part that has no name at all."""

    def usual(size, slack=1):
        gap, reach, breadth = lands[2:]
        shares = (gap + reach) / 2 / size[0], breadth / size[1], gap / size[0], reach / size[0]
        return all(low / slack <= share <= high * slack for share, (low, high) in zip(shares, _USUAL))

    near = [size for size in (*_COMMON, _BROADER) if usual(size, _BETWEEN)]
    if len(near) != 1 or near[0] == _BROADER or not usual(near[0]) or contradicted(near[0], silk, *lands[:4]):
        return None
    return chip_on(kind, "paired-pads", near[0], *lands[:2])


def seated(length, gap):
    end = (length - gap) / 2
    return min(_SEAT[0] * length, _AMPLE) - 1e-6 <= end <= _SEAT[1] * length


def rests(size, gap, reach):
    """Tell whether both ends of a chip lie on metal that is neither too short nor made for another length."""
    length = size[0]
    return (
        length >= gap + 2 * _HEEL
        and reach >= length + 2 * _TOE
        and seated(length, gap)
        and _REACH[0] <= reach / length <= _REACH[1]
    )


def as_broad(size, breadth, moulded):
    least = _NARROW if moulded and size in _MOULDED else _BREADTH[0]
    return least <= breadth / size[1] <= _BREADTH[1]


def drawn_spans(lines, axis, middle):
    """List the length and breadth of outlines and corner marks around the middle of the lands."""
    boxes = {*outlines(lines), corner_frame(lines)} - {None}
    return [span(box, axis) for box in boxes if centered(box, middle)]


def centered(box, middle):
    return all(abs((box[i] + box[i + 2]) / 2 - middle[i]) <= 0.1 for i in (0, 1))


def span(box, axis):
    return box[axis + 2] - box[axis], box[3 - axis] - box[1 - axis]


def differs(size, drawn):
    return max(abs(a - b) for a, b in zip(size, drawn))


def stated_way(item, tokens, drawn, lands):
    """Turn a stated size the way its outline lies. A bare pair of numbers needs exactly that outline."""
    sizes = length_width(item)
    tolerance = _NEAR if sizes else _MATCH / 3
    sizes += [tuple(map(float, size.groups())) for size in map(_SQUARE.fullmatch, tokens) if size]
    size = agreed(sizes)
    if not size:
        return None
    _, _, gap, reach, breadth = lands
    ways = {
        way
        for way in (size, size[::-1])
        if any(differs(way, box) <= tolerance for box in drawn)
        # The lands may end under a moulded part, but it must rest on both.
        and seated(way[0], gap)
        and breadth <= way[1] + _NEAR
        and reach <= way[0] * _REACH[1]
    }
    return ways.pop() if len(ways) == 1 else None


def drawn_chip(kind, sizes, envelope, axis, middle):
    """Keep the drawing as the body when a size confirms it. One that is only too narrow gives way to the size."""
    if not envelope or not centered(envelope, middle):
        return None
    length, breadth = span(envelope, axis)
    if any(differs(size, (length, breadth)) <= _MATCH for size in sizes):
        return fit(kind, "fabrication", envelope, axis=axis)
    wider = [size for size in sizes if abs(size[0] - length) <= _MATCH and size[1] > breadth]
    return chip_on(kind, "size-code", wider[0], axis, middle) if len(wider) == 1 else None


def chip_on(kind, evidence, size, axis, middle):
    half = size[::-1] if axis else size
    box = [middle[i] + sign * half[i] / 2 for sign in (-1, 1) for i in (0, 1)]
    return fit(kind, evidence, box, axis=axis)


def contradicted(size, silk, axis, middle, gap, reach):
    """Tell whether an outline that both lands stick out of, and so is a case, has another size."""
    spans = drawn_spans(silk, axis, middle)
    return any(gap < drawn[0] < reach - 0.1 and differs(size, drawn) > _NEAR for drawn in spans)


def sized_chip(part, pads, fab, silk, envelope):
    """Fit a chip to its size code. Return False when a code contradicts the lands, None without an opinion."""
    item = split(part["package"])[1]
    tokens = words(item)
    kind = family(tokens, part["reference"])
    if not kind or _OTHER.intersection(tokens):
        return None
    sizes = coded_sizes(tokens)
    if sizes is None and kind == "capacitor":
        sizes = case_letter(item)
    refused = None if sizes is None or fab else False
    lands = lands_along(pads, uneven=kind == "capacitor" and bool(_MOULDED.intersection(sizes or ())))
    if not lands:
        return refused
    axis, middle, gap, reach, breadth = lands
    if not item:
        # Coils come in too many sizes, and a fuse was never measured.
        told = re.match(r"(?:R|C|FB)\d", part["reference"], re.I)
        return unnamed_chip(kind, lands, silk) if told and not fab and not part.get("labelled") else None

    if sizes is None:
        way = stated_way(item, tokens, drawn_spans(fab or silk, axis, middle), lands)
        held, evidence = [way] if way else [], "stated-size"
    else:
        resting = [size for size in sizes if rests(size, gap, reach)]
        held = [size for size in resting if as_broad(size, breadth, kind == "capacitor")]
        evidence = "size-code"
        narrow = [size for size in resting if breadth < _BREADTH[0] * size[1]]
        if narrow and not held:
            # The code gives the right length, so narrow lands do not prove it wrong.
            clash = any(contradicted(size, silk, axis, middle, gap, reach) for size in narrow)
            return refused if clash else None
    if fab:
        return drawn_chip(kind, held, envelope, axis, middle)
    if len(held) != 1 or (sizes and contradicted(held[0], silk, axis, middle, gap, reach)):
        return refused
    return chip_on(kind, evidence, held[0], axis, middle)
