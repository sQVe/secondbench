"""Estimate an unclear board outline from what its strokes enclose."""

import pcbnew as k

ERROR = 1_000
# Every stroke gives at least one point, and a preview refuses an outline with more points than this.
MOST = 10_000


def start(shape):
    """Return one point in the middle of the stroke."""
    if shape.GetShape() == k.SHAPE_T_POLY:
        return shape.GetPolyPoints()[0]
    return shape.GetEnd() if shape.GetShape() == k.SHAPE_T_CIRCLE else shape.GetStart()


def merged(shapes, width=None):
    """Return the area of the strokes, each with its own width or with this one."""
    area = k.SHAPE_POLY_SET()
    for shape in shapes:
        extra = (width - shape.GetWidth()) // 2 if width else 0
        shape.TransformShapeToPolygon(area, k.Edge_Cuts, extra, ERROR, k.ERROR_OUTSIDE)
    area.Simplify()
    return area


def closed_lines(board):
    """Return what each closed line of touching strokes encloses, up to the middle of the stroke."""
    items = [*board.GetDrawings(), *(item for fp in board.GetFootprints() for item in fp.GraphicalItems())]
    shapes = [i for i in items if isinstance(i, k.PCB_SHAPE) and i.GetLayer() == k.Edge_Cuts]
    if len(shapes) > MOST:
        return []
    area, lines = merged(shapes), []
    starts = [(shape, start(shape)) for shape in shapes]
    for index in range(area.OutlineCount()):
        if not area.HoleCount(index):
            continue
        whole = k.SHAPE_POLY_SET()
        whole.AddOutline(area.Outline(index))
        for hole in range(area.HoleCount(index)):
            whole.AddHole(area.Hole(index, hole))
        joined = [shape for shape, place in starts if whole.Contains(place)]
        if not joined:
            continue
        # One width for the whole line puts its middle at one distance from its rim.
        width = max(shape.GetWidth() for shape in joined)
        even, line = merged(joined, width), k.SHAPE_POLY_SET()
        for i in range(even.OutlineCount()):
            if even.HoleCount(i):
                line.AddOutline(even.Outline(i))
        line.Simplify()
        line.Deflate(width // 2, k.CORNER_STRATEGY_ALLOW_ACUTE_CORNERS, ERROR)
        lines.append(line)
    return lines


def outer_edge(board):
    """Return the board area, or None unless one closed edge holds every other one and every pad.

    A cutout that touches the edge is missing from the area. A closed line around a numbered pad is no cutout, because
    contacts need laminate. It can be the border between a board and the frame it is made in.
    """
    lines = closed_lines(board)
    if not lines:
        return None
    edge, *cutouts = sorted(lines, key=lambda line: line.Area(), reverse=True)
    pads = [pad for fp in board.GetFootprints() for pad in fp.Pads()]
    if edge.OutlineCount() != 1 or not all(edge.Contains(pad.GetPosition()) for pad in pads):
        return None
    contacts = [pad.GetPosition() for pad in pads if pad.GetNumber()]
    for cutout in cutouts:
        if any(not edge.Contains(cutout.Outline(i).CPoint(0)) for i in range(cutout.OutlineCount())):
            return None
    for cutout in cutouts:
        if not any(cutout.Contains(p) for p in contacts):
            edge.BooleanSubtract(cutout)
    return edge if edge.OutlineCount() == 1 else None
