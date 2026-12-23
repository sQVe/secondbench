"""Fit wire-to-board housings to outlines that agree with their pads (millimetres, Y down)."""

from itertools import combinations
import re

from cases import bounds, steps
from land_patterns import fit
from modules import merge

# KiCad's 3D models show the housings of these three makers above every pin.
_UPRIGHT = re.compile(
    r"(?:jst|molex|stocko)_.*_(?:([12])x(\d{1,2})_p|()(\d{2})x)(\d{1,2}(?:\.\d+)?)mm_(?:vertical|straight)(?:_|$)"
)
# JST writes a top-entry header as B, its circuits, B or P, and the series, which fixes the pitch.
_TOP_ENTRY = re.compile(
    r"(?:^|_)b(\d{1,2})[bp]-(?:(ph)|(z(?:r|esk))|(xh|eh|xas[ks])|(vh))(?![a-z])"
)
_SERIES_PITCH = (2.0, 1.5, 2.5, 3.96)
_TWO_WIRE = re.compile(
    r"(?:jst|molex)_(?:.*_)?1x02-1mp_p\d|(?:^|.*_)(?:[sb]m02b-[a-z]{3,6}-t|[sb]2b-(?:ph|zr|xh)-sm\d)"
)

# The caps bound the work for a hostile drawing. Real ones stay well below them.
_WALLS = 6
# The step count of the board is shared. New cases stop here, so that they cannot starve the other rules.
_RESERVED = 1_800_000
# Millimetres. Chosen, not measured: how far a wall may stray from straight, how far two outlines may
# differ over a pad and still agree, the least metal that counts as past a wall, the smallest side of a
# case, and the finest pitch of its contacts.
_CROOKED = 0.03
_AGREES = 0.1
_TOE = 0.1
_SMALLEST = 1
_PITCH = 0.5


def straight(lines, axis):
    """Return every wall across an axis as its coordinate and the spans drawn along it."""
    u, v = ("x", "y") if axis == 0 else ("y", "x")
    strokes = sorted(
        ((a[u] + b[u]) / 2, min(a[v], b[v]), max(a[v], b[v]))
        for line in lines
        for a, b in zip(line, line[1:])
        if abs(a[u] - b[u]) <= _CROOKED < abs(a[v] - b[v])
    )
    walls = []
    for at, low, high in strokes:
        if not walls or at - walls[-1][0] > _CROOKED:
            walls.append((at, []))
        walls[-1][1].append((low, high))
    return [(at, merge(spans)) for at, spans in walls]


def drawn(wall, low, high):
    """Return the share of a stretch that is drawn along a wall."""
    return sum(max(0, min(high, b) - max(low, a)) for a, b in wall[1]) / (high - low)


def small(box):
    return min(box[2] - box[0], box[3] - box[1]) < _SMALLEST


def frames(lines):
    """Yield each upright rectangle whose four sides are at least half drawn."""
    sides = []
    for axis in (0, 1):
        walls = straight(lines, axis)
        longest = sorted(walls, key=lambda wall: -sum(b - a for a, b in wall[1]))[:_WALLS]
        sides.append(sorted(longest))
    for left, right in combinations(sides[0], 2):
        for top, bottom in combinations(sides[1], 2):
            box = left[0], top[0], right[0], bottom[0]
            if small(box):
                continue
            if all(drawn(w, box[1], box[3]) >= 0.5 for w in (left, right)) and all(
                drawn(w, box[0], box[2]) >= 0.5 for w in (top, bottom)
            ):
                yield box


def beyond(box, limits):
    return [limits[i] - box[i] for i in (0, 1)] + [box[i] - limits[i] for i in (2, 3)]


def past(pad, box):
    """Return how far a pad runs out past the left, top, right and lower wall, up to its own size."""
    reach = [box[i] - pad[i] + pad[i + 2] / 2 for i in (0, 1)]
    reach += [pad[i] + pad[i + 2] / 2 - box[i + 2] for i in (0, 1)]
    return [max(0, min(out, pad[2 + i % 2])) for i, out in enumerate(reach)]


def agreed(boxes, pads):
    """Return the largest outline, or None if another one would bare or hide other metal."""
    if not boxes:
        return None
    case = max(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    for other in boxes:
        for pad in pads:
            if any(abs(a - b) > _AGREES for a, b in zip(past(pad, case), past(pad, other))):
                return None
    return case


def pin_field(pads, lands, count, rows, pitch):
    """Return the axis across the rows if the pads are the promised pins, each with its own number."""
    numbers = {d["number"] for d in lands if d["number"]}
    if len(pads) != count * rows or count < 2 or len(numbers) != len(pads) or pitch < _PITCH:
        return None
    for axis in (0, 1):
        lines = len({round(p[axis], 2) for p in pads})
        along = sorted(p[1 - axis] for p in pads)
        level = lines == rows and even(along[::rows], pitch) and even(along[rows - 1 :: rows], pitch)
        zigzag = lines == 2 and even(along, pitch)
        if level or zigzag:
            return axis
    return None


def even(places, pitch):
    return all(abs(place - places[0] - i * pitch) <= 0.03 for i, place in enumerate(places))


def upright(name, pads, lands, lines, clear):
    if not all(d["drill"] for d in lands):
        return None
    if match := _UPRIGHT.match(name):
        rows, count, pitch = int(match[1] or 1), int(match[2] or match[4]), float(match[5])
    elif match := _TOP_ENTRY.search(name):
        rows, count = 1, int(match[1])
        pitch = next(p for p, series in zip(_SERIES_PITCH, match.groups()[1:]) if series)
    else:
        return None
    axis = pin_field(pads, lands, count, rows, pitch)
    if axis is None:
        return None
    holes = [(p[0], p[1], d["drill"], d["drill"]) for p, d in zip(pads, lands)]
    boxes = [box for box in frames(lines) if clear(box) and not any(any(past(h, box)) for h in holes)]
    case = agreed(boxes, pads)
    return case and fit("socket", "top-entry", case, axis=axis, pitch=pitch, depth=round(pitch * 3, 4))


def two_wire(name, pads, lands, lines, clear):
    """Fit the housing of two surface contacts that lies between two larger anchors."""
    if not _TWO_WIRE.match(name) or len(pads) != 4 or any(d["drill"] for d in lands):
        return None
    pins = [p for p, d in zip(pads, lands) if d["number"] in ("1", "2")]
    tabs = [p for p, d in zip(pads, lands) if d["number"] not in ("1", "2")]
    points = [p for line in lines for p in line]
    if len(pins) != 2 or len(points) < 4:
        return None
    box = bounds(points)
    if small(box) or not clear(box):
        return None
    walls = [(axis, wall) for axis in (0, 1) for wall in edge_walls(lines, axis, box)]
    if any(drawn(wall, box[1 - axis], box[3 - axis]) < 0.25 for axis, wall in walls):
        return None
    axis = int(abs(pins[0][0] - pins[1][0]) > abs(pins[0][1] - pins[1][1]))
    along = 1 - axis
    pitch = round(abs(pins[0][along] - pins[1][along]), 5)
    if pitch < _PITCH:
        return None
    rear = [past(p, box) for p in pins]
    ends = [past(p, box) for p in sorted(tabs, key=lambda p: p[along])]
    # The contacts show behind the housing and each anchor beside its own end.
    if ends[0][along] < _TOE or ends[1][along + 2] < _TOE:
        return None
    for side, sign in ((axis, 1), (axis + 2, -1)):
        if all(out[side] >= _TOE and sum(out) - out[side] < _TOE for out in rear):
            return fit("socket", "anchored-row", box, axis=axis, pitch=pitch, opening=sign)
    return None


def edge_walls(lines, axis, box):
    walls = straight(lines, axis)
    return [
        next((w for w in walls if abs(w[0] - box[i]) <= _CROOKED), (box[i], [])) for i in (axis, axis + 2)
    ]


def open_rear(pads, fab, axis):
    """Return a side-entry case and its opening without the notch for the pins behind it."""
    box = bounds([p for line in fab for p in line])
    rears = zip((1, -1), edge_walls(fab, axis, box))
    centers = [p[1 - axis] for p in pads]
    ends = straight(fab, 1 - axis)
    floors = [
        (at, *span)
        for at, spans in straight(fab, axis)
        for span in spans
        if box[axis] + _TOE < at < box[axis + 2] - _TOE and span[0] < min(centers) <= max(centers) < span[1]
    ]
    if len(floors) > _WALLS:
        return None
    found = []
    for opening, rear in rears:
        for floor, start, end in floors:
            depth = sorted((rear[0], floor))
            near = [w for w in ends if min(abs(w[0] - start), abs(w[0] - end)) <= _CROOKED]
            arms = [w for w in near if drawn(w, *depth) > 0.95]
            if len(arms) == 2 and not drawn(rear, start + _TOE, end - _TOE):
                case = list(box)
                case[axis if opening > 0 else axis + 2] = floor
                found.append((tuple(case), opening))
    return found[0] if len(found) == 1 else None


_SIDE_ENTRY = re.compile(r"jst_.*_1x(\d{1,2})_p(\d{1,2}(?:\.\d+)?)mm_horizontal(?:_|$)")


def side_entry(name, pads, lands, fab, clear):
    match = _SIDE_ENTRY.match(name)
    if not match or not any(fab) or not all(d["drill"] for d in lands):
        return None
    pitch = float(match[2])
    axis = pin_field(pads, lands, int(match[1]), 1, pitch)
    found = open_rear(pads, fab, axis) if axis is not None else None
    if not found or not clear(found[0]):
        return None
    return fit("socket", "side-entry", found[0], axis=axis, pitch=pitch, depth=pitch * 2, opening=found[1])


def housing(part, pads, fab, court, silk, blocked):
    """Return a case for a part that has none, unless it would hide a contact of another part."""
    if not part["mounted"] or part["layout"]["role"] != "unknown":
        return None
    if not pads or steps["left"] < _RESERVED:
        return None
    name = part["package"].lower().rpartition(":")[2]
    corners = [p for line in court for p in line]
    limits = bounds(corners) if len(corners) >= 4 else None

    def clear(box):
        return not limits or not any(reach > 0.01 for reach in beyond(box, limits))

    for rule in (upright, side_entry, two_wire):
        # Silkscreen breaks at a land, so it cannot show how much of the land a case hides.
        lines = fab or silk if rule is upright else fab
        if case := rule(name, pads, part["pads"], lines, clear):
            return None if blocked(case) else case
    return None
