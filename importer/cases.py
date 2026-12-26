"""Cross-check package dimensions against drawings in the local footprint frame."""

from collections import defaultdict
from itertools import combinations
from math import atan2, hypot, tau
import re
from statistics import median

from land_patterns import fit, group_rows, transpose


_NUMBER = r"([0-9]{1,2}(?:\.[0-9]{1,4})?)"
_SIZE = re.compile(
    rf"(?:^|(?<=[\s,(;])){_NUMBER}\s*[x×]\s*{_NUMBER}\s*(?:[x×]|mm\s*,?\s*H)\s*{_NUMBER}\s*mm(?=$|[\s,;)])",
    re.I,
)


def described_size(description):
    if not description or len(description) > 1024:
        return None
    # Datasheet filenames can contain dimensions for other parts in the series.
    text = re.split(r"https?://|www\.", description, maxsplit=1, flags=re.I)[0]
    sizes = list(_SIZE.finditer(text))
    if len(sizes) != 1:
        return None
    size = sizes[0]
    before = text[: size.start()].rstrip(" ,")
    after = text[size.end() :].lstrip()
    context = before.rsplit(",", 1)[-1] + " " + after.split(",", 1)[0]
    if re.search(r"\b(?:pads?|lands?|clearance|courtyard|cutout|holes?|slots?|paste|stencil)\b", context, re.I):
        return None
    if re.search(r"[0-9]\s*[x×]$", before, re.I) or re.match(r"[x×]\s*\d", after, re.I):
        return None
    width, height, depth = map(float, size.groups())
    if min(width, height, depth) >= 0.1 and depth <= 30:
        return dict(width=width, height=height, depth=depth)


def bounds(points):
    xs = [p["x"] for p in points]
    ys = [p["y"] for p in points]
    return (min(xs), min(ys), max(xs), max(ys))


def strokes(lines):
    return {
        tuple(sorted(((a["x"], a["y"]), (b["x"], b["y"]))))
        for line in lines
        for a, b in zip(line, line[1:])
        if a != b
    }


def linked(lines):
    """Split a drawing into graphs of strokes that share their ends."""
    graph = defaultdict(set)
    for a, b in strokes(lines):
        graph[a].add(b)
        graph[b].add(a)
    while graph:
        pending = [next(iter(graph))]
        piece = {}
        while pending:
            p = pending.pop()
            if p in graph:
                piece[p] = graph.pop(p)
                pending.extend(piece[p])
        yield piece


def contours(lines):
    # A pin-one marker or a diagonal through the case can be a separate drawing.
    for piece in linked(lines):
        if len(piece) >= 4 and all(len(ends) == 2 for ends in piece.values()):
            yield list(piece)


def limits(loop):
    u, v = zip(*loop)
    return min(u), min(v), max(u), max(v)


def sides(loop):
    return zip(loop, loop[1:] + loop[:1])


def rectangle(loop):
    x, y, x1, y1 = limits(loop)
    corners = len(loop) == 4 and all(a in (x, x1) and b in (y, y1) for a, b in loop)
    # Diagonals can join the same four corners into a bow-tie.
    return corners and all(p[0] == q[0] or p[1] == q[1] for p, q in sides(loop))


def bevelled(loop):
    """Tell whether a loop is a rectangle that one straight cut leaves without a corner."""
    x, y, x1, y1 = limits(loop)
    corners = {(x, y), (x1, y), (x, y1), (x1, y1)}
    cut = list(corners.difference(loop))
    if len(loop) != 5 or len(cut) != 1:
        return False
    a, b = sorted(set(loop) - corners, key=lambda p: p[0] != cut[0][0])
    slanted = sum(p[0] != q[0] and p[1] != q[1] for p, q in sides(loop))
    return a[0] == cut[0][0] and b[1] == cut[0][1] and slanted == 1


def moulded_body(lines):
    cases = [limits(loop) for loop in contours(lines) if rectangle(loop) or bevelled(loop)]
    return cases[0] if len(cases) == 1 else None


def leadless_seat(pads, fab, box):
    if not box or len(pads) < 4:
        return None
    edges = strokes(fab)
    for axis in (0, 1):
        low, high = box[axis], box[axis + 2]
        centers = [p[axis] for p in pads]
        if min(centers) < low - 0.01 or max(centers) > high + 0.01:
            return None
        if max(centers) - min(centers) < (high - low) / 2:
            return None
        across = 1 - axis
        span = box[across + 2] - box[across]
        for wall in (low, high):
            if not any(
                abs(a[axis] - wall) < 0.01
                and abs(b[axis] - wall) < 0.01
                and abs(a[across] - b[across]) >= span / 2
                for a, b in edges
            ):
                return None
    return fit("leadless", "fabrication", box)


def paired_device(name, pads, box, clearance):
    pair = len(pads) == 2 and any(abs(pads[0][i] - pads[1][i]) < 0.05 for i in (0, 1))
    corners = len(pads) == 4 and len({p[:2] for p in pads}) == 4 and all(group_rows(pads, i) for i in (0, 1))
    if "crystal" in name and box and (pair or corners):
        return fit("crystal", "fabrication", box)
    if not corners or not re.search(r"(^|:)led[-_]", name):
        return None
    if box:
        axis = min((0, 1), key=lambda i: sum(min(abs(p[i] - box[i]), abs(p[i] - box[i + 2])) for p in pads))
        return fit("led", "four-lands", box, axis=axis)
    dimensions = re.search(r"[-_]l(\d{1,2}(?:\.\d+)?)-w(\d{1,2}(?:\.\d+)?)", name)
    if dimensions:
        w, h = map(float, dimensions.groups())
        if all(abs(abs(x) - w / 2) < dx / 2 and abs(y) < h / 2 for x, y, dx, _ in pads):
            edges = [-w / 2, -h / 2, w / 2, h / 2]
            if clearance:
                # A rounded dimension cannot justify exceeding a tighter drawing.
                for axis, text in enumerate(dimensions.groups()):
                    digits = len(text.partition(".")[2])
                    low, high = clearance[axis], clearance[axis + 2]
                    nominal = float(text)
                    if (
                        digits
                        and abs(high - low - nominal) <= 0.5 * 10**-digits + 1e-6
                        and abs(high + low) < 0.025
                        and high - low < nominal
                    ):
                        edges[axis], edges[axis + 2] = low, high
            return fit("led", "four-lands", edges, axis=0)


def sop_case(name, pads, silk):
    dimensions = re.search(
        r"(?:^|[:_])(?:[tvm]?ss?op|soic|msop)-?\d+[_-].*?(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x(\d+(?:\.\d+)?))?mm",
        name,
    )
    if not dimensions:
        return None
    box = moulded_body([line for line in silk if len(line) <= 5])
    if not box:
        return None
    size = sorted(map(float, dimensions.groups()[:2]))
    if any(abs(a - b) > 0.05 for a, b in zip(size, sorted([box[2] - box[0], box[3] - box[1]]))):
        return None
    for axis in (0, 1):
        pair = group_rows(pads, axis)
        if not pair or min(map(len, pair)) < 2:
            continue
        if not all(box[1 - axis] < p[1 - axis] < box[3 - axis] for p in pads):
            continue
        if pair[0][0][axis] < box[axis] < box[axis + 2] < pair[1][0][axis]:
            return box


def array_body(name, pads, lands, fab):
    led = re.search(r"(?:^|:)led[-_].*plcc", name)
    if not led and not re.search(r"(?:^|:)(?:r|resistor)[_-](?:array|matrix|network)", name):
        return None
    if len({land["number"] for land in lands if land["number"]}) != len(pads):
        return None
    for axis in (0, 1):
        pair = group_rows(pads, axis)
        if not pair:
            continue
        a, b = pair
        if not 2 <= len(a) == len(b) <= 16:
            continue
        along = 1 - axis
        if not all(abs(p[along] - q[along]) < 0.025 for p, q in zip(a, b)):
            continue
        gaps = [q[along] - p[along] for p, q in zip(a, a[1:])]
        if min(gaps) <= 0 or max(gaps) > 1.25 * min(gaps):
            continue
        lo, hi = a[0][along] - a[0][along + 2] / 2, a[-1][along] + a[-1][along + 2] / 2
        left, right = a[0][axis], b[0][axis]
        if right - left < max(p[axis + 2] for p in pads):
            continue
        box = (lo, left, hi, right) if axis else (left, lo, right, hi)
        if fab:
            if not all(
                abs(p[axis] - wall) < p[axis + 2] / 2
                for group, wall in ((a, fab[axis]), (b, fab[axis + 2]))
                for p in group
            ):
                continue
            if not all(fab[along] < p[along] < fab[along + 2] for p in pads):
                continue
            box = fab
        elif led or not all(p[axis + 2] > p[along + 2] for p in pads):
            continue
        return fit("led" if led else "array", "paired-array", box, axis=axis, pitch=round(median(gaps), 5))


def round_drawing(line):
    if len(line) < 12 or hypot(line[0]["x"] - line[-1]["x"], line[0]["y"] - line[-1]["y"]) > 0.001:
        return None
    a, b, c, d = bounds(line)
    x, y = (a + c) / 2, (b + d) / 2
    radii = [hypot(p["x"] - x, p["y"] - y) for p in line]
    inner, outer = min(radii), max(radii)
    if inner < 0.1 or outer - inner > min(0.35, 0.35 * outer) or abs(c - a - (d - b)) > 0.04 * outer:
        return None
    # KiCad can return both rims of a single circular pen stroke.
    if all(min(r - inner, outer - r) < 0.025 * outer for r in radii):
        return x, y, outer


def radial_can(name, pads, artwork):
    match = re.search(r"(?:^|:)c(?:pol|p)[_-]rm(\d+(?:\.\d+)?)mm[_-](\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm", name)
    standard = re.search(r"(?:^|:)cp_radial_(?:tantal_)?d(\d+(?:\.\d+)?)mm_p(\d+(?:\.\d+)?)mm", name)
    bead = "radial_tantal_" in name
    if match:
        pitch, diameter, depth = map(float, match.groups())
    elif standard:
        diameter, pitch = map(float, standard.groups())
        depth = diameter * 1.55 if bead else max(5, diameter)
    else:
        return None
    if len(pads) not in (2, 3) or not 0 < pitch < diameter <= 50 or not 1 <= depth <= 80:
        return None
    r = diameter / 2
    for x, y, radius in filter(None, map(round_drawing, artwork)):
        if abs(r - radius) > 0.15 or not all(hypot(p[0] - x, p[1] - y) < r for p in pads):
            continue
        leads = [p for p in pads if abs(hypot(p[0] - x, p[1] - y) - pitch / 2) < 0.05]
        opposed = sum(
            hypot(a[0] + b[0] - 2 * x, a[1] + b[1] - 2 * y) < 0.1 for a, b in combinations(leads, 2)
        )
        if opposed == 1:
            return fit(
                "through",
                "radial-bead" if bead else "radial-can",
                (x - r, y - r, x + r, y + r),
                depth=round(depth, 4),
            )


class Overworked(Exception):
    """The drawings of this board took all the steps that one import may spend on them."""


# Each import runs in its own process, so this counts for one board. Every step visits one point or one pad.
# Fifty of KiCad's largest terminal blocks on each face need about half of it.
steps = dict(left=2_000_000)


def spend(count):
    steps["left"] -= count
    if steps["left"] < 0:
        raise Overworked


def boundary(piece):
    """Walk around the outside of joined strokes. Lines drawn across the case stay inside the walk."""
    start = min(piece)
    loop = [start]
    before = (start[0] - 1, start[1])
    seen = {start}
    p = start
    while True:
        back = atan2(before[1] - p[1], before[0] - p[0])

        def turn(q):
            angle = (atan2(q[1] - p[1], q[0] - p[0]) - back) % tau
            return angle if q != before and angle > 1e-4 else tau

        before, p = p, min(sorted(piece[p]), key=turn)
        if p == start:
            return loop if len(loop) >= 4 else None
        # A walk that meets itself is not one plain outline. Stopping here also visits each point only once.
        if p in seen:
            return None
        seen.add(p)
        loop.append(p)


def drawing_pieces(lines):
    """Split a drawing into joined pieces. Only a circle or an outer loop encloses an area."""
    rest = []
    for line in lines:
        if disc := round_drawing(line):
            x, y, outer = disc
            # Measure to the middle of the pen stroke when both of its rims are drawn.
            r = (outer + min(hypot(p["x"] - x, p["y"] - y) for p in line)) / 2
            yield dict(points=[(x, y)], box=(x - r, y - r, x + r, y + r), disc=(x, y, r))
        else:
            rest.append(line)
    for piece in linked(rest):
        # A lead can start at a corner of the case. Take such loose ends off before walking around it.
        ends = [p for p in piece if len(piece[p]) == 1]
        while ends:
            p = ends.pop()
            points = [p]
            while len(piece.get(p, ())) == 1:
                q = piece.pop(p).pop()
                piece[q].discard(p)
                points.append(q)
                p = q
            if not piece.get(p):
                piece.pop(p, None)
            if len(points) > 1:
                yield dict(points=points, box=limits(points))
        if not piece:
            continue
        case = dict(points=list(piece), box=limits(piece))
        if loop := boundary(piece):
            x, y, u, v = case["box"]
            area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(loop, loop[1:] + loop[:1]))) / 2
            case["ring"] = loop
            # The view draws a box, so a loop with large recesses would cover free pads.
            if area >= 0.85 * (u - x) * (v - y):
                case["loop"] = loop
        yield case


def inset(piece, point):
    """Measure how far a point lies inside an enclosing piece. Outside is negative."""
    x, y = point
    if "disc" in piece:
        return piece["disc"][2] - hypot(x - piece["disc"][0], y - piece["disc"][1])
    inside = False
    nearest = float("inf")
    loop = piece["loop"]
    spend(len(loop))
    for (a, b), (c, d) in zip(loop, loop[1:] + loop[:1]):
        if (b > y) != (d > y) and x < a + (y - b) * (c - a) / (d - b):
            inside = not inside
        u, v = c - a, d - b
        t = max(0, min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v)))
        nearest = min(nearest, hypot(x - a - t * u, y - b - t * v))
    return nearest if inside else -nearest


def encloses(piece, hole):
    x, y, w, h = hole
    r = min(w, h) / 2
    ends = {(x + i * (w / 2 - r), y + j * (h / 2 - r)) for i in (-1, 1) for j in (-1, 1)}
    return all(inset(piece, end) >= r - 0.01 for end in ends)


def is_lead(piece, pad, case):
    """Recognise a narrow drawing from the case to the pad, or to the gap that silkscreen leaves."""
    x, y, u, v = piece["box"]
    spend(len(piece["points"]))
    return (
        "disc" not in piece
        and min(u - x, v - y) <= max(pad[2:])
        and any(all(abs(p[i] - pad[i]) <= pad[i + 2] / 2 + 0.4 for i in (0, 1)) for p in piece["points"])
        and any(inset(case, p) >= -0.1 for p in piece["points"])
    )


def straddled(case, holes):
    """Check for leads that leave both ends of a case by the same distance."""
    if "disc" in case and any(inset(case, hole[:2]) < 0 for hole in holes):
        return False
    box = case["box"]
    for axis in (0, 1):
        low, high = box[axis], box[axis + 2]
        ends = [[], []]
        for hole in holes:
            far = hole[axis] > (low + high) / 2
            ends[far].append(hole[axis] - high if far else low - hole[axis])
        along = 1 - axis
        between = all(
            box[along] <= hole[along] - hole[along + 2] / 2
            and hole[along] + hole[along + 2] / 2 <= box[along + 2]
            for hole in holes
        )
        if between and all(ends) and max(map(max, ends)) - min(map(min, ends)) <= 0.3:
            return True
    return False


def carried(case, pads, holes, pieces):
    """Name how a case holds its leads: inside it, along drawn leads, or out of both ends."""
    spend(len(holes))
    loose = [i for i, hole in enumerate(holes) if not encloses(case, hole)]
    if not loose:
        return "seated"
    unled = [holes[i] for i in loose if not any(is_lead(p, pads[i], case) for p in pieces if p is not case)]
    if not unled:
        return "led"
    return "straddled" if straddled(case, unled) else None


def alone(case, pads, pieces):
    """Check that nothing but leads and a few small marks is drawn beyond a case."""
    margin = 0.6
    x, y, u, v = case["box"]
    spend(len(pieces))
    marks = 0
    for piece in pieces:
        a, b, c, d = piece["box"]
        if x - margin <= a and y - margin <= b and c <= u + margin and d <= v + margin:
            continue
        if any(is_lead(piece, pad, case) for pad in pads):
            continue
        marks += 1
        if max(c - a, d - b) > 1.6 or marks > 4:
            return False
    return True


def drilled_case(pads, holes, lines):
    """Find the one drawn case that carries every drilled lead.

    Return its box, whether it is round, how it carries the leads and whether its pins stay clear of it.
    """
    try:
        return carrying_case(pads, holes, lines)
    except Overworked:
        return None


def carrying_case(pads, holes, lines):
    spend(sum(map(len, lines)))
    pieces = list(drawing_pieces(lines))
    closed = [p for p in pieces if "disc" in p or "loop" in p]
    found = None
    for case in closed:
        x, y, u, v = case["box"]
        if min(u - x, v - y) >= 1 and alone(case, pads, pieces):
            if support := carried(case, pads, holes, pieces):
                if found:
                    return None
                found = case, support
    if not found:
        return None
    case, support = found
    # A second outline that also holds every pin leaves the true size open.
    if any(all(encloses(other, hole) for hole in holes) for other in closed if other is not case):
        return None
    # Pins that leave both ends evenly show that the case lies between them, even if a hole meets its wall.
    room = 0 if support == "straddled" else 0.5
    clear = all(inset(case, hole[:2]) <= 1e-6 - max(hole[2:]) * room for hole in holes)
    return case["box"], "disc" in case, support, clear


def inset_coil(pads, fab):
    case = moulded_body(fab)
    if not case or min(case[2] - case[0], case[3] - case[1]) < 3:
        return None
    if not all(
        case[i] < p[i] - p[i + 2] / 2 and p[i] + p[i + 2] / 2 < case[i + 2] for p in pads for i in (0, 1)
    ):
        return None
    a, b = pads
    if any(abs(a[i] + b[i] - case[i] - case[i + 2]) > 0.08 for i in (0, 1)):
        return None
    for axis in (0, 1):
        if abs(a[1 - axis] - b[1 - axis]) < 0.05 and abs(a[axis] - b[axis]) > (a[axis + 2] + b[axis + 2]) / 2:
            return fit("inductor", "bottom-lands", case, axis=axis)


def choke(pads, silk):
    axis = int(abs(pads[0][0] - pads[1][0]) < 0.05)
    a, b = sorted(map(transpose, pads) if axis else pads)
    if abs(a[1] - b[1]) > 0.05:
        return None
    lines = [line for line in silk if len(line) < 20]
    for loop in contours(lines):
        if len(loop) != 16:
            continue
        if axis:
            loop = [(y, x) for x, y in loop]
        x, y, u, v = limits(loop)
        if not (a[0] - a[2] / 2 <= x < a[0] and b[0] < u <= b[0] + b[2] / 2):
            continue
        if abs(a[1] - (y + v) / 2) > 0.1 or v - y < 2 * max(a[3], b[3]):
            continue
        recesses = [p for p in loop if p[0] not in (x, u) and p[1] not in (y, v)]
        if len(recesses) == 4 and rectangle(recesses):
            left, top, right, bottom = limits(recesses)
            if a[0] < left < right < b[0] and top < a[1] < bottom:
                box = (x, y, u, v)
                return fit(
                    "inductor",
                    "recessed-sides",
                    transpose(box) if axis else box,
                    axis=axis,
                    depth=round((v - y) / 2, 4),
                )


def spring(name, lines):
    if not re.search(r"(?:^|[:_-])(?:spring|buzzer)[_-]contact(?:$|[_-])", name):
        return None
    arms = [
        bounds(line)
        for line in lines
        if len(line) == 5 and line[0] == line[-1] and rectangle([(p["x"], p["y"]) for p in line[:-1]])
    ]
    if len(arms) != 2:
        return None
    left, right = sorted(arms)
    if not left[0] < right[0] < left[2] < right[2] or min(a[2] - a[0] for a in arms) < 2 * max(
        a[3] - a[1] for a in arms
    ):
        return None
    gap = max(left[1], right[1]) - min(left[3], right[3])
    if not 0 <= gap < 0.25:
        return None
    for x, y, r in filter(None, map(round_drawing, lines)):
        if (x < left[0] + 2 * r or x > right[2] - 2 * r) and any(
            a < x < c and b < y < d for a, b, c, d in arms
        ):
            return fit(
                "contact", "spring-arms", (left[0], min(left[1], right[1]), right[2], max(left[3], right[3]))
            )


def tactile(pads, fab, box):
    if len(pads) != 4 or not all(group_rows(pads, i) for i in (0, 1)):
        return None
    octagons = []
    for loop in contours([line for line in fab if len(line) <= 9]):
        if len(loop) != 8:
            continue
        x, y, u, v = limits(loop)
        if all(
            sum(1 for p in loop if p[axis] == edge) == 2 for axis, edge in ((0, x), (0, u), (1, y), (1, v))
        ):
            octagons.append((x, y, u, v))
    if len(octagons) > 2:
        return None
    shell = min(octagons) if octagons else box
    if not shell:
        return None
    drawn = bounds([p for line in fab for p in line])
    span = min(shell[i + 2] - shell[i] for i in (0, 1))
    limit = span * 0.8
    if len(octagons) == 2:
        button = max(octagons)
        if not all(shell[i] < button[i] < button[i + 2] < shell[i + 2] for i in (0, 1)):
            return None
        limit = min(button[i + 2] - button[i] for i in (0, 1))
    center = tuple((shell[i] + shell[i + 2]) / 2 for i in (0, 1))
    tips = [
        r for x, y, r in filter(None, map(round_drawing, fab)) if hypot(x - center[0], y - center[1]) < 0.05
    ]
    if not tips or 2 * max(tips) >= limit:
        return None
    for axis in (0, 1):
        a, b = group_rows(pads, axis)
        if not a[0][axis] < shell[axis] < shell[axis + 2] < b[0][axis]:
            continue
        # Pin strokes may project beyond the two soldered walls.
        if any(abs(drawn[i] - shell[i]) > 0.05 for i in (1 - axis, 3 - axis)):
            continue
        if all(shell[1 - axis] < p[1 - axis] < shell[3 - axis] for p in pads):
            if (
                max(
                    abs(p[axis] - wall)
                    for group, wall in ((a, shell[axis]), (b, shell[axis + 2]))
                    for p in group
                )
                <= span / 2
            ):
                return fit("switch", "tactile-frame", shell, axis=axis, actuator=round(max(tips), 4))


def buried_grid(box, pads, lands):
    pitch = None
    numbers = set()
    extent = []
    for axis in (0, 1):
        along = 1 - axis
        rows = [[], []]
        for p, d in zip(pads, lands):
            if p[axis + 2] <= p[along + 2]:
                continue
            side = int(p[axis] > (box[axis] + box[axis + 2]) / 2)
            distance = abs(p[axis] - box[axis + 2 * side])
            if d["drill"] or d["number"] in numbers or distance <= p[axis + 2] / 2:
                return None
            numbers.add(d["number"])
            rows[side].append(p)
        if any(len({p[axis] for p in row}) != 1 for row in rows):
            return None
        extent.extend([row[0][axis] for row in rows])
        a, b = [sorted(p[along] for p in row) for row in rows]
        if len(a) < 6 or len(a) != len(b) or any(abs(u - v) > 0.05 for u, v in zip(a, b)):
            return None
        gaps = [v - u for u, v in zip(a, a[1:])]
        pitch = pitch or median(gaps)
        if pitch < 0.4 or any(abs(gap - pitch) > 0.05 for gap in gaps):
            return None
    if not all(abs(extent[i] - box[i * 2]) <= 1.5 * pitch for i in (0, 1)):
        return None
    return pitch, extent[2:]


def module_contacts(box, pads, lands):
    x, y, u, v = box
    sides = [[], []]
    numbers = set()
    selected = []
    for p, d in zip(pads, lands):
        if not x - 0.1 < p[0] < u + 0.1 or not y - 0.1 < p[1] < v + 0.1 or not d["number"]:
            return None
        side = int(p[0] > (x + u) / 2)
        if abs(p[0] - (u if side else x)) <= p[2] / 2 + 0.02:
            if d["drill"] or d["number"] in numbers:
                return None
            sides[side].append(p[1])
            numbers.add(d["number"])
        if not d["drill"]:
            selected.append(d["id"])
    left, right = map(sorted, sides)
    evidence = "module-frame"
    if not left and not right:
        grid = buried_grid(box, pads, lands)
        if not grid:
            return None
        pitch, left = grid
        evidence = "module-grid"
    else:
        if len(left) != len(right) or len(left) < 6 or any(abs(a - b) > 0.05 for a, b in zip(left, right)):
            return None
        gaps = [b - a for a, b in zip(left, left[1:])]
        pitch = median(gaps)
        if pitch < 0.4 or max(gaps) - min(gaps) > 0.05:
            return None
    return evidence, pitch, left, selected


def radio_case(part, pads, fab):
    if not re.search(r"(?:^|[_:-])(?:rf[_-]?)?module(?:$|[_:-])", part["package"], re.I):
        return None
    if not fab or len(pads) < 12:
        return None
    box = bounds([p for line in fab for p in line])
    x, y, u, v = box
    width, height = u - x, v - y
    if not 6 <= min(width, height) <= max(width, height) <= 65:
        return None
    edges = strokes(fab)
    # A module outline can have a break at pin one. Require most of each wall.
    for i, edge in enumerate(box):
        axis = i % 2
        span = width if axis else height
        total = sum(
            abs(a[1 - axis] - b[1 - axis])
            for a, b in edges
            if abs(a[axis] - edge) < 0.02 and abs(b[axis] - edge) < 0.02
        )
        if total < span * 0.8:
            return None
    contacts = module_contacts(box, pads, part["pads"])
    axis = 1
    if not contacts:
        contacts = module_contacts(transpose(box), list(map(transpose, pads)), part["pads"])
        if not contacts:
            return None
        axis = 0
        edges = [(a[::-1], b[::-1]) for a, b in edges]
        width, height, y, v = height, width, x, u
    evidence, pitch, left, selected = contacts
    dividers = sorted(
        {
            a[1]
            for a, b in edges
            if a[1] == b[1]
            and b[0] - a[0] >= width * 0.9
            and y + pitch < a[1] < v - pitch
            and not left[0] <= a[1] <= left[-1]
        }
    )
    if len(dividers) > 1:
        return None
    gap, sign = 0, 1
    if dividers:
        sign = 1 if dividers[0] < left[0] else -1
        gap = dividers[0] - y if sign > 0 else v - dividers[0]
    if min(width, height - gap) <= 2 * pitch:
        return None
    return fit(
        "module",
        evidence,
        box,
        axis=axis,
        opening=sign,
        pitch=round(pitch, 5),
        antenna=round(gap, 5),
        depth=3,
        solderIds=selected,
    )
