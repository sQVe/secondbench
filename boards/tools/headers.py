"""Reconstruct pin grids and header bodies in footprint coordinates."""

import re
from statistics import median

from cases import bevelled, bounds, contours, limits, moulded_body, rectangle, strokes
from connectors import aligned, box_at, walls
from families import names_chip
from housings import open_rear
from land_patterns import fit, rows, transpose


def pin_grid(pads, axis, count, spacing, pitch):
    by_position = {}
    for p in pads:
        by_position.setdefault(p[1 - axis], []).append(p[axis])
    locations = sorted(by_position)
    if len(locations) < 2 or any(abs(b - a - pitch) > 0.025 for a, b in zip(locations, locations[1:])):
        return None
    if any(len(set(xs)) != count or len(xs) != count for xs in by_position.values()):
        return None
    across = sorted({p[axis] for p in pads})
    if spacing is not None:
        if len(across) != count or abs(across[-1] - across[0] - spacing) > 0.025:
            return None
    elif len(across) != 2 or (
        count == 1 and any(by_position[a] == by_position[b] for a, b in zip(locations, locations[1:]))
    ):
        return None
    return (across[0] + across[-1]) / 2, locations[0] - pitch / 2, locations[-1] + pitch / 2


PIN_HEADER = re.compile(
    r"(?:^|:)pin(?P<kind>header|socket)_(?P<count>[12])x(?P<row>\d{1,3})"
    r"_p(?P<pitch>\d{1,2}(?:\.\d+)?)mm_(?P<way>vertical|horizontal)(?![a-z0-9])"
    # KiCad 4 names. Its first pin header library held one pitch and left it out.
    r"|(?:^|:)(?:pin_(?P<kind4>header)|(?P<strip>socket)_strip)_(?P<way4>straight)"
    r"_(?P<count4>[12])x(?P<row4>\d{1,3})(?:_pitch(?P<pitch4>\d{1,2}(?:\.\d+)?)mm)?(?![a-z0-9])"
)

# The end of a header name can say that no header is fitted. A plain word for the metal counts only when it
# is all that follows the direction, because `_Long_Pads` and `_Holes_1.2mm` just describe the metal.
BARE = re.compile(
    r"^[-_](?:holes|pads)$"
    r"|(?<![a-z])(?:bare(?:[-_]?(?:holes|pads))?|(?:holes|pads)[-_]?only|no[-_]?header)(?![a-z])"
)


def left_bare(name):
    match = PIN_HEADER.search(name)
    return bool(match and BARE.search(name[match.end() :]))


def promised(name):
    """Return the kind, rows, pins per row, pitch and direction that a header name states."""
    match = PIN_HEADER.search(name)
    if not match:
        return None
    if match["kind"]:
        return match["kind"], int(match["count"]), int(match["row"]), float(match["pitch"]), match["way"]
    kind = match["kind4"] or match["strip"]
    return kind, int(match["count4"]), int(match["row4"]), float(match["pitch4"] or 2.54), "vertical"


def header_grids(name, pads, lands):
    """Place the pin grid the name promises on each axis that the numbered lands confirm."""
    stated = promised(name)
    if not stated or len({d["number"] for d in lands if d["number"]}) != len(pads):
        return []
    _, count, per_row, pitch, _ = stated
    if len(pads) != count * per_row or per_row < 2 or not 0.5 <= pitch <= 5.08:
        return []
    drilled = all(d["drill"] and not d.get("slot") for d in lands)
    if not drilled and any(d["drill"] for d in lands):
        return []
    spacing = (count - 1) * pitch if drilled else None
    grids = [(axis, pin_grid(pads, axis, count, spacing, pitch)) for axis in (0, 1)]
    return [(axis, grid) for axis, grid in grids if grid]


def vertical_header(name, pads, lands, fab, court=()):
    stated = promised(name)
    drilled = all(d["drill"] for d in lands)
    if not stated or stated[4] != "vertical" or not (fab or drilled):
        return None
    kind, count, _, pitch, _ = stated
    room = bounds([p for line in court for p in line]) if any(court) else None
    for axis, (mid, lo, hi) in header_grids(name, pads, lands):
        if not fab:
            # The housing of a header is as wide as its rows of pins.
            box = box_at(axis, mid - count * pitch / 2, mid + count * pitch / 2, lo, hi)
            # Bare pins without a courtyard can be meant to stay open.
            if not room or any(s * (room[i] - box[i]) > 0.01 for i, s in enumerate((1, 1, -1, -1))):
                continue
        elif drilled:
            # A drawing may leave a side open, because its extent must match the pins anyway.
            box = moulded_body(fab) or bounds([p for line in fab for p in line])
            if abs(lo - box[1 - axis]) > 0.14 or abs(hi - box[3 - axis]) > 0.14:
                continue
        else:
            sides = walls(fab, axis, hi - lo - pitch * 0.6)
            if len(sides) != 2 or any(
                abs(p[axis] - mid) + p[axis + 2] / 2 <= (sides[1] - sides[0]) / 2 for p in pads
            ):
                continue
            box = box_at(axis, *sides, lo, hi)
        width = box[axis + 2] - box[axis]
        if (
            abs(box[axis] + box[axis + 2] - 2 * mid) > 0.08
            or not (count - 0.1) * pitch <= width <= (count + 0.8) * pitch
        ):
            continue
        depth = housing_depth(kind, pitch)
        return fit(kind, "vertical-grid", box, axis=axis, pitch=pitch, depth=depth, rows=count)


# Names for a plain row of header pins outside KiCad's own libraries. They may count the rows last.
_LOOSE = re.compile(
    r"(?:male[-_ ]?)?(?:(?:pin[-_ ]?)?head(?:er)?s?|pin[-_ ]?strip)[-_ ]?(\d{1,2})(?:x(\d{1,2}))?(?:[-_ ]p?2\.54(?:mm)?)?"
)
# Another direction, the other gender, or contacts without a header.
_NO_PINS = re.compile(
    r"socket|female|recept|mill[-_ ]?max|horizontal|angle|(?<![a-z])right|hole|pads?(?![a-z])|bare(?![a-z])"
    r"|pogo|castell|test[-_ ]?point|(?<![a-z])tp\d"
)
_THROUGH_HOLE = re.compile(r"thr(?:ough|u)[-_ ]?holes?")
_SHOWS_PINS = re.compile(r"head(?:er)?s?(?![a-z])|pin[-_ ]?strip")
# Millimetres. Chosen, not measured: the holes that suit the square post of 0.64 mm.
_POST_HOLE = 0.7, 1.3
# Millimetres. Chosen, not measured: how far an outline may lie from the housing, which silkscreen often surrounds.
_AROUND = 0.35


def loose_header(part, pads, lines, words, models, blocked):
    """Fit an upright pin header if its whole name is a header, and its pads and its outline agree with that.

    The words are all that the footprint says about itself. Each model is its file and whether it is shown.
    """
    lands = part["pads"]
    match = _LOOSE.fullmatch(part["package"].lower().rpartition(":")[2])
    if not match or not all(_POST_HOLE[0] <= d["drill"] <= _POST_HOLE[1] and not d.get("slot") for d in lands):
        return None
    files = [(re.split(r"[\\/]", file)[-1].lower(), shown) for file, shown in models]
    if any(_NO_PINS.search(_THROUGH_HOLE.sub("", text.lower())) for text in (*words, *(file for file, _ in files))):
        return None
    # A designer who hides the only model may leave the holes bare for wires.
    if files and not any(shown for _, shown in files) or any(shown and not _SHOWS_PINS.search(file) for file, shown in files):
        return None
    count, per_row = sorted((int(match[1]), int(match[2] or 1)))
    if count not in (1, 2) or len(pads) != count * per_row or len({d["number"] for d in lands if d["number"]}) != len(pads):
        return None
    pitch = 2.54
    points = [p for line in lines for p in line]
    for axis in (0, 1):
        grid = pin_grid(pads, axis, count, (count - 1) * pitch, pitch)
        if not grid or not points:
            continue
        mid, lo, hi = grid
        half = count * pitch / 2
        box = box_at(axis, mid - half, mid + half, lo, hi)
        # Each side of the housing is drawn, and nothing beyond it, as the pins of an angled header would be.
        sides = walls(lines, axis, 0.9 * (hi - lo)), walls(lines, 1 - axis, 1.8 * half)
        if any(len(side) < 2 for side in sides):
            continue
        drawn = box_at(axis, sides[0][0], sides[0][-1], sides[1][0], sides[1][-1])
        if any(abs(a - b) > _AROUND for edges in (drawn, bounds(points)) for a, b in zip(edges, box)):
            continue
        case = fit("header", "vertical-grid", box, axis=axis, pitch=pitch, depth=housing_depth("header", pitch), rows=count)
        return None if blocked(case) else case
    return None


def housing_depth(kind, pitch):
    return pitch if kind == "header" else pitch * 3.25


def shown_by_model(case, part, models):
    """Let the file name of the one 3D model tell a socket from a header, on the pin grid that both names state."""
    ours = promised(part["package"].lower())
    # The outlines of surface headers and sockets differ, so one drawing cannot stand for the other.
    if not case or case["evidence"] != "vertical-grid" or not ours or not all(p["drill"] for p in part["pads"]):
        return case
    if len(models) != 1:
        return case
    # A model basename is only a package hint. This code never opens the path.
    model = models[0].replace(chr(92), "/").rpartition("/")[2].lower()
    file = re.fullmatch(r"(.+?)\.(?:step|stp|wrl)(?:\.gz)?", model) if len(model) <= 128 else None
    theirs = promised(file[1]) if file and PIN_HEADER.fullmatch(file[1]) else None
    if not theirs or theirs[1:] != ours[1:]:
        return case
    return dict(case, kind=theirs[0], depth=housing_depth(theirs[0], case["pitch"]))


def wire_housing(name, pads, lands, fab):
    match = re.search(
        r"(?:^|:)jst_[^:]*?_([12])x(\d{1,3})_p(\d{1,2}(?:\.\d+)?)mm_(vertical|horizontal)", name
    )
    if not match or not any(fab) or not all(p["drill"] for p in lands):
        return None
    count, per_row, pitch = int(match[1]), int(match[2]), float(match[3])
    if (
        len(pads) != count * per_row
        or per_row < 2
        or not 0.5 <= pitch <= 5.08
        or len({d["number"] for d in lands if d["number"]}) != len(pads)
    ):
        return None
    for axis in (0, 1):
        grid = pin_grid(pads, axis, count, (count - 1) * pitch, pitch)
        if not grid:
            continue
        mid, lo, hi = grid
        box = bounds([p for line in fab for p in line])
        ends = walls(fab, 1 - axis, pitch)
        if len(ends) < 2 or ends[0] > lo or ends[-1] < hi or abs(ends[0] + ends[-1] - lo - hi) > 0.1:
            continue
        if not all(box[i] <= p[i] <= box[i + 2] for p in pads for i in (0, 1)):
            continue
        if match[4] == "vertical":
            return fit("socket", "top-entry", box, axis=axis, pitch=pitch, depth=pitch * 3)
        delta = (box[axis] + box[axis + 2]) / 2 - mid
        if abs(delta) > pitch:
            found = open_rear(pads, fab, axis)
            if found is False:
                return None
            case, opening = found or (box, 1 if delta > 0 else -1)
            return fit(
                "socket",
                "side-entry",
                case,
                axis=axis,
                pitch=pitch,
                depth=pitch * (count + 1),
                opening=opening,
            )


# The middle of the body lengths in millimetres for each count of pins, and of the width, for a plastic DIP whose rows
# lie 7.62 to 8.26 mm apart. From TI's N package, which is close to JEDEC MS-001:
# https://www.ti.com/lit/ml/mpdi002d/mpdi002d.pdf
_DIP_LENGTHS = {14: 19.3, 16: 19.3, 18: 22.48, 20: 25.4}
_DIP_WIDTH = 6.35
_DIP_SPANS = 7.62, 8.26
_DIP_NAME = re.compile(r"(?:^|:)dip254p(\d{3})x\d{3}-(\d\d)$")


def standard_dip(part, name, pads):
    """Return the standard body of a chip whose name states the pitch, the span and the pins of its rows."""
    match = _DIP_NAME.search(name)
    lands = part["pads"]
    if not match or not re.match(r"(?:U|IC)\d", part["reference"], re.I):
        return None
    spacing, count = int(match[1]) / 100, int(match[2])
    if count not in _DIP_LENGTHS or not _DIP_SPANS[0] <= spacing <= _DIP_SPANS[1]:
        return None
    if {p["number"] for p in lands} != {str(n + 1) for n in range(count)}:
        return None
    if any(p.get("slot") or not p["drill"] for p in lands) or _DIP_WIDTH > spacing - max(p["drill"] for p in lands):
        return None
    for axis in (0, 1):
        if grid := pin_grid(pads, axis, 2, spacing, 2.54):
            mid, lo, hi = grid
            half, middle = _DIP_LENGTHS[count] / 2, (lo + hi) / 2
            box = (mid - _DIP_WIDTH / 2, middle - half, mid + _DIP_WIDTH / 2, middle + half)
            return fit("through", "inline-rows", transpose(box) if axis else box, axis=axis, pitch=2.54, rows=2, spacing=spacing)
    return None


def dual_inline(name, pads, lands, fab):
    match = re.search(r"(?:^|:)dip-(\d{1,3})_w(\d{1,2}(?:\.\d+)?)mm(?:_|$)", name)
    if not match or not fab or int(match[1]) != len(pads) or len(pads) < 4:
        return None
    if len({p["number"] for p in lands if p["number"]}) != len(pads):
        return None
    socket = "socket" in name
    surface = "smdsocket" in name
    if any(p.get("slot") or bool(p["drill"]) == surface for p in lands):
        return None
    pitch = 2.54
    spacing = float(match[2])
    if not 5 <= spacing <= 26:
        return None
    for axis in (0, 1):
        grid = pin_grid(pads, axis, 2, spacing, pitch)
        if not grid:
            continue
        mid, lo, hi = grid

        def aligned_case(box):
            return (
                box
                and abs(sum(box[axis::2]) - 2 * mid) < 0.1
                and abs(lo - box[1 - axis]) < 0.2
                and abs(hi - box[3 - axis]) < 0.2
            )

        if not socket:
            box = moulded_body(fab)
            if aligned_case(box):
                width = box[axis + 2] - box[axis]
                if spacing / 2 < width <= spacing - max(p["drill"] for p in lands):
                    return fit("through", "inline-rows", box, axis=axis, pitch=pitch, rows=2, spacing=spacing)
            continue

        for box in map(limits, filter(rectangle, contours(fab))):
            if not aligned_case(box):
                continue
            # Extended solder lands spread outward while the socket seats stay put.
            seats = round(box[axis + 2] - box[axis] - pitch, 5)
            if abs(spacing - seats) > 0.15 and not (surface and abs(spacing - seats - pitch / 2) < 0.15):
                continue
            if all(abs(abs(p[axis] - mid) - seats / 2) < p[axis + 2] / 2 for p in pads):
                return fit(
                    "socket", "vertical-grid", box, axis=axis, pitch=pitch, depth=4, rows=2, spacing=seats
                )


_CARRIER = re.compile(r"plcc[-_]?(\d{2})(?:[-_](?:tht|through[-_]?hole))?[-_]?socket")
# Millimetres, from the drawing of the MC-20PLCC to MC-84PLCC from Multicomp: the distance between the inner pins of
# opposite sides for each count of pins, the pitch, the height and how far the case reaches past the outer pins, with
# room for the sockets of other makers. https://www.farnell.com/datasheets/1526456.pdf
_CARRIER_PINS = {
    20: (5.08, 5.08), 28: (7.62, 7.62), 32: (7.62, 10.16), 44: (12.7, 12.7),
    52: (15.24, 15.24), 68: (20.32, 20.32), 84: (25.4, 25.4),
}  # fmt: skip
_CARRIER_PITCH, _CARRIER_HEIGHT, _CARRIER_WALL = 2.54, 8.1, (2.5, 3.3)


def carrier_socket(name, pads, lands, fab):
    """Fit a drilled socket for a chip in a PLCC, if its pins and its drawn case are those of such a socket."""
    match = _CARRIER.fullmatch(name.rpartition(":")[2])
    spans = _CARRIER_PINS.get(int(match[1])) if match else None
    if not spans or {d["number"] for d in lands} != {str(n + 1) for n in range(int(match[1]))} or len(lands) != int(match[1]):
        return None
    if any(not d["drill"] or d.get("slot") for d in lands):
        return None
    x, y, u, v = limits([p[:2] for p in pads])
    outer = sorted((u - x, v - y))
    if any(abs(a - b - 2 * _CARRIER_PITCH) > 0.05 for a, b in zip(outer, spans)):
        return None
    if any(abs(step - round(step)) > 0.02 for p in pads for step in ((p[0] - x) / _CARRIER_PITCH, (p[1] - y) / _CARRIER_PITCH)):
        return None
    low, high = _CARRIER_WALL
    for box in (limits(loop) for loop in contours(fab) if rectangle(loop) or bevelled(loop)):
        if all(low <= reach <= high for reach in (x - box[0], y - box[1], box[2] - u, box[3] - v)):
            return dict(fit("neutral", "case-fab", box, depth=_CARRIER_HEIGHT), type="socket")
    return None


# A lever holds these open, so a chip comes and goes.
_LEVERED = re.compile(r"(?<![a-z])(?:zif|textool|lever)")
# Both legs stand upright in the mouths, clear of the case.
_DIP_LEGS = 0.5


def with_chip(part, socket, fab):
    """Put the chip that the value names on a DIP socket, if the footprint also draws it between the rows."""
    if not socket or socket["kind"] != "socket" or "spacing" not in socket or part.get("models"):
        return socket
    name, value = part["package"].lower(), part["value"]
    if not re.match(r"(?:U|IC)\d", part["reference"], re.I) or _LEVERED.search(name):
        return socket
    if not names_chip(value):
        return socket
    axis, spacing = socket["axis"], socket["spacing"]
    length = len(part["pads"]) // 2 * socket["pitch"]
    middle = socket["offsetX"], socket["offset"]

    def between_rows(box):
        centred = all(abs(box[i] + box[i + 2] - 2 * middle[i]) < 0.1 for i in (0, 1))
        whole = abs(box[3 - axis] - box[1 - axis] - length) < 0.2
        return centred and whole and spacing / 2 < box[axis + 2] - box[axis] <= spacing - _DIP_LEGS

    drawn = {limits(loop) for loop in contours(fab) if rectangle(loop) or bevelled(loop)}
    cases = [box for box in drawn if between_rows(box)]
    if len(cases) != 1:
        return socket
    chip = fit("through", "inline-rows", cases[0], axis=axis, pitch=socket["pitch"], rows=2, spacing=spacing)
    return dict(chip, seat=socket)


def boxed_header(pads, fab):
    for axis in (0, 1):
        pair = rows(pads, axis)
        if not pair:
            continue
        a, b, pitch = pair
        along = 1 - axis
        if len(a) < 3 or not aligned(a, b, along) or not 1 <= pitch <= 4:
            continue
        center = (a[0][axis] + b[0][axis]) / 2
        mid = (a[0][along] + a[-1][along]) / 2
        if not 2 * pitch <= b[0][axis] - a[0][axis] <= 3 * pitch:
            continue
        if not all(p[axis + 2] > pitch and p[along + 2] < pitch for p in pads):
            continue
        # Both ends of the shroud have parallel inner and outer walls.
        ends = walls(fab, along, 2.4 * pitch)
        lo = [v for v in ends if v < a[0][along] - pitch]
        hi = [v for v in ends if v > a[-1][along] + pitch]
        if min(len(lo), len(hi)) < 2 or abs(lo[0] + hi[-1] - 2 * mid) > 0.1:
            continue
        outer = [(p, q) for p, q in strokes(fab) if p[along] == q[along] and p[along] in (lo[0], hi[-1])]
        if len(outer) != 2 or any(abs(p[axis] + q[axis] - 2 * center) > 0.1 for p, q in outer):
            continue
        span = min(abs(q[axis] - p[axis]) for p, q in outer)
        if 3 * pitch <= span <= 4 * pitch:
            box = box_at(axis, center - span / 2, center + span / 2, lo[0], hi[-1])
            return fit("header", "shrouded-grid", box, axis=axis, pitch=pitch, depth=round(3.5 * pitch, 4))


def socket_lip(edges, centers, wall, axis, sign):
    along = 1 - axis
    pitch = (centers[-1] - centers[0]) / (len(centers) - 1)
    # Each U-shaped protrusion must be joined by an end stroke on the same side.
    tips = {}
    for a, b in edges:
        if a[along] == b[along] and min(abs(a[axis] - wall), abs(b[axis] - wall)) < 0.1:
            tip = max((a, b), key=lambda p: p[axis] * sign)
            if 0.1 < sign * (tip[axis] - wall) < pitch:
                tips[tip] = True
    bars = sorted(
        ((a[along] + b[along]) / 2, a[axis])
        for a, b in edges
        if a in tips and b in tips and a[axis] == b[axis]
    )
    if len(bars) != len(centers) or any(
        abs(bar[0] - p) > 0.025 or abs(bar[1] - bars[0][1]) > 0.025 for bar, p in zip(bars, centers)
    ):
        return None
    return bars[0][1], round(pitch, 5)


def frame_edges(silk):
    edges = strokes(silk)
    if len(edges) != 4:
        return None
    x, y, u, v = bounds([p for line in silk for p in line])
    corners = [(x, y), (x, v), (u, v), (u, y)]

    # Hand-drawn stroke ends need not coincide. Require each side of the frame.
    def near(p, q):
        return abs(p[0] - q[0]) + abs(p[1] - q[1]) < 0.06

    for a, b in zip(corners, corners[1:] + corners[:1]):
        if not any((near(p, a) and near(q, b)) or (near(q, a) and near(p, b)) for p, q in edges):
            return None
    return x, y, u, v


def top_entry(name, pads, lands, silk):
    if (
        "vertical" not in name
        or len(silk) not in (1, 4)
        or not 2 <= len(pads) <= 12
        or not all(d["drill"] and not d.get("slot") for d in lands)
    ):
        return None
    if len({d["number"] for d in lands if d["number"]}) != len(pads):
        return None
    axis = int(max(p[1] for p in pads) - min(p[1] for p in pads) <= 0.04)
    ordered = sorted(pads if axis else map(transpose, pads))
    gaps = [q[0] - p[0] for p, q in zip(ordered, ordered[1:])]
    pitch = median(gaps)
    if (
        not 1 <= pitch <= 5
        or max(gaps) - min(gaps) > 0.04
        or max(p[1] for p in ordered) - min(p[1] for p in ordered) > 0.04
    ):
        return None
    box = frame_edges(silk)
    if not box:
        return None
    x, y, u, v = box if axis else transpose(box)
    if abs(x + u - ordered[0][0] - ordered[-1][0]) > 0.1 or not 1.6 * pitch < u - x - sum(gaps) < 2.5 * pitch:
        return None
    if not 1.5 * pitch < v - y < 3 * pitch or not all(y + p[3] / 2 < p[1] < v - p[3] / 2 for p in ordered):
        return None
    return fit("socket", "top-entry", box, axis=axis, pitch=round(pitch, 5), depth=round(3 * pitch, 4))
