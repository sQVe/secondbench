"""Size leadless packages from an outline that their lands agree with (millimetres, Y down)."""

import re
from statistics import median

from cases import bounds, contours, leadless_seat, limits, strokes
from land_patterns import rows
from modules import merge

_FAMILY = re.compile(
    r"(?:^|[_-])(?:[a-z0-9]{0,4}(?:[qd]fp?n|lga|bga)|p?(?:h?[uvwx]|x[12])?son|mlf|mlp[dq]?)(?:[-_\d]|$)"
)
_LIBRARY = re.compile(r"(?:^|_)(?:qfn|dfn|lga|bga)(?:_|$)")
_OTHER = re.compile(
    r"socket|header|conn|adapt[eo]r|breakout|interposer|carrier"
    r"|(?:^|[_-])[a-z]{0,3}(?:qfp|sop|soic|soj|plcc|dip)(?:[-_\d]|$)"
)
# Real drawings hold few outlines. The cap bounds the work for a hostile layout.
_OUTLINES = 16
# Millimetres. Chosen, not measured: the least metal a probe can use, the least that ink alone may
# leave, how far inside its wall a terminal may end, how far a drawing may stray from the stated size,
# how far a wall may fall short of the overall extent, which includes half the pen width where a
# corner is an arc, the least room between the rows of a leaded case, and the pitch that only a chip has.
_TOE = 0.05
_INK_TOE = 0.1
_INSET = 0.15
_TOLERANCE = 0.25
_SLIP = 0.08
_CASE = 0.5
_FINE = 0.75
_NUMBER = r"(\d{1,2}(?:\.\d+)?)"
_START, _END = r"(?:^|[_-])", r"(?=[_-]|$)"
_SIZE = re.compile(rf"{_START}{_NUMBER}x{_NUMBER}(?:x\d{{1,2}}(?:\.\d+)?)?mm{_END}")
_LENGTH_WIDTH = re.compile(rf"{_START}l{_NUMBER}(?:mm)?[_-]w{_NUMBER}(?:mm)?{_END}")
_IPC_SIZE = re.compile(r"(?:^|_)p?[a-z]{2,3}\d{2,3}p(\d{3,4})x(\d{3,4})x\d{2,3}(?=-)")
# The same digits can count balls or name a series, so they need a drawing of that size.
_BARE_SIZE = re.compile(rf"{_START}{_NUMBER}x{_NUMBER}{_END}")


def split(name):
    library, _, item = name.lower().rpartition(":")
    return library, item


def names_leadless(name):
    _, item = split(name)
    return bool(_FAMILY.search(item)) and not _OTHER.search(item)


def is_radio(name):
    return bool(re.search(r"rf[-_]?module|radio", name.lower()))


def framed(loop):
    box = limits(loop)
    x, y, right, bottom = box
    if not all(a in (x, right) or b in (y, bottom) for a, b in loop):
        return False
    edges = list(zip(loop, loop[1:] + loop[:1]))
    for i, wall in enumerate(box):
        axis = i % 2
        along = 1 - axis
        drawn = sum(abs(a[along] - b[along]) for a, b in edges if a[axis] == b[axis] == wall)
        if drawn < (box[along + 2] - box[along]) / 2:
            return False
    return True


def square_corners(lines):
    ends = [set(), set()]
    for a, b in strokes(lines):
        for axis in (0, 1):
            if a[axis] == b[axis]:
                ends[axis].update((a, b))
    return ends[0] & ends[1]


def curved(line):
    """Tell a drawn curve from a case outline, which may have round corners but keeps three square ones.

    KiCad joins both rims of an open circle with a level bridge, which looks like a square corner.
    """
    slanted = sum(a[0] != b[0] and a[1] != b[1] for a, b in strokes([line]))
    return slanted > 4 and len(square_corners([line])) < 3


def corner_frame(lines):
    # Three square corners locate a case whose pin-one corner is cut, open or unmarked.
    corners = square_corners(line for line in lines if not curved(line))
    if len(corners) < 3:
        return None
    x, y, right, bottom = limits(corners)
    if len(corners & {(x, y), (right, y), (x, bottom), (right, bottom)}) >= 3:
        return x, y, right, bottom


def reaches(pad, box):
    """Tell whether a land runs under the case instead of standing clear of it like a bent lead."""
    for axis in (0, 1):
        low, high = pad[axis] - pad[axis + 2] / 2, pad[axis] + pad[axis + 2] / 2
        for overlap, overhang in (
            (high - box[axis], box[axis] - low),
            (box[axis + 2] - low, high - box[axis + 2]),
        ):
            if overlap < -0.05 or (overlap < overhang / 2 and overhang > 1):
                return False
    return True


def under(pads, box):
    return 4 * sum(reaches(p, box) for p in pads) >= 3 * len(pads)


def covers(pads, box):
    return under(pads, box) and shares(pad_box(pads), box)


def shares(outer, box):
    """Tell whether the extent of the lands fills at least a third of a box along each side."""
    return all(
        min(box[i + 2], outer[i + 2]) - max(box[i], outer[i]) >= (box[i + 2] - box[i]) / 3 for i in (0, 1)
    )


def past(pad, box):
    """Return how far a land runs out past each wall."""
    return [
        sign * (pad[i] - wall) + pad[i + 2] / 2
        for i in (0, 1)
        for sign, wall in ((-1, box[i]), (1, box[i + 2]))
    ]


def free(pad, box):
    return max(past(pad, box)) > _TOE


def points(pad):
    """Return the axis along which a land is clearly longer, or None for a round or square one."""
    return next((i for i in (0, 1) if pad[i + 2] > 1.2 * pad[3 - i]), None)


def is_grid(name, pads):
    """Tell a ball grid, whose lands all stay under the case, from terminals along its walls."""
    if any(points(p) is not None for p in pads) or len({p[2:] for p in pads}) > 1:
        return False
    outer = pad_box(pads)
    inner = [p for p in pads if max(past(p, outer)) < -min(p[2:]) / 2]
    return bool(inner) or "bga" in split(name)[1]


def central(pad, box):
    return all(abs(pad[i] - (box[i] + box[i + 2]) / 2) < pad[i + 2] / 2 for i in (0, 1))


def rim(pads):
    """Leave out the lands over the middle of the part, which say nothing about its walls."""
    outer = pad_box(pads)
    return [p for p in pads if not central(p, outer)]


def seats(pads, box, grid):
    """Tell whether the lands lie where the terminals of this case would put them."""
    if grid:
        return not any(free(p, box) for p in pads)
    ends = [[], [], [], []]
    for p in pads:
        reach = past(p, box)
        axis = points(p)
        if central(p, box):
            if max(reach) > 0.01:
                return False
        elif not reaches(p, box):
            return False
        elif axis is not None:
            # Rows end before the corners, so a terminal crosses only the wall it points at.
            if max(reach[2 - 2 * axis : 4 - 2 * axis]) > 0.01:
                return False
            near = max(range(2 * axis, 2 * axis + 2), key=lambda wall: reach[wall])
            ends[near].append(reach[near])
    return any(ends) and all(max(wall) >= -_INSET for wall in ends if wall)


def area(box):
    return (box[2] - box[0]) * (box[3] - box[1])


def largest(boxes):
    return sorted(boxes, key=lambda box: (-area(box), box))


def outlines(lines, pads=None):
    """List the largest framed outlines. Given the lands, leave out those that are far too large for them."""
    lines = [[dict(x=round(p["x"], 3), y=round(p["y"], 3)) for p in line] for line in lines]
    boxes = {limits(loop) for loop in contours(lines) if framed(loop)}
    if pads:
        outer = pad_box(pads)
        boxes = {box for box in boxes if shares(outer, box)}
    return largest(boxes)[:_OUTLINES]


def pad_box(pads):
    return bounds([dict(x=x + i * w / 2, y=y + i * h / 2) for x, y, w, h in pads for i in (-1, 1)])


def drawn_cases(lines, pads):
    cases = [box for box in outlines(lines, pads) if covers(pads, box)]
    box = None if cases else corner_frame(lines)
    return [box] if box and covers(pads, box) else cases


def length_width(item):
    return [tuple(map(float, size)) for size in _LENGTH_WIDTH.findall(item)]


def agreed(sizes):
    """Return the size that every statement gives, either way round."""
    return sizes[0] if len({tuple(sorted(size)) for size in sizes}) == 1 else None


def stated_size(name):
    item = split(name)[1]
    sizes = [tuple(map(float, size)) for size in _SIZE.findall(item)] + length_width(item)
    sizes += [tuple(int(side) / 100 for side in size) for size in _IPC_SIZE.findall(item)]
    return agreed(sizes)


def confirmed_size(name, lines):
    """Return a size without a unit, once a drawn outline has that size too."""
    item = split(name)[1]
    size = agreed([tuple(map(float, size)) for size in _BARE_SIZE.findall(item)])
    if size and any(error(box, size) <= _TOE for box in outlines(lines)):
        return size


def stated_cases(size, pads, grid):
    """Center the stated size, either way round, on lands that mirror each other."""
    if not size or len(pads) < 4:
        return []
    outer = pad_box(pads)
    for axis in (0, 1):
        ends = [
            sorted(p[2:] for p in pads if abs(p[axis] + sign * p[axis + 2] / 2 - wall) < 0.01)
            for sign, wall in ((-1, outer[axis]), (1, outer[axis + 2]))
        ]
        if len(ends[0]) != len(ends[1]) or any(
            abs(a - b) > 0.02 for p, q in zip(*ends) for a, b in zip(p, q)
        ):
            return []
    x, y = (outer[0] + outer[2]) / 2, (outer[1] + outer[3]) / 2
    boxes = {(x - w / 2, y - h / 2, x + w / 2, y + h / 2) for w, h in (size, size[::-1])}
    return [box for box in boxes if seats(pads, box, grid)]


def error(box, size):
    sides = box[2] - box[0], box[3] - box[1]
    return min(max(abs(a - b) for a, b in zip(sides, way)) for way in (size, size[::-1]))


def frees(pads, box, other):
    """Tell whether a box leaves pad ends in reach that the other one hides."""
    return any(free(p, box) and not free(p, other) for p in rim(pads))


def walled(lines, box):
    """Tell whether strokes run along at least half of each wall."""
    drawn = [[], [], [], []]
    for a, b in strokes(lines):
        for i, wall in enumerate(box):
            axis = i % 2
            if max(abs(a[axis] - wall), abs(b[axis] - wall)) < _SLIP:
                drawn[i].append(sorted((a[1 - axis], b[1 - axis])))
    lengths = [sum(high - low for low, high in merge(spans)) for spans in drawn]
    return all(lengths[i] >= (box[3 - i % 2] - box[1 - i % 2]) / 2 for i in range(4))


def drawn_case(name, pads, fab, envelope):
    """Choose the outline to trust when a drawing also holds a lid, an inner frame or a clearance."""
    size, grid = stated_size(name), is_grid(name, pads)
    cases = drawn_cases(fab, pads)
    # A case with rounded, bevelled or crooked corners is no plain outline, but its extent still shows it.
    if envelope and covers(pads, envelope) and (not cases or walled(fab, envelope)):
        cases = largest({*cases, envelope})

    def trusted(box):
        exact = size and not grid and error(box, size) <= _TOE
        return exact or seats(pads, box, grid)

    # A ball grid keeps every ball under its case, so an outline that bares one is a lid. Flat lands may stick out.
    cases = [box for box in cases if trusted(box)] or ([] if grid and "bga" in split(name)[1] else cases)
    if size and cases:
        close = min(cases, key=lambda box: error(box, size))
        if error(close, size) <= _TOLERANCE:
            return close
    return cases[0] if cases else None


def leadless_case(name, pads, fab, silk, envelope):
    """Return the evidence and the box of a package whose name says it is leadless."""
    grid = is_grid(name, pads)
    claim = stated_size(name) or (None if grid else confirmed_size(name, silk))
    stated = stated_cases(claim, pads, grid)
    size = stated[0] if len(stated) == 1 else None
    if case := drawn_case(name, pads, fab, envelope):
        # Lands that stop well inside the drawing show that it is a clearance.
        matches = size and error(case, claim) <= _TOLERANCE
        if size and not matches and not seats(pads, case, grid) and frees(pads, size, case):
            return "stated-size", size
        return "fabrication", case
    if any(bent_leads(pads, box) for box in outlines(fab)):
        return None
    marks = drawn_cases(silk, pads)
    if grid:
        marks = [box for box in marks if seats(pads, box, grid)]
    else:
        # Ink stops at the lands, so marks level with their ends say nothing about the case.
        marks = [box for box in marks if len(pads) >= 4 and all(free(p, box) for p in rim(pads))]
    if size:
        # Marks that every end crosses contradict a stated size that would hide those ends.
        if marks and frees(pads, marks[0], size):
            return None
        # A size that holds every land leaves nothing exposed, so their own extent is enough.
        held = not grid and all(max(past(p, size)) <= 0.01 for p in pads)
        return ("pad-envelope", pad_box(pads)) if held else ("stated-size", size)
    if marks:
        return "silkscreen", marks[0]
    # The lands of a land grid array end under its case, whatever their shape.
    array = grid or ("lga" in split(name)[1] and len(pads) >= 4 and any(rows(pads, axis) for axis in (0, 1)))
    return ("pad-envelope", pad_box(pads)) if array else None


def bent_leads(pads, box):
    """Tell whether the lands ring the case from just outside it, as gull-wing leads do."""
    near = (box[0] - 0.6, box[1] - 0.6, box[2] + 0.6, box[3] + 0.6)
    # A drawing that one land fills is that thermal land, not a case.
    filled = any(p[2] * p[3] > area(box) / 2 for p in pads)
    return not filled and not under(pads, box) and under(pads, near)


def spans(pads, box):
    """Tell whether a drawing lies over the middle of the lands."""
    outer = pad_box(pads)
    return all(box[i] <= (outer[i] + outer[i + 2]) / 2 <= box[i + 2] for i in (0, 1))


def seated_variant(name, pads, fab, envelope):
    """A library that holds leadless parts only supports lands that already show a seat."""
    library, item = split(name)
    if envelope and _LIBRARY.search(library) and not _OTHER.search(item) and not is_radio(name):
        return leadless_seat(pads, fab, drawn_case(name, pads, fab, envelope) or envelope)


def rooted(pads, box, toe):
    """Tell whether rows on opposite walls each cross their wall with at least half of every land inside."""
    if not seats(pads, box, False):
        return False
    crossed = [0, 0, 0, 0]
    middle = median(min(p[2:]) for p in pads)
    for p in rim(pads):
        reach = past(p, box)
        wall = max(range(4), key=lambda i: reach[i])
        # A chip can have more than one broad land for heat, and none of them says anything about a wall.
        if reach[wall] < -_INSET and min(p[2:]) > 2 * middle:
            continue
        if not toe - 1e-6 < reach[wall] <= p[wall // 2 + 2] / 2:
            return False
        if points(p) is None and min(p[2:]) <= 2 * middle:
            return False
        crossed[wall] += 1
    return min(crossed[:2]) >= 2 or min(crossed[2:]) >= 2


def flat_terminals(pads, box):
    """Tell a leadless chip by its lands alone: fine rows that start under its walls, around a broad land for heat.

    A bent lead stands on a land that lies mostly past the wall. Boards and leaded cases that keep their
    lands under the wall, such as a PLCC, use a pitch of 0.8 mm or more.
    """
    heat, ends = [], []
    for p in pads:
        (heat if max(past(p, box)) < -_INSET else ends).append(p)
    if max((p[2] * p[3] for p in heat), default=0) < area(box) / 10 or not rooted(ends, box, _TOE):
        return False
    walls = [[], [], [], []]
    for p in ends:
        reach = past(p, box)
        wall = max(range(4), key=lambda i: reach[i])
        walls[wall].append(p[1 - wall // 2])
    ranks = [sorted(wall) for wall in walls]
    return median(b - a for rank in ranks for a, b in zip(rank, rank[1:])) < _FINE


def packed(pads, box):
    """Tell whether equal square lands fill a case, too close together for a leaded one to fit between."""
    if any(points(p) is not None for p in pads) or len({p[2:] for p in pads}) > 1:
        return False
    for axis in (0, 1):
        ranks = sorted({round(p[axis], 3) for p in pads})
        if len(ranks) < 2 or max(b - a for a, b in zip(ranks, ranks[1:])) - pads[0][axis + 2] >= _CASE:
            return False
    return all(-_TOLERANCE <= max(past(p, box)[wall] for p in pads) <= 0.01 for wall in range(4))


def evident_case(name, pads, fab, silk):
    """Find the drawn case of a chip whose name gives no package type.

    Return False when ink shows such a case but leaves too little metal to trust its walls.
    """
    library, item = split(name)
    if len(pads) < 4 or names_leadless(name) or _OTHER.search(item) or is_radio(name) or "module" in name:
        return None
    # A library of leadless parts already says that such a case exists.
    ink_toe = _TOE if _LIBRARY.search(library) else _INK_TOE
    for evidence, lines, toe in (("fabrication", fab, _TOE), ("silkscreen", silk, ink_toe)):
        frame = corner_frame(lines)
        boxes = {*outlines(lines), frame and tuple(round(wall, 3) for wall in frame)} - {None}
        cases = [box for box in boxes if rooted(pads, box, toe) or packed(pads, box)]
        if cases:
            # Two outlines that both suit the lands leave the case unknown.
            return (evidence, cases[0]) if len(cases) == 1 else None
        if any(rooted(pads, box, _TOE) for box in boxes):
            return False
