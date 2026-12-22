"""Close one tiny gap in a private preview's outline, and only when nothing about it is ambiguous."""

from bisect import bisect_right
from collections import defaultdict
from math import acos, ceil, cos, isqrt, sin

import pcbnew as k

# Every length is a whole number of nanometres.
WIDEST = 50_000
SAG = 1_000
POINT_LIMIT = 20_000
PAIR_LIMIT = 2_000_000
OPEN_SHAPES = (k.SHAPE_T_SEGMENT, k.SHAPE_T_ARC, k.SHAPE_T_BEZIER)


def squared(p, q):
    return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2


def arc_points(arc):
    center, radius = arc.GetCenter(), arc.GetRadius()
    start, sweep = arc.GetArcAngleStart().AsRadians(), arc.GetArcAngle().AsRadians()
    steps = ceil(abs(sweep) / (2 * acos(1 - min(SAG / radius, 1))))
    angles = [start + sweep * i / steps for i in range(1, steps)]
    return [(round(center.x + radius * cos(a)), round(center.y + radius * sin(a))) for a in angles]


def center_line(shape):
    """List the points along an open shape, from its start to its end."""
    middle = []
    if shape.GetShape() == k.SHAPE_T_ARC:
        middle = arc_points(shape)
    elif shape.GetShape() == k.SHAPE_T_BEZIER:
        shape.RebuildBezierToSegmentsPointsList(SAG)
        middle = shape.GetBezierPoints()[1:-1]
    return [tuple(p) for p in (shape.GetStart(), *middle, shape.GetEnd())]


def ring(line):
    points = [tuple(line.CPoint(i)) for i in range(line.PointCount())]
    return [p for i, p in enumerate(points) if p != points[i - 1]]


def closed_rings(shape):
    """List the points around a circle, rectangle or polygon along the middle of its stroke."""
    filled = shape.Duplicate().Cast()
    filled.SetWidth(0)
    filled.SetFilled(True)
    area = k.SHAPE_POLY_SET()
    filled.TransformShapeToPolygon(area, k.Edge_Cuts, 0, SAG, k.ERROR_INSIDE)
    return [ring(area.Outline(i)) for i in range(area.OutlineCount())]


def trace(shapes):
    """List the points along the open shapes and around the closed ones, or None once there are too many."""
    lines, rings, points = [], [], 1
    for shape in shapes:
        if shape.GetShape() in OPEN_SHAPES:
            lines.append(center_line(shape))
            points += len(lines[-1]) - 1
        else:
            around = closed_rings(shape)
            rings += around
            points += sum(map(len, around))
        if points > POINT_LIMIT:
            return None
    return lines, rings


class Ends:
    """Find the shape ends near a point without comparing every pair. End n belongs to shape n // 2."""

    def __init__(self, points):
        self.points, self.cells = points, defaultdict(list)
        for n, (x, y) in enumerate(points):
            self.cells[x // WIDEST, y // WIDEST].append(n)

    def near(self, point, reach):
        column, row = point[0] // WIDEST, point[1] // WIDEST
        for cell in ((column + i, row + j) for i in (-1, 0, 1) for j in (-1, 0, 1)):
            for n in self.cells.get(cell, ()):
                if squared(self.points[n], point) <= reach**2:
                    yield n


def pair_ends(ends, joint):
    """Pair every end with the one it meets. Return the pairs and the two loose ends, or None."""
    mates, loose = {}, []
    for n, point in enumerate(ends.points):
        met = []
        for other in ends.near(point, joint):
            if other != n:
                met.append(other)
            if len(met) > 1:
                return None
        if met:
            mates[n] = met[0]
        else:
            loose.append(n)
    if len(loose) != 2:
        return None
    a, b = loose
    return mates | {a: b, b: a}, loose


def drawn_loops(lines, mates, loose):
    """Follow the paired ends around each loop. Where two ends meet, keep only the first."""
    loops, seen = [], set()
    for first in range(len(lines)):
        if first in seen:
            continue
        loop, entry = [], 2 * first
        while entry // 2 not in seen:
            shape = entry // 2
            seen.add(shape)
            line = lines[shape] if entry % 2 == 0 else lines[shape][::-1]
            loop += line if entry in loose else line[1:]
            entry = mates[entry ^ 1]
        loops.append([p for i, p in enumerate(loop) if p != loop[i - 1]])
    return loops


def side(a, b, c):
    turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return (turn > 0) - (turn < 0)


def meets(a, b, c, d):
    """Say whether the lines ab and cd share any point, given that their bounding boxes overlap."""
    return side(a, b, c) * side(a, b, d) <= 0 and side(c, d, a) * side(c, d, b) <= 0


def overlaps(spans):
    """Count the pairs of (first, last) spans that share a point."""
    firsts = sorted(first for first, _ in spans)
    return sum(bisect_right(firsts, last) for _, last in spans) - len(spans) * (len(spans) + 1) // 2


def simple(loops):
    """Say whether no loop touches itself or another. KiCad would silently merge or split those."""
    if any(len(loop) < 3 for loop in loops):
        return False
    lines = [(loop[i - 1], b, number, i) for number, loop in enumerate(loops) for i, b in enumerate(loop)]
    spans = [[tuple(sorted((a[axis], b[axis]))) for a, b, _, _ in lines] for axis in (0, 1)]
    # Sweep along the axis with less to compare, so turning or mirroring a board never changes the answer.
    pairs, axis = min((overlaps(spans[axis]), axis) for axis in (0, 1))
    if pairs > PAIR_LIMIT:
        return False
    boxed = sorted(zip(spans[axis], spans[1 - axis], lines))
    for index, ((_, last), (low, high), (a, b, number, i)) in enumerate(boxed):
        for later in range(index + 1, len(boxed)):
            (first, _), (other_low, other_high), (c, d, other, j) = boxed[later]
            if first > last:
                break
            if other_low > high or other_high < low:
                continue
            neighbours = number == other and abs(i - j) in (1, len(loops[number]) - 1)
            if not neighbours and meets(a, b, c, d):
                return False
    return True


def crowded(shapes, owners, ends, loose, bridge):
    """Say whether anything but the two loose shapes comes close enough to claim the gap."""
    if any(n not in loose for end in loose for n in ends.near(ends.points[end], WIDEST)):
        return True
    for index, shape in enumerate(shapes):
        if index in owners:
            continue
        stroke = k.SHAPE_POLY_SET()
        shape.TransformShapeToPolygon(stroke, k.Edge_Cuts, 0, SAG, k.ERROR_OUTSIDE)
        if stroke.Collide(bridge, 0):
            return True
    return False


def bridged(board, start, end, width):
    """Let KiCad build the outline with one more line, which never stays on the board."""
    line = k.PCB_SHAPE(board, k.SHAPE_T_SEGMENT)
    line.SetLayer(k.Edge_Cuts)
    line.SetStart(start)
    line.SetEnd(end)
    line.SetWidth(width)
    outline = k.SHAPE_POLY_SET()
    board.Add(line)
    try:
        return outline if board.GetBoardPolygonOutlines(outline, False) else None
    finally:
        board.Remove(line)


def encloses(line, width):
    """Say whether a loop leaves any area inside its own stroke."""
    area = k.SHAPE_POLY_SET()
    area.AddOutline(line)
    area.Deflate(width // 2, k.CORNER_STRATEGY_ALLOW_ACUTE_CORNERS, SAG)
    return area.OutlineCount() > 0


def close_gap(board):
    """Return the closed outline with the gap's size and place, or None. The board itself never changes."""
    drawings = [*board.GetDrawings(), *(item for fp in board.GetFootprints() for item in fp.GraphicalItems())]
    edges = [d for d in drawings if isinstance(d, k.PCB_SHAPE) and d.GetLayer() == k.Edge_Cuts]
    shapes = sorted(edges, key=lambda d: d.GetShape() not in OPEN_SHAPES)
    opened = [d for d in shapes if d.GetShape() in OPEN_SHAPES]

    ends = Ends([tuple(p) for d in opened for p in (d.GetStart(), d.GetEnd())])
    paired = pair_ends(ends, board.GetOutlinesChainingEpsilon())
    if not paired:
        return None

    mates, loose = paired
    a, b = (ends.points[n] for n in loose)
    owners = {n // 2 for n in loose}
    widths = [opened[n // 2].GetWidth() for n in loose]
    gap = squared(a, b)
    if gap > WIDEST**2 or 4 * gap >= sum(widths) ** 2:
        return None

    traced = trace(shapes)
    if not traced:
        return None

    start, end = k.VECTOR2I(*a), k.VECTOR2I(*b)
    if crowded(shapes, owners, ends, loose, k.SEG(start, end)):
        return None

    lines, rings = traced
    loops = drawn_loops(lines, mates, loose) + rings
    if not simple(loops):
        return None

    outline = bridged(board, start, end, max(widths))
    if not outline:
        return None

    edge = [(outline.Outline(i), "edge") for i in range(outline.OutlineCount())]
    cutouts = [(outline.Hole(i, j), "cutout") for i in range(len(edge)) for j in range(outline.HoleCount(i))]
    repaired = [(line, place) for line, place in edge + cutouts if {a, b} & set(ring(line))]
    if len(edge + cutouts) != len(loops) or len(repaired) != 1:
        return None

    line, place = repaired[0]
    if not encloses(line, max(widths)):
        return None

    # Round up, so the reported size never looks smaller than the real one.
    return outline, dict(size=isqrt(gap - 1) + 1, place=place)
