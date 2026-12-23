"""Fit a case to a part whose words name its family and whose drawing shows its outline (millimetres, Y down)."""

from math import atan2, hypot, pi, tau
import re

from cases import Overworked, bounds, spend, steps
from housings import agreed, around, beyond, drawn, inside, past, sketch, straight
from land_patterns import fit
from reconstruct import LYING, pad_geometry, pin_strips

# KiCad's 3D models of these families cover the drilled contacts inside their outline. KiCad has no model of a
# round DIN socket or an encoder, so those two follow the other jacks and switches.
_COVERS_HOLES = {
    "terminal", "relay", "jack", "coax", "din", "usb", "hdmi", "potentiometer", "varistor", "buzzer",
    "module", "battery", "encoder", "card", "inductor",
}  # fmt: skip
# These cover them only if they stand upright. A lying D-sub still has its place, but it shows its leads.
_STANDS = {"switch", "box", "crystal", "led", "jst"}
_COVERS_UPRIGHT = _STANDS | {"d-sub"}
# A lying one of these shows its leads, and its name does not always say that it lies. An upright one stands over the
# middle of them. A D-sub in a housing can do so too, so only its name tells.
_CENTRED = {"box", "led"}
# A contact at a wall is covered as well in the models of these, and in those of any part whose name says that it stands
# upright. For other families it often shows.
_COVERS_WALL = {"terminal", "relay", "potentiometer", "battery", "module", "crystal", "led"}
_UPRIGHT = re.compile(r"(?<![a-z])(?:vertical|upright)(?![a-z])")
# The models of these cover a surface contact that reaches in under a wall. Those of a port or a card holder often
# leave it open.
_COVERS_FEET = {"switch", "jst", "crystal"}
# The fabrication layer can show only the front of these.
_FRONTED = {"jack", "coax", "din"}
_FAMILIES = _COVERS_HOLES | _COVERS_UPRIGHT | {"fpc"}
_LYING = re.compile(LYING)
# The leads of these come out past the case. The models cover the rest of each contact.
_BENT = {"diode", "sot", "dpak", "sop", "qfp"}
_SEATED = {"qfn", "bga", "mems", "crystal"}
# The part can sit on either face, so nothing says that this one holds it.
_EITHER_FACE = re.compile(r"(?<![a-z])reversible(?![a-z])")
# A body size in a name, as KiCad and EasyEDA write it.
_STATED = re.compile(r"(?<![a-z\d.])(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)mm|_l(\d{1,2}(?:\.\d+)?)-w(\d{1,2}(?:\.\d+)?)(?![\d.])")
# The middle of the ranges in https://www.vishay.com/docs/95400/sma.pdf, along the leads first.
_SMA = re.compile(r"(?<![a-z])do-?214ac(?![a-z])")
_SMA_BODY = 4.25, 2.67
# IPC-7351 names a QFP by its pitch and lead span. JEDEC MS-026 gives the body of a 0.5 mm pitch LQFP 2 mm less, see
# https://www.renesas.com/en-sg/package-image/pdf/outdrawing/q64.10x10a.pdf
_QFP_SPAN = re.compile(r"(?<![a-z])[lt]?qfp50p(\d{3,4})x(\d{3,4})(?!\d)")
_QFP_LEADS = 2

# Millimetres and shares. Chosen, not measured: how far two outlines may differ over a contact and still agree, how
# far a contact may lie from its case, how far a case may pass the courtyard before the courtyard cuts it off, the
# room around an open contact, and the smallest side of a case and of a converter.
_AGREES = 0.1
_NEAR = 1
_SLACK = 0.3
_ROOM = 0.15
_SMALLEST = 1.5
# The smallest side of a small part.
_THIN = 0.5
# How far a contact may lie from a small case of stated size.
_LEAD = 0.5
_CONVERTER = 6
# How far inside a wall a drilled contact must lie to be covered, and the most of a case that openings may take.
_DEEP = 0.3
# How far the middle of the contacts may lie from that of an upright case, as a share of its side.
_MIDDLE = 0.15
_OPEN = 0.75
# The shortest wall, the share of it that must be drawn at least, the part of it that counts as its end, and the widest
# gap in a drawing as seen from its middle.
_WALL = 0.3
_SIDE = 0.2
_END = 0.15
_GAP = pi / 6
# How much a drawn case must differ from a guessed one to replace it.
_DIFFERS = 0.1
# The most openings, and how much larger than two openings the one that joins them may be.
_WINDOWS = 40
_ROW = 1.15


# How much work the drawings of one board may take here.
allowance = {"left": 1_000_000}


def area(box):
    return (box[2] - box[0]) * (box[3] - box[1])


def within(point, box):
    return all(box[i] < point[i] < box[i + 2] for i in (0, 1))


def touches(pad, box, margin=0.0):
    return all(box[i] - margin <= pad[i] + pad[i + 2] / 2 and pad[i] - pad[i + 2] / 2 <= box[i + 2] + margin for i in (0, 1))


def close(a, b):
    return abs(a - b) <= _AGREES


def surrounded(strokes, box):
    """Tell whether a drawing leaves no wide gap as seen from its middle and has a wall at every side of its box."""
    size = box[2] - box[0], box[3] - box[1]
    x, y, grain = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 0.02 * hypot(*size)
    points = []
    for (a, b), (c, d) in strokes:
        count = max(1, round(hypot(c - a, d - b) / grain))
        spend(count)
        points += [(a + (c - a) * i / count, b + (d - b) * i / count) for i in range(count + 1)]
    turns = sorted(atan2(v - y, u - x) for u, v in points)
    if max(b - a for a, b in zip(turns, [*turns[1:], turns[0] + tau])) > _GAP:
        return False
    # A lead that sticks out of a round part reaches a side of the box, but it is no wall.
    for i in range(4):
        near = [p[1 - i % 2] for p in points if abs(p[i % 2] - box[i]) <= _END * size[i % 2]]
        if max(near) - min(near) < size[1 - i % 2] / 2:
            return False
    return True


def walled(lines):
    """Return the box between the outermost walls if each is drawn along its half or at both of its ends."""
    walls = [[w for w in straight(lines, axis) if sum(b - a for a, b in w[1]) >= _WALL] for axis in (0, 1)]
    if min(map(len, walls)) < 2:
        return None
    box = walls[0][0][0], walls[1][0][0], walls[0][-1][0], walls[1][-1][0]
    for axis in (0, 1):
        low, high = box[1 - axis], box[3 - axis]
        near = _END * (high - low)
        for wall in (walls[axis][0], walls[axis][-1]):
            share = drawn(wall, low, high)
            ends = wall[1][0][0] <= low + near and wall[1][-1][1] >= high - near
            if share < 0.5 and not (ends and share >= _SIDE):
                return None
    return box


def whole(lines):
    """Return the box around a drawing that goes all around it."""
    if box := walled(lines):
        return box
    strokes = [((a["x"], a["y"]), (b["x"], b["y"])) for line in lines for a, b in zip(line, line[1:])]
    if len(strokes) < 4:
        return None
    box = bounds([p for line in lines for p in line])
    return box if min(box[2] - box[0], box[3] - box[1]) >= _SMALLEST and surrounded(strokes, box) else None


class Contacts:
    """The contacts of a part and what a case of its family is known to do with them."""

    def __init__(self, part, families):
        name = part["package"].lower().rpartition(":")[2]
        lying = bool(_LYING.search(name))
        self.pads = pad_geometry(part)
        self.lands = part["pads"]
        self.families = families
        self.holes = all(f in _COVERS_HOLES or f in _COVERS_UPRIGHT and not lying for f in families)
        self.deep = 0 if families <= _COVERS_WALL or _UPRIGHT.search(name) else _DEEP
        self.upright = bool(_UPRIGHT.search(name))
        self.feet = all(f in _COVERS_FEET for f in families)

    def bare(self, recesses):
        """Return which contacts lie in a recess of an outline."""
        spend(sum(len(p["ring"]) for p in recesses) * len(self.pads))
        return [any(within(p, r["box"]) and not inside(p, r["ring"]) for r in recesses) for p in self.pads]

    def hidden(self, box, bare):
        """Return how far each contact runs out past every wall, or None for one that nothing proves covered."""
        result = []
        sure = self.upright or "d-sub" not in self.families and (not self.families & _CENTRED or centred(self.pads, box))
        for pad, land, recessed in zip(self.pads, self.lands, bare):
            out = past(pad, box)
            proven = self.holes and sure if land["drill"] else self.feet and max(out) >= _AGREES
            result.append(out if proven and not recessed else None)
        return result

    def open(self, box, hidden):
        """Return the contacts that a case must leave free."""
        return [
            pad
            for pad, land, out in zip(self.pads, self.lands, hidden)
            if touches(pad, box)
            and (out is None or land["drill"] and self.deep and max(beyond(edges(pad), box)) > -self.deep)
        ]


def centred(pads, box):
    """Tell whether a case stands over the middle of its contacts."""
    reach = around([edges(p) for p in pads])
    return all(abs(reach[i] + reach[i + 2] - box[i] - box[i + 2]) / 2 <= _MIDDLE * (box[i + 2] - box[i]) for i in (0, 1))


def edges(pad):
    return pad[0] - pad[2] / 2, pad[1] - pad[3] / 2, pad[0] + pad[2] / 2, pad[1] + pad[3] / 2


def outline(lines, contacts):
    """Return the drawn outline of a case and its open contacts, or None if two outlines hide other metal."""
    pieces, framed = sketch(lines, contacts.pads)
    closed = [p["box"] for p in pieces if "loop" in p or "disc" in p]
    discs = [p["box"] for p in pieces if "disc" in p]
    spend(sum(map(len, lines)))
    around = whole(lines)
    for found in (closed, framed + [around] * bool(around)):
        # An outline with a contact far away is a detail of the drawing.
        near = [b for b in found if all(touches(p, b, _NEAR) for p in contacts.pads)]
        near = [b for b in near if min(b[2] - b[0], b[3] - b[1]) >= _SMALLEST]
        if not near:
            continue
        case = max(near, key=area)
        bare = contacts.bare([p for p in pieces if "ring" in p and area(p["box"]) >= area(case) / 2])
        hidden = contacts.hidden(case, bare)
        # A smaller outline is a knob or another detail on top of the case.
        for other in near:
            if area(other) >= area(case) / 2:
                for a, b in zip(hidden, contacts.hidden(other, bare)):
                    if (a is None) != (b is None) or a and any(abs(u - v) > _AGREES for u, v in zip(a, b)):
                        return None
        return joined(case, closed, contacts.pads), case in discs, contacts.open(case, hidden)
    return None


def joined(case, closed, pads):
    """Add the shell or flange that is drawn against a wall of the case, if no contact lies there."""
    for piece in closed:
        apart = [max(piece[i], case[i]) - min(piece[i + 2], case[i + 2]) for i in (0, 1)]
        if max(apart) <= _AGREES and min(apart) < 0 and not any(touches(p, piece) for p in pads):
            case = around([case, piece])
    return case


def mated(case, lines, pads):
    """Add the front that one layer draws against the case on another layer, if no contact lies past the case."""
    box = walled(lines)
    if not box or max(beyond(case, box)) > _AGREES:
        return case
    reach = around([case, *(edges(p) for p in pads)])
    # A case grows only in the direction in which none of its contacts leave it.
    sides = [i for i in range(4) if abs(box[i] - case[i]) > _AGREES]
    return box if len(sides) == 1 and close(reach[sides[0]], case[sides[0]]) else case


def openings(shown, case):
    """Return the windows of a case that leave its open contacts free, or None if they would take most of it."""
    windows = []
    for pad in sorted(shown):
        x, y, u, v = edges(pad)
        box = [x - _ROOM, y - _ROOM, u + _ROOM, v + _ROOM]
        # A sliver of case beyond a contact would only hide it from the side.
        for i in (0, 1):
            box[i] = case[i] if box[i] < case[i] + _WALL else box[i]
            box[i + 2] = case[i + 2] if box[i + 2] > case[i + 2] - _WALL else box[i + 2]
        spend(len(windows))
        for other in list(windows):
            both = around([box, other])
            # Contacts of one row share a window. Others would bare the case between them.
            near = all(max(box[i], other[i]) - min(box[i + 2], other[i + 2]) <= _WALL for i in (0, 1))
            if near and area(both) <= (area(box) + area(other)) * _ROW:
                windows.remove(other)
                box = list(both)
        windows.append(box)
    if len(windows) > _WINDOWS or sum(map(area, windows)) > area(case) * _OPEN:
        return None
    return windows


def box_of(case):
    x, y, w, h = case["offsetX"], case["offset"], case["width"] / 2, case["height"] / 2
    return x - w, y - h, x + w, y + h


def stated_size(name, families):
    """Return a body size and what states it: the name itself or the standard that the name cites."""
    if match := _STATED.search(name):
        return "stated-size", tuple(float(v) for v in match.groups() if v)
    if families == {"diode"} and _SMA.search(name):
        return "standard-size", _SMA_BODY
    if families == {"qfp"} and (match := _QFP_SPAN.search(name)):
        return "standard-size", tuple(int(v) / 100 - _QFP_LEADS for v in match.groups())
    return None


def small_case(part, families, fab, silk):
    """Fit a chip or a crystal to an outline that its surface contacts reach under, or to the size in its name."""
    pads = pad_geometry(part)
    lands = part["pads"]
    surface = {d["number"] for d in lands if not d["drill"]}
    # A drilled contact can only be a via in a thermal land.
    if any(d["drill"] and d["number"] not in surface for d in lands):
        return None
    feet = [p for p, d in zip(pads, lands) if d["number"] and not d["drill"]]
    if len(feet) < 2:
        return None
    largest = max(feet, key=lambda p: p[2] * p[3])

    def fits(box, gap=0):
        outs = [(p, past(p, box)) for p in feet]
        if min(box[2] - box[0], box[3] - box[1]) < _THIN or not all(touches(p, box, gap) for p in feet):
            return False
        # Only a thermal land lies wholly under a case with bent leads, and each lead leaves over one wall.
        toes = all(max(out) >= _AGREES or p is largest and len(feet) > 3 for p, out in outs)
        across = all(min(max(out[0], out[2]) / p[2], max(out[1], out[3]) / p[3]) < 0.5 for p, out in outs)
        return families <= _SEATED or toes and across

    def drawn_case(name, lines):
        pieces, framed = sketch(lines, pads) if lines else ((), ())
        # Lines beside each other can join into a frame that nobody drew, so a closed outline goes first.
        for found in ([p["box"] for p in pieces if "loop" in p], framed):
            if fitting := [box for box in found if fits(box)]:
                box = agreed(fitting, feet)
                # A larger outline can frame the part together with its leads.
                wider = [other for other in found if box and area(other) > area(box)]
                return box and agreed([box, *wider], feet) and fit("neutral", f"case-{name}", box)
        return None

    def sized_case():
        found = stated_size(part["package"].lower().rpartition(":")[2], families)
        if not found:
            return None
        evidence, (long, short) = found
        x, y, u, v = around([edges(p) for p in feet])
        sizes = {(long, short), (short, long)}
        if len(feet) == 2:
            # Two contacts lie at the ends of the longer side.
            sizes = {(max(sizes) if u - x > v - y else min(sizes))}
        boxes = [((x + u - w) / 2, (y + v - h) / 2, (x + u + w) / 2, (y + v + h) / 2) for w, h in sizes]
        # A bent lead can span a short way to its contact.
        boxes = [box for box in boxes if fits(box, 0 if families <= _SEATED else _LEAD)]
        return fit("neutral", evidence, boxes[0]) if len(boxes) == 1 else None

    # A drawing can show the leads as well, and silkscreen runs around a small body. A stated size is that of the body.
    return sized_case() or drawn_case("fab", fab) or drawn_case("silk", silk)


def named_case(part, said, fab, silk, court, blocked):
    """Return the drawn case of a part that has none, if its words name a family that rests on the board."""
    if not said or not part["mounted"] or part["layout"]["role"] != "unknown" or len(part["pads"]) < 2:
        return None
    families = set(said.families)
    if not families or not families <= _FAMILIES | _BENT | _SEATED or not pad_geometry(part):
        return None
    numbers = {d["number"] for d in part["pads"]}
    # A single metal clip has one number, and a full row of pins can carry another board.
    if len(numbers) < 2 or families == {"module"} and pin_strips(pad_geometry(part)):
        return None
    name = part["package"].lower().rpartition(":")[2]
    if families & _STANDS and _LYING.search(name) or _EITHER_FACE.search(name):
        return None
    corners = [p for line in court for p in line]
    limits = bounds(corners) if len(corners) >= 4 else None
    # The other rules share one count, and this one must not use it up for the parts that follow.
    shared, steps["left"] = steps["left"], allowance["left"]
    try:
        case = families <= _BENT | _SEATED and small_case(part, families, fab, silk)
        case = case or families <= _FAMILIES and large_case(part, families, fab, silk, limits)
    except Overworked:
        return None
    finally:
        allowance["left"], steps["left"] = steps["left"], shared
    if not case or limits and max(beyond(box_of(case), limits)) > 0.01 or blocked(case):
        return None
    return case


def large_case(part, families, fab, silk, limits):
    """Fit a case to the outline that explains the contacts, with an opening over each that may show."""
    contacts = Contacts(part, families)
    for name, lines in (("fab", fab), ("silk", silk)):
        if found := lines and outline(lines, contacts):
            break
    else:
        return None
    box, disc, shown = found
    if name == "silk" and families <= _FRONTED:
        box = mated(box, [*fab, *silk], contacts.pads)
    if limits:
        if max(beyond(box, limits)) > _SLACK:
            return None
        box = tuple(max(a, b) if i < 2 else min(a, b) for i, (a, b) in enumerate(zip(box, limits)))
    if "module" in families and min(box[2] - box[0], box[3] - box[1]) < _CONVERTER:
        return None
    windows = openings(shown, box)
    if windows is None:
        return None
    drilled = all(d["drill"] for d in part["pads"])
    case = fit("through" if drilled else "neutral", f"{'drilled' if drilled else 'case'}-{name}" + "-round" * disc, box)
    if windows:
        case["openings"] = [dict(x=round(a, 5), y=round(b, 5), width=round(c - a, 5), height=round(d - b, 5)) for a, b, c, d in windows]
    return case


def redrawn(part, estimate, said, fab, court, blocked):
    """Return the drawn case of a part whose fitted size is only a guess from its row of contacts, if they differ."""
    if estimate["evidence"] != "anchored-row":
        return estimate
    case = named_case(part, said, fab, [], court, blocked)
    if case and any(abs(case[side] / estimate[side] - 1) > _DIFFERS for side in ("width", "height")):
        return case
    return estimate
