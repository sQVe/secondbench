"""Invented leadless parts with a known case: what a body hides that should be reachable, and what it bares."""

from itertools import product
from math import cos, pi, sin

FAMILIES = {
    # key: (package name, case, lands on each left or right and top or bottom wall, thermal land)
    "quad": ("QFN-16", (4, 4), (4, 4), True),
    "quad-bare": ("VQFN-16", (4, 4), (4, 4), False),
    "oblong": ("QFN-20", (3, 4), (4, 6), True),
    "dual-3": ("DFN-6", (2, 3), (3, 0), True),
    "dual-3-wide": ("DFN-6", (3, 2), (3, 0), True),
    "dual-5": ("DFN-10", (3, 3), (5, 0), True),
    "dual-5-bare": ("TDFN-10", (3, 3), (5, 0), False),
    "dual-6-long": ("DFN-12", (3, 4), (6, 0), True),
    "dual-3-turned": ("DFN-6", (3, 2), (0, 3), True),
    "square": ("DFN-4", (2, 2), None, True),
    "balls": ("BGA-36", (5, 5), 6, False),
    "balls-2x3": ("DSBGA-6", (1.4, 2.2), (2, 3), False),
}
LENGTHS = (0.4, 0.8, 1.0)
OVERHANGS = (-0.3, -0.1, 0, 0.1, 0.25, 0.4)
DRAWINGS = (
    "none",
    "case",
    "inner frame",
    "lid",
    "dot",
    "rounded",
    "joined",
    "crooked",
    "rounded lid",
    "joined lid",
    "crooked lid",
    "clearance 0.3",
    "clearance 0.6",
    "only clearance 0.3",
    "only clearance 0.7",
)
SIZES = ("right", "swapped", "missing", "smaller", "larger")
SILKS = ("none", "marks", "level")


def land(number, x, y, width, height):
    return dict(number=str(number), at=(x, y), size=(width, height), drill=0)


def lands(family, length, overhang):
    _, (width, height), rows, thermal = FAMILIES[family]
    if family.startswith("balls"):
        columns, count = (rows, rows) if isinstance(rows, int) else rows
        return [
            land(f"{i}-{j}", (i - (columns - 1) / 2) * 0.8, (j - (count - 1) / 2) * 0.8, 0.4, 0.4)
            for i, j in product(range(columns), range(count))
        ]
    pads = []
    x, y = width / 2 + overhang - length / 2, height / 2 + overhang - length / 2
    if rows is None:
        pads = [land(f"{i}{j}", i * x, j * 0.65, length, min(length, 0.5)) for i, j in product((-1, 1), (-1, 1))]
    else:
        for sign in (-1, 1):
            for i in range(rows[0]):
                pads.append(land(f"x{sign}{i}", sign * x, (i - (rows[0] - 1) / 2) * 0.5, length, 0.25))
            for i in range(rows[1]):
                pads.append(land(f"y{sign}{i}", (i - (rows[1] - 1) / 2) * 0.5, sign * y, 0.25, length))
    if thermal:
        inner = [2 * (v - length / 2) - 0.4 for v in (x, y)]
        wide = inner[0] if rows is None or rows[0] else width - 0.6
        high = inner[1] if rows and rows[1] else height - 0.6
        pads.append(land("EP", 0, 0, max(0.3, wide), max(0.3, high)))
    return pads


def frame(width, height, grow=0):
    x, y = width / 2 + grow, height / 2 + grow
    corners = [(-x, -y), (x, -y), (x, y), (-x, y), (-x, -y)]
    return [list(edge) for edge in zip(corners, corners[1:])]


def rounded(width, height, radius=0.25):
    x, y = width / 2, height / 2
    lines = [
        [(-x + radius, -y), (x - radius, -y)],
        [(x, -y + radius), (x, y - radius)],
        [(x - radius, y), (-x + radius, y)],
        [(-x, y - radius), (-x, -y + radius)],
    ]
    for quarter, (i, j) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        angles = [(quarter + step / 6) * pi / 2 for step in range(7)]
        lines.append(
            [(i * (x - radius) + radius * cos(a), j * (y - radius) + radius * sin(a)) for a in angles]
        )
    return lines


def joined(width, height, bevel=0.5):
    """Draw a square case and a pin-one bevel that splits two of its walls."""
    x, y = width / 2, height / 2
    top, side = (-x + bevel, -y), (-x, -y + bevel)
    points = [top, (x, -y), (x, y), (-x, y), side, (-x, -y), top]
    return [*map(list, zip(points, points[1:])), [side, top]]


def crooked(width, height, slip=0.02):
    x, y = width / 2, height / 2
    points = [(-x, -y), (x + slip, -y), (x, y), (-x, y), (-x, -y)]
    return [list(edge) for edge in zip(points, points[1:])]


def dot(x, y):
    return [[(x + a, y + b) for a, b in line] for line in frame(0.2, 0.2)]


def corners(width, height, grow):
    x, y = width / 2 + grow, height / 2 + grow
    return [
        line
        for i, j in ((1, -1), (1, 1), (-1, 1))
        for line in ([(i * x, j * y), (i * (x - 0.3), j * y)], [(i * x, j * y), (i * x, j * (y - 0.3))])
    ]


def drawing(kind, case):
    case_lines = frame(*case)
    shapes = dict(rounded=rounded, joined=joined, crooked=crooked)
    shape, _, inner = kind.partition(" ")
    if shape in shapes:
        return shapes[shape](*case) + (frame(*case, -0.4) if inner else [])
    return {
        "none": [],
        "case": case_lines,
        "inner frame": case_lines + frame(*case, -0.3),
        "lid": case_lines + frame(*case, -0.4),
        "clearance 0.3": case_lines + frame(*case, 0.3),
        "clearance 0.6": case_lines + frame(*case, 0.6),
        "dot": case_lines + dot(-case[0] / 2 - 0.6, -case[1] / 2 - 0.6),
        "only clearance 0.3": frame(*case, 0.3),
        "only clearance 0.7": frame(*case, 0.7),
    }[kind]


def named(family, size):
    name, (width, height), *_ = FAMILIES[family]
    if size == "missing":
        return f"Lab:{name}"
    if size == "swapped":
        width, height = height, width
    step = {"smaller": -1, "larger": 1}.get(size, 0)
    return f"Lab:{name}_{width + step:g}x{height + step:g}mm"


def sweep():
    for family, length, overhang, fab, size, silk in product(FAMILIES, LENGTHS, OVERHANGS, DRAWINGS, SIZES, SILKS):
        _, case, *_ = FAMILIES[family]
        if family.startswith("balls") and (length, overhang) != (LENGTHS[0], OVERHANGS[0]):
            continue
        if size == "swapped" and case[0] == case[1] or size == "smaller" and min(case) < 2:
            continue
        # Silkscreen counts only where nothing is drawn on the fabrication layer.
        if fab != "none" and silk != "none":
            continue
        ink = {"none": [], "marks": corners(*case, 0.1), "level": corners(*case, max(0.05, overhang))}[silk]
        key = dict(family=family, length=length, overhang=overhang, fab=fab, size=size, silk=silk)
        yield key, named(family, size), lands(family, length, overhang), drawing(fab, case), ink, case


def past(pad, half):
    """Return how far a land runs out past each wall of a body centred on the part."""
    return [sign * pad["at"][i] + pad["size"][i] / 2 - half[i][sign > 0] for i in (0, 1) for sign in (-1, 1)]


def excuse(key):
    """Say why no rule can be right for this input: the same input also fits another case."""
    fab, size = key["fab"], key["size"]
    if fab.startswith("only"):
        return "the only outline is a clearance"
    if fab.startswith("clearance") and size not in ("right", "swapped"):
        return "a case in a clearance looks like a frame in a case"
    if size in ("smaller", "larger") and fab == "none":
        return "the wrong name is the only evidence"
    if key["overhang"] == -0.3 and fab == "none" and key["family"] == "dual-3-wide":
        return "the lands fit the stated size only the other way round"
    if size == "smaller" and fab.endswith("lid"):
        return "the wrong name matches the lid"
    if key["overhang"] == -0.3 and size == "smaller":
        return "the lands and the wrong name agree that the drawing is a clearance"
    if key["overhang"] == -0.3 and fab.endswith(("lid", "frame")) and size not in ("right", "swapped"):
        return "a case in a clearance looks like a frame in a case"


def harm(pads, case, fit):
    """Count the exposed ends the body hides, and measure the deepest covered metal it bares."""
    true = [(case[i] / 2, case[i] / 2) for i in (0, 1)]
    if not fit:
        return 0, None
    middle, size = (fit["offsetX"], fit["offset"]), (fit["width"], fit["height"])
    body = [(size[i] / 2 - middle[i], size[i] / 2 + middle[i]) for i in (0, 1)]
    hidden, bared = 0, 0
    for pad in pads:
        want, got = past(pad, true), past(pad, body)
        hidden += max(want) > 0.01 >= max(got)
        bared = max(bared, *(g - max(w, 0) for g, w in zip(got, want)))
    return hidden, round(bared, 3)
