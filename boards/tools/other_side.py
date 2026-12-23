"""Tell that a part is fitted on the face opposite to that of its own footprint (millimetres, Y down)."""

from math import ceil, cos, hypot, isfinite, radians
import re
from typing import NamedTuple

from cases import Overworked, bounds, limits, spend
from families import family, relabelled, texts, typed
from headers import housing_depth
from housings import around, housing
from land_patterns import fit
from named_cases import all_lands, edges, named_case, redrawn, within
from reconstruct import SOD_BODIES, case_drawing, pad_geometry, reconstruct

# Chosen, not measured: how far from the other face a model may start, as a share of the board. Feet and solder add
# to the depth, and a footprint drawn for a 1.6 mm board can be used on one of 2 mm.
_REACH = 0.25
# A model on its side has no upper end that this file could tell.
_UPRIGHT = 0.1
# Millimetres. Chosen, not measured: the gap that ink leaves around a land, and the gap between two joined strokes.
_CLEAR = 1
_JOINED = 0.1
# The smallest recess of an outline, and how much its depth may change before it is split.
_STEP = 0.1
_SOCKET = re.compile(r"(?<![a-z])socket(?![a-z])")
_REVERSIBLE = re.compile(r"(?<![a-z])reversible(?![a-z])", re.I)
_SOD = re.compile(r"(?<![a-z])sod-?(123|323)(?!\d)")

# Words for pins, or for a board that carries a HAT on its top. HAT itself stands for Hardware Attached on Top, and a
# Zero HAT is a HAT for a Raspberry Pi Zero.
_ON_TOP = re.compile(
    r"\b(?:pins|pinstrips?|pin strips?|[a-z]*(?:header|hdr)s?|males?|plugs?|pogo|hosts?|carriers?|motherboards?"
    r"|(?<!hardware attached on )top|(?:pi)?zero(?!(?: w)? hat\b))\b"
)
# Millimetres, from the Raspberry Pi HAT board mechanical specification for drilled pins.
_PITCH, _TO_HOLE = 2.54, 29
_WIDTH, _DEPTH, _TO_EDGE = 65, 56, 3.5
# Millimetres. Chosen, not measured: how far a pin or a hole, and an edge of the board, may
# lie from its place on the public drawing.
_OFF = 0.1
_TRIM = 0.25


class Model(NamedTuple):
    """How a footprint places one visible 3D model. The importer reads its name and never opens the file."""

    file: str
    z: float
    turn: tuple
    scale: float

    @property
    def name(self):
        return self.file[-200:].replace("\\", "/").rpartition("/")[2].lower()


def upward(model):
    """Return how far the top of a model still points away from the face of its footprint, from 1 to -1."""
    x, y = model.turn
    return cos(radians(x)) * cos(radians(y)) * (1 if model.scale > 0 else -1)


def fits_both(part, other):
    """Tell whether every contact of a part has a surface land on both faces."""
    near, far = ({(p["number"], p["net"]) for p in q["pads"] if p["number"] and not p["drill"]} for q in (part, other))
    every = {p["number"] for q in (part, other) for key in ("pads", "copperOnly") for p in q.get(key, ()) if p["number"]}
    return near == far and len(every) > 1 and {number for number, _ in near} == every


def piece_below(part, other, models, thickness):
    """Return the one 3D model that shows a part on its other face, or None."""
    # A model that the view draws already lies where it belongs.
    if not part["mounted"] or part["models"] or part["layout"]["role"] != "unknown" or not fits_both(part, other):
        return None
    if not all(isfinite(v) for m in models for v in (m.z, *m.turn, m.scale)) or not all(m.scale for m in models):
        return None
    low = [m for m in models if m.z <= -(1 - _REACH) * thickness]
    if len(low) != 1 or low[0].z < -(1 + _REACH) * thickness or upward(low[0]) > _UPRIGHT:
        return None
    # Whatever plugs into a socket is not soldered, so of several models only a single socket tells the face.
    if len(models) > 1 and [m for m in models if _SOCKET.search(m.name)] != low:
        return None
    return low[0]


def body_middles(part, other, case, drawn):
    """Return where the body of a part can have its middle. A body in a cutout does not lie on the other face."""
    boxes = [(other, around([edges(p) for p in pad_geometry(other)]))]
    if case:
        x, y = case["offsetX"], case["offset"]
        boxes.append((other, (x, y, x, y)))
    own = part["layout"]["fabrication"] or part["layout"]["courtyard"]
    boxes += [(face, bounds([p for line in lines for p in line])) for face, lines in ((other, drawn), (part, own)) if any(lines)]
    return [(face, ((a + c) / 2, (b + d) / 2)) for face, (a, b, c, d) in boxes]


def sod_case(part, piece, said):
    """Fit a SOD package between its two lands, if the footprint and its model name one size."""
    sizes = {size for name in (part["package"].lower(), piece.name) for size in _SOD.findall(name)}
    pads = pad_geometry(part)
    if len(sizes) != 1 or not said or said.name != "diode" or len(pads) != 2:
        return None
    length, width = SOD_BODIES[sizes.pop()]
    axis = int(abs(pads[0][0] - pads[1][0]) < abs(pads[0][1] - pads[1][1]))
    a, b = sorted(pads, key=lambda p: p[axis])
    x, y = (a[axis] + b[axis]) / 2, (a[1 - axis] + b[1 - axis]) / 2
    # The leads end on the lands, and the case stays off their far ends.
    ends = b[axis] - b[axis + 2] / 2 <= x + length / 2 < b[axis] + b[axis + 2] / 2
    if not ends or abs(a[1 - axis] - b[1 - axis]) > 0.05:
        return None
    half = (width / 2, length / 2) if axis else (length / 2, width / 2)
    x, y = (y, x) if axis else (x, y)
    return fit("chip", "standard-size", (x - half[0], y - half[1], x + half[0], y + half[1]), axis=axis)


def reached(point, pad):
    """Tell whether a point of a drawing lies at a land."""
    return all(abs(point[i] - pad[i]) <= pad[i + 2] / 2 + _CLEAR for i in (0, 1))


def joined(lines):
    """Join the strokes that touch into pieces of strokes."""
    pieces = []
    for line in lines:
        piece = [[(p["x"], p["y"]) for p in line]]
        apart = []
        for other in pieces:
            spend(len(line) * sum(map(len, other)))
            if any(hypot(a - c, b - d) <= _JOINED for a, b in piece[0] for stroke in other for c, d in stroke):
                piece += other
            else:
                apart.append(other)
        pieces = [*apart, piece]
    return pieces


def sections(stroke):
    """Split the slanted lines of a stroke, so an area can follow them in steps."""
    for (a, b), (c, d) in zip(stroke, stroke[1:]):
        count = min(10, ceil(min(abs(a - c), abs(b - d)) / _STEP)) or 1
        points = [(a + (c - a) * i / count, b + (d - b) * i / count) for i in range(count + 1)]
        yield from zip(points, points[1:])


def recesses(box, strokes):
    """Return the areas at the corners of a box that lie outside the strokes, as strips along x."""
    found = []
    segments = [pair for stroke in strokes for pair in sections(stroke)]
    for i, j in ((0, 1), (2, 1), (2, 3), (0, 3)):
        # Measured inwards from the corner.
        near = [sorted((abs(x - box[i]), abs(y - box[j])) for x, y in pair) for pair in segments]
        spend(len(near) ** 2)

        start = 0
        strips = []
        for reach in sorted({a for pair in near for a, _ in pair if a > 0}):
            free = min(min(b, d) if c <= start else max(b, d) for (a, b), (c, d) in near if a < reach)
            # Half a step, so that rounding does not drop the last step of a line.
            if free < _STEP / 2:
                break
            # Strips of about one depth share the first and deepest, which keeps the case inside its ink.
            if strips and strips[-1][2] - free < _STEP:
                strips[-1][1] = reach
            else:
                strips.append([start, reach, free])
            start = reach
        for left, right, free in strips:
            # Neighbours share a rounded edge, so no sliver of the case stands between them.
            low, high = sorted(round(box[i] + (v if i == 0 else -v), 5) for v in (left, right))
            y = box[j] if j == 1 else box[j] - free
            found.append(dict(x=low, y=round(y, 5), width=round(high - low, 5), height=round(free, 5)))
    return found


def between_lands(pads, lines):
    """Return the outline that two strokes draw from one land to the other, because ink stops at a land."""
    if len(pads) != 2:
        return None
    a, b = pads

    def reaches(piece, pad):
        return any(reached(point, pad) for stroke in piece for point in stroke)

    try:
        pieces = [piece for piece in joined(lines) if all(reaches(piece, pad) for pad in pads)]
        if len(pieces) != 2:
            return None
        boxes = [limits([point for stroke in piece for point in stroke]) for piece in pieces]
        sides = [(b[0] - a[0]) * (y + v - 2 * a[1]) - (b[1] - a[1]) * (x + u - 2 * a[0]) for x, y, u, v in boxes]
        box = around(boxes)
        # Each land comes out from under the case.
        if sides[0] * sides[1] >= 0 or any(within(p, box) for p in pads):
            return None
        return box, recesses(box, [stroke for piece in pieces for stroke in piece])
    except Overworked:
        return None


def socket_case(part, drawings):
    """Fit the case of a surface socket that holds the pins of another part."""
    for name, lines in zip(("fab", "silk"), drawings):
        if found := between_lands(pad_geometry(part), lines):
            box, open_corners = found
            case = dict(fit("neutral", f"case-{name}", box), type="socket")
            return dict(case, openings=open_corners) if open_corners else case
    return None


def case_below(part, piece, alone, words, drawings, blocked, labelled=False):
    """Fit a case on the face that a part is fitted on, if it hides no contact of another part there."""
    case = socket_case(part, drawings) if _SOCKET.search(piece.name) else None
    # The words of the footprint describe the whole assembly.
    if not case and alone:
        case = usual_case(part, piece, words, drawings, blocked, labelled)
    return None if not case or blocked(case) else case


def usual_case(part, piece, words, drawings, blocked, labelled):
    """Fit a case by the rules for a part on its own face, or by those for what its label stands for."""
    fab, silk, court = drawings
    # The model settles which face holds the part, so this word leaves nothing open.
    part = dict(part, package=_REVERSIBLE.sub("", part["package"]))
    drawing = case_drawing(part, fab)
    ink = [] if drawing else silk
    told = texts(part["reference"], part["package"], part["value"], *words[:2], [piece.file], words[2])
    if labelled:
        again = relabelled(part, told)
        if not again:
            return None
        part, told = again
    said = family(told)
    case = reconstruct(part, drawing, court, ink, blocked) or housing(part, pad_geometry(part), drawing, court, ink, blocked)
    if case:
        case = redrawn(part, case, said, drawing, court, blocked)
    else:
        # A drawing on a user layer names no face, so it gives no case here.
        whole = all_lands(part)
        case = named_case(whole, said, drawing, silk, court, blocked) or sod_case(part, piece, said)
        part = whole
    return typed(part, case, said, pad_geometry(part))


def plain_words(text):
    """Return the words of a text in small letters. A capital starts a word in camel case, as in `MyBoardHAT`."""
    return " ".join(re.findall(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+", text)).lower()


def hat_board(rim, middle, along, across):
    """Tell whether the edge of a board lies around its pins as on a HAT. A carrier of a HAT is another board."""
    # Measured from the middle of the pins, along the rows and from the near edge inwards.
    x, y = ([sum((p[k] - middle[i]) * way[i] for i, k in enumerate("xy")) / _PITCH for p in rim] for way in (along, across))
    ends = min(x) + _WIDTH / 2, max(x) - _WIDTH / 2, max(y) - _TO_EDGE
    return all(abs(end) <= _TRIM for end in ends) and min(y) >= _TO_EDGE - _DEPTH - _TRIM


def hat_layout(pins, places):
    """Tell whether pins and holes lie as on a HAT seen from above, with its Raspberry Pi below. Y points down."""
    x, y = pins[1]
    across = pins[2][0] - x, pins[2][1] - y
    # The even pins lie to the left of the way from pin 1 to pin 39. A Pi that is plugged in face down on the front
    # would mirror this. Pins on the front that carry a HAT have the same numbers, so this cannot tell them apart.
    along = -across[1], across[0]
    if abs(hypot(*across) - _PITCH) > _OFF:
        return False

    def near(point, steps, rows):
        return hypot(*(point[i] - (x, y)[i] - steps * along[i] - rows * across[i] for i in (0, 1))) <= _OFF

    if not all(near(point, (n - 1) // 2, (n - 1) % 2) for n, point in pins.items()):
        return False
    holes, rim = places()
    if not all(any(near(h, 9.5 + side * _TO_HOLE / _PITCH, 0.5) for h in holes) for side in (-1, 1)):
        return False
    centre = [(x, y)[i] + 9.5 * along[i] + 0.5 * across[i] for i in (0, 1)]
    return hat_board(rim, centre, along, across)


def hat_socket(part, other, models, texts, places):
    """Return the socket below a Raspberry Pi HAT, or None. The part is on the front of the board.

    The texts are the footprint's own words and the names of its hidden models. The places are a function that collects
    the holes of the part and the points of the board edge, because an edge can have many points.
    """
    name = part["package"].rpartition(":")[2]
    if not part["mounted"] or models or part["layout"]["role"] != "unknown" or part.get("fit"):
        return None
    if "hat" not in plain_words(name).split() or any(_ON_TOP.search(plain_words(text)) for text in (name, *texts)):
        return None
    pins = {p["number"]: (p["x"], p["y"]) for p in part["pads"] if p["number"] and p["drill"]}
    lands = [p for p in other["pads"] if p["number"]]
    if len(lands) != 40 or set(pins) != {str(n) for n in range(1, 41)}:
        return None
    if not hat_layout({int(n): point for n, point in pins.items()}, places):
        return None
    # The housing reaches half a pitch past the outer pins.
    x, y, u, v = limits([(p[0], p[1]) for p in pad_geometry(dict(other, pads=lands))])
    box = x - _PITCH / 2, y - _PITCH / 2, u + _PITCH / 2, v + _PITCH / 2
    depth = housing_depth("socket", _PITCH)
    return fit("socket", "vertical-grid", box, axis=int(u - x > v - y), pitch=_PITCH, depth=depth, rows=2)


def move(part, other, evidence, case):
    """Fit a part on its other face, with a case or with bare pads."""
    part["mounted"] = False
    part.pop("fit", None)
    other.update(mounted=True, estimatedSide=evidence)
    if case:
        other["fit"] = case
