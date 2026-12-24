"""Fit a case to a part whose words name its family and whose drawing shows its outline (millimetres, Y down)."""

from contextlib import contextmanager
from itertools import product
from math import atan2, hypot, pi, tau
import re

from cases import Overworked, bounds, drawing_pieces, spend, steps
from housings import agreed, around, beyond, drawn, inside, past, sketch, straight
from land_patterns import fit
from leadless import corner_frame
from modules import SOCKET_WORDS
from reconstruct import LYING, copper_boxes, pad_geometry, pin_strips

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
_PORTS = _FRONTED | {"usb", "hdmi"}
_KNOBBED = {"switch", "encoder"}
_FAMILIES = _COVERS_HOLES | _COVERS_UPRIGHT | {"fpc"}
_LYING = re.compile(LYING)
# The leads of these come out past the case. The models cover the rest of each contact.
_BENT = {"diode", "sot", "dpak", "sop", "qfp"}
_SEATED = {"qfn", "bga", "mems", "crystal"}
# The part can sit on either face, so nothing says that this one holds it.
_EITHER_FACE = re.compile(r"(?<![a-z])reversible(?![a-z])")
# A body size in a name, as KiCad and EasyEDA write it.
_STATED = re.compile(r"(?<![a-z\d.])(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)mm|_l(\d{1,2}(?:\.\d+)?)-w(\d{1,2}(?:\.\d+)?)(?![\d.])")
# The case of each standard package: along its leads, across them and its top above the board, then its count of lands
# if a name alone leaves two sizes open. These are the middles of the ranges in
# https://www.vishay.com/docs/95400/sma.pdf, 95401/smb.pdf and 95402/smc.pdf, and for the others in files such as
# https://www.diodes.com/assets/Package-Files/SOT23.pdf. Makers draw a SOD-123F from 2.6 x 1.6 to 2.7 x 1.8 mm, and
# the smallest one, as in KiCad's 3D model, hides the least.
_STANDARD = [
    ({family}, re.compile(rf"(?<![a-z])(?:{words})(?![a-z\d])"), size, count)
    for family, words, size, count in (
        ("diode", r"sma|do-?214ac", (4.25, 2.67, 2.14), None),
        ("diode", r"smb|do-?214aa", (4.32, 3.62, 2.29), None),
        ("diode", r"smc|do-?214ab", (6.86, 5.91, 2.34), None),
        ("diode", r"sod-?123fl?", (2.6, 1.6, 0.98), None),
        ("diode", r"sod-?523f?", (1.2, 0.8, 0.6), None),
        ("sot", r"sot-?23(?:[-_]?3)?(?![-_]?\d)", (1.3, 2.9, 1.02), 3),
        ("sot", r"sot-?23[-_]?[56]", (1.6, 2.9, 1.15), None),
        ("sot", r"tsot-?23(?:[-_]?[3568])?", (1.6, 2.9, 0.92), None),
        ("sot", r"sc-?70(?:-?[3-6])?|sot-?3[256]3", (1.25, 2.0, 1.0), None),
        ("sot", r"sot-?89(?:-?3)?", (2.5, 4.5, 1.5), None),
    )
]
# IPC-7351 names a QFP by its pitch and lead span. JEDEC MS-026 gives the body of a 0.5 mm pitch LQFP 2 mm less, see
# https://www.renesas.com/en-sg/package-image/pdf/outdrawing/q64.10x10a.pdf
_QFP_SPAN = re.compile(r"(?<![a-z])[lt]?qfp50p(\d{3,4})x(\d{3,4})(?!\d)")
_QFP_LEADS = 2

# Contacts that are open by design, and marks that are no part.
_OPEN_PARTS = re.compile(r"(?:JP|SJ|SB|TP|FID|FD|H|HOLE|MH|NT|LOGO|G)[-_]?\d", re.I)
_BARE = re.compile(
    r"(?<![a-z])(?:pin[-_ ]?(?:header|strip|array)s?|headers?|jumpers?|solder\w*|bridge|test[-_ ]?(?:point|pad)s?|pads?|probe|pogo"
    r"|tag[-_ ]?connect|tc20\d\d|net[-_ ]?tie|fiducial|mounting|hole|stand-?off|spacer|logo|antenna|castellat\w*|edge|adapt[eo]r|wires?)(?![a-z])"
)
# How far a case must pass rows of pins to show more than a pin header.
_HEADER = 1.5
# The widest pitch of a pin header, with room for a rounded one, and the most pins of one with uneven rows.
_PITCH = 2.65
_PINS = 80
# The fewest rows and columns of a grid whose inner lands no probe reaches.
_DEEP_GRID = 4
# The share of its places that hold a land, and how much wider than the smallest step between its rows another may be.
_GRID_FILLED = 0.6
_GRID_STEP = 2.5
# How many times their pitch two rows of pins lie apart, if they are sockets of their own.
_ROWS_APART = 1.5
# How far a part that stands over others may pass its own contacts, unless it holds a battery.
_SPANS = 4
_HOLDER = re.compile(r"(?<![a-z])battery[-_ ]?holder")
# The most lands of a small part.
_FEW = 8
# Millimetres and shares. Chosen, not measured: how far two outlines may differ over a contact and still agree, how
# far a contact may lie from its case, how far a case may pass the courtyard before the courtyard cuts it off, the
# room around an open contact, and the smallest side of a case and of a converter.
_AGREES = 0.1
_NEAR = 1
_SLACK = 0.3
# How far the front of a port may hang over the edge of the board, where many courtyards end.
_OVERHANG = 1
# The most corners of a courtyard line that can show the part.
_CORNERS = 40
# KiCad's clearance between a part and its courtyard, which is wider for connectors and crystals.
_CLEARANCE = 0.25
_WIDE_CLEARANCE = 0.5
_WIDE = _PORTS | {"terminal", "card", "fpc", "jst", "battery", "box", "d-sub", "crystal"}
# How far a courtyard line must pass every land to show the part.
_CLEAR = 1
# How far such a line may reach past the lands, as a share of their longer span.
_REACH = 2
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


# How much work the drawings of one board may take here, and how many shapes on user layers it may read.
allowance = {"left": 1_000_000, "shapes": 5_000}
# The most shapes on the user layers of one part. The outline of a part takes few.
_SHAPES = 200


def readable(count):
    """Tell whether the user layers of a part may be read, and count their shapes."""
    if count > min(_SHAPES, allowance["shapes"]):
        return False
    allowance["shapes"] -= count
    return True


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


def printed(lines, pads):
    """Add to each drawn outer wall the stretches where silkscreen has to stop, because a land crosses the wall."""
    box = bounds([p for line in lines for p in line])
    extra = []
    for axis, (u, v) in enumerate(("xy", "yx")):
        walls = straight(lines, axis)
        spend(2 * (len(walls) + len(pads)))
        for end in (box[axis], box[axis + 2]):
            if not any(abs(w[0] - end) <= _AGREES and sum(b - a for a, b in w[1]) >= _WALL for w in walls):
                continue
            for pad in pads:
                if abs(pad[axis] - end) < pad[axis + 2] / 2:
                    reach = pad[3 - axis] / 2
                    low, high = max(box[1 - axis], pad[1 - axis] - reach), min(box[3 - axis], pad[1 - axis] + reach)
                    extra.append([{u: end, v: low}, {u: end, v: high}])
    return [*lines, *extra]


def whole(lines):
    """Return the box around a drawing that goes all around it."""
    if box := walled(lines):
        return box
    strokes = [((a["x"], a["y"]), (b["x"], b["y"])) for line in lines for a, b in zip(line, line[1:])]
    if len(strokes) < 4:
        return None
    box = bounds([p for line in lines for p in line])
    return box if min(box[2] - box[0], box[3] - box[1]) >= _SMALLEST and surrounded(strokes, box) else None


def land_boxes(part):
    """Return the middle and size of the copper of each land. An offset hole or a custom shape moves it off its pad."""
    boxes = copper_boxes(part) or ()
    return [tuple(round(n, 5) for n in ((x + u) / 2, (y + v) / 2, u - x, v - y)) for x, y, u, v in boxes]


def all_lands(part):
    """Add the lands whose mask openings the footprint draws instead of setting them on the pads."""
    return dict(part, pads=[*part["pads"], *(land for land in part.get("copperOnly", ()) if land.get("exposed"))])


class Contacts:
    """The contacts of a part and what a case of its family is known to do with them."""

    def __init__(self, part, families):
        name = part["package"].lower().rpartition(":")[2]
        lying = bool(_LYING.search(name))
        # KiCad's models support hiding by position. Whatever only bounds the part leaves the copper itself open.
        self.pads = pad_geometry(part)
        self.copper = land_boxes(part)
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

    def reached(self, box):
        """Count the lands whose copper a box touches."""
        spend(len(self.copper))
        return sum(touches(p, box) for p in self.copper)

    def beside(self, box, shown):
        """Return the copper under a case of each open contact, and of each one whose position lies past the case."""
        return [c for p, c in zip(self.pads, self.copper) if touches(c, box) and (p in shown or not touches(p, box))]


def centred(pads, box):
    """Tell whether a case stands over the middle of its contacts."""
    reach = around([edges(p) for p in pads])
    return all(abs(reach[i] + reach[i + 2] - box[i] - box[i + 2]) / 2 <= _MIDDLE * (box[i + 2] - box[i]) for i in (0, 1))


def edges(pad):
    return pad[0] - pad[2] / 2, pad[1] - pad[3] / 2, pad[0] + pad[2] / 2, pad[1] + pad[3] / 2


def near_contacts(boxes, contacts):
    """Return the outlines that can be a case. One with a contact far away is a detail of the drawing."""
    spend(len(boxes) * len(contacts.pads))
    near = [b for b in boxes if all(touches(p, b, _NEAR) for p in contacts.pads)]
    return [b for b in near if min(b[2] - b[0], b[3] - b[1]) >= _SMALLEST]


def crossed(box, pads):
    """Tell whether most lands run out past the walls of an outline, as they do only where leads leave a part.

    The room for a plug, a tool or a cable, a keep-out, the spacing of keys and the head of a screw hold all lands
    or none.
    """
    return 2 * sum(max(past(p, box)) >= _AGREES for p in pads) > len(pads)


def outline(lines, contacts, layer):
    """Return the drawn outline of a case and its open contacts, or None if two outlines hide other metal."""
    if layer != "user" and (box := holder(lines, contacts)):
        return box, False, contacts.open(box, contacts.hidden(box, contacts.bare([])))
    pieces, framed = sketch(lines, contacts.pads)
    closed = [p["box"] for p in pieces if "loop" in p or "disc" in p]
    discs = [p["box"] for p in pieces if "disc" in p]
    spend(sum(map(len, lines)))
    if layer == "user":
        around = bounds([p for line in lines for p in line])
        # A lone circle can be the coin in a holder or the mark of a hole.
        drawings = ([p["box"] for p in pieces if "loop" in p and crossed(p["box"], contacts.copper)],)
    else:
        around = whole(lines)
        drawings = closed, framed + [around] * bool(around)
    for found in drawings:
        near = near_contacts(found, contacts)
        if not near:
            continue
        case = max(near, key=area)
        # An outline that reaches more lands shows a larger part, so this is a shaft, a cell or another detail of it.
        if layer == "user" and max(map(contacts.reached, closed)) > contacts.reached(case):
            return None
        knob = contacts.families <= _KNOBBED and not any(touches(p, case) for p in contacts.copper)
        if knob and around and area(case) < area(around) / 2:
            # Only the knob is closed, and the case around it is not. The user layers can show much more than the part.
            return None if layer == "user" else bounding(around, contacts)
        bare = contacts.bare([p for p in pieces if "ring" in p and area(p["box"]) >= area(case) / 2])
        hidden = contacts.hidden(case, bare)
        # A smaller outline is a knob or another detail on top of the case.
        for other in near:
            if area(other) >= area(case) / 2:
                for a, b in zip(hidden, contacts.hidden(other, bare)):
                    if (a is None) != (b is None) or a and any(abs(u - v) > _AGREES for u, v in zip(a, b)):
                        return None
        # A shell beside a disc would make a box of it, whose corners hide more than either.
        box = case if case in discs else joined(case, closed, contacts.pads)
        if layer == "user":
            # The outline can go around the tips of the leads, so it does not show which contacts lie under the case.
            return bounding(box, contacts)
        return box, case in discs, contacts.open(case, hidden)
    if layer == "silk":
        # The lands that break such an outline show beside the part, so none of them counts as covered.
        return bounding(whole(printed(lines, contacts.copper)), contacts)
    return None


def holder(lines, contacts):
    """Return the walls of a card holder without the card drawn in its slot."""
    box = corner_frame(lines) if contacts.families == {"card"} else None
    # Without a card past one of its walls, the other rules know which contacts the holder covers.
    if not box or sum(reach > _AGREES for reach in beyond(bounds([p for line in lines for p in line]), box)) != 1:
        return None
    return box if near_contacts([box], contacts) else None


def bounding(box, contacts):
    """Return an outline that only bounds the part, so that each of its contacts stays open."""
    if not box or not near_contacts([box], contacts):
        return None
    return box, False, [p for p in contacts.copper if touches(p, box)]


def notches(ring, box, inset):
    """Return the largest free rectangle at each corner of the box around a line, up to a wall inside that line."""
    if len(ring) > _CORNERS:
        return None
    xs, ys = (sorted({p[i] for p in ring}) for i in (0, 1))
    spend(4 * len(xs) * len(ys) * len(ring))
    sides = list(zip(ring, ring[1:] + ring[:1]))
    found = []
    for cx, cy in product((box[0], box[2]), (box[1], box[3])):
        free = []
        for x, y in product(xs, ys):
            a, b, c, d = min(x, cx), min(y, cy), max(x, cx), max(y, cy)
            if min(c - a, d - b) < _WALL or inside(((a + c) / 2, (b + d) / 2), ring):
                continue
            # A side of the ring whose own box reaches into the rectangle can cross it.
            if all(max(p[0], q[0]) <= a or min(p[0], q[0]) >= c or max(p[1], q[1]) <= b or min(p[1], q[1]) >= d for p, q in sides):
                free.append((a, b, c, d))
        if free:
            a, b, c, d = max(free, key=area)
            found.append([a - inset * (cx > a), b - inset * (cy > b), c + inset * (cx < c), d + inset * (cy < d)])
    return found


def courtyard_case(court, drawn, contacts):
    """Return the case that a courtyard line shows, or None if it can be just the room around the lands.

    A line that most lands cross was drawn around the part alone. One with steps follows the part if it also passes
    every land clearly on three sides. A line that reaches far past the lands also holds the room for a cable.
    """
    spend(sum(map(len, court)))
    pieces = list(drawing_pieces(court))
    if len(pieces) != 1 or "ring" not in pieces[0]:
        return None
    box, ring, inset = pieces[0]["box"], pieces[0]["ring"], 0
    # A line that the other drawings of the part pass is not around the whole part.
    if any(drawn) and max(beyond(bounds([p for line in drawn for p in line]), box)) > _SLACK:
        return None
    lands = around([edges(p) for p in contacts.copper])
    if max(beyond(box, lands)) > _REACH * max(lands[2] - lands[0], lands[3] - lands[1]):
        return None
    if not crossed(box, contacts.copper):
        if len(ring) <= 4 or sum(reach >= _CLEAR for reach in beyond(box, lands)) < 3:
            return None
        inset = _WIDE_CLEARANCE if contacts.families <= _WIDE else _CLEARANCE
    cut = notches(ring, box, inset)
    found = cut is not None and bounding(tuple(v + inset * (1 if i < 2 else -1) for i, v in enumerate(box)), contacts)
    return (*found, cut) if found else None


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


def opened(case, windows):
    """Add the openings to a case, or return None if they would take most of it."""
    if windows is None:
        return None
    if windows:
        case["openings"] = [
            *case.get("openings", []),
            *(dict(x=round(a, 5), y=round(b, 5), width=round(c - a, 5), height=round(d - b, 5)) for a, b, c, d in windows),
        ]
    return case


def boxes_of(lines):
    return [p["box"] for p in sketch(lines, ())[0] if "loop" in p or "disc" in p]


def box_of(case):
    x, y, w, h = case["offsetX"], case["offset"], case["width"] / 2, case["height"] / 2
    return x - w, y - h, x + w, y + h


def touched(part, box, targets):
    """Return the copper of the bare targets that the case of a part reaches."""
    lands = [land for land in targets if any(land["outline"])]
    return [m for m in land_boxes(dict(part, pads=lands)) if touches(m, box)]


def stated_size(name):
    """Return the body size that a name states."""
    match = _STATED.search(name)
    return match and tuple(float(v) for v in match.groups() if v)


def standard_size(name, families, contacts):
    """Return the body size of the standard package that a name cites, unless it cites several."""
    cited = [(size, count) for family, words, size, count in _STANDARD if families == family and words.search(name)]
    sizes = [size for size, count in cited if count in (None, contacts)]
    if sizes:
        return sizes[0] if len(sizes) == 1 else None
    if families == {"qfp"} and (match := _QFP_SPAN.search(name)):
        return tuple(int(v) / 100 - _QFP_LEADS for v in match.groups())
    return None


def lead_axis(feet, thermal):
    """Return the direction in which the leads of a chip run out, which is across its rows, or None if both can be."""
    leads = [p for p, number in feet if len(feet) <= 3 or number != thermal]
    places = [len({round(p[i], 1) for p in leads}) for i in (0, 1)]
    return None if places[0] == places[1] else places.index(min(places))


def small_case(part, families, fab, silk, user):
    """Fit a chip or a crystal to an outline that its surface contacts reach under, or to the size in its name."""
    # The pads lie evenly around such a part, even if the copper of one does not.
    pads = pad_geometry(part)
    lands = part["pads"]
    surface = {d["number"] for d in lands if not d["drill"]}
    # A drilled contact can only be a via in a thermal land.
    if any(d["drill"] and d["number"] not in surface for d in lands):
        return None
    numbered = [(p, d["number"]) for p, d in zip(pads, lands) if d["number"] and not d["drill"]]
    if len(numbered) < 2:
        return None
    feet = [p for p, _ in numbered]
    # Several shapes with one number can form a thermal land.
    _, thermal = max(numbered, key=lambda foot: foot[0][2] * foot[0][3])

    def fits(box, gap=0):
        if min(box[2] - box[0], box[3] - box[1]) < _THIN or not all(touches(p, box, gap) for p in feet):
            return False
        outs = [(p, past(p, box)) for p in feet]
        # Only a thermal land lies wholly under a case with bent leads, and each lead leaves over one wall.
        toes = all(max(out) >= _AGREES or number == thermal and len(feet) > 3 for (_, out), (_, number) in zip(outs, numbered))
        across = all(min(max(out[0], out[2]) / p[2], max(out[1], out[3]) / p[3]) < 0.5 for p, out in outs)
        return families <= _SEATED or toes and across

    seen = []

    def drawn_case(name, lines):
        pieces, framed = sketch(lines, pads) if lines else ((), ())
        # Lines beside each other can join into a frame that nobody drew, so a closed outline goes first.
        closed = [p["box"] for p in pieces if "loop" in p]
        seen.extend(p["box"] for p in pieces if "loop" in p or "disc" in p)
        for found in ([b for b in closed if crossed(b, feet)],) if name == "user" else (closed, framed):
            if fitting := [box for box in found if fits(box)]:
                box = agreed(fitting, feet)
                # A larger outline can frame the part together with its leads.
                wider = [other for other in found if box and area(other) > area(box)]
                if not box or not agreed([box, *wider], feet):
                    return None
                case = fit("neutral", f"case-{name}", box)
                # As for a large part, a user layer does not show which contacts lie under the case.
                return case if name != "user" else opened(case, openings([p for p in land_boxes(part) if touches(p, box)], box))
        return None

    def sized_case(evidence, size):
        if not size:
            return None
        long, short, *top = size
        x, y, u, v = around([edges(p) for p in feet])
        sizes = {(long, short), (short, long)}
        if len(feet) == 2:
            # Two contacts lie at the ends of the longer side.
            sizes = {(max(sizes) if u - x > v - y else min(sizes))}
        elif families == {"sot"} and evidence == "standard-size" and (axis := lead_axis(numbered, thermal)) is not None:
            sizes = {(short, long) if axis else (long, short)}
        boxes = [((x + u - w) / 2, (y + v - h) / 2, (x + u + w) / 2, (y + v + h) / 2) for w, h in sizes]
        # A bent lead can span a short way to its contact.
        boxes = [box for box in boxes if fits(box, 0 if families <= _SEATED else _LEAD)]
        return fit("neutral", evidence, boxes[0], **{"depth": v for v in top}) if len(boxes) == 1 else None

    name = part["package"].lower().rpartition(":")[2]
    # A drawing can show the leads as well, and silkscreen runs around a small body. A stated size is that of the body.
    case = sized_case("stated-size", stated_size(name)) or drawn_case("fab", fab)
    if case := case or sized_case("standard-size", standard_size(name, families, len(feet))) or drawn_case("silk", silk):
        return case
    # The large rules read the silkscreen of a crystal once more, and that goes before its user layers.
    # As for a large part, another layer does not settle a doubt in a drawing of the case itself.
    if families <= _FAMILIES or near_contacts(seen, Contacts(part, families)):
        return None
    return drawn_case("user", user())


def named_case(part, said, fab, silk, court, blocked, user=lambda: (), targets=lambda: ()):
    """Return the drawn case of a part that has none, if its words name a family that rests on the board.

    Its outline can also lie on the user layers. Targets are bare lands that belong to no part.
    """
    if not said or not part["mounted"] or part["layout"]["role"] != "unknown" or len(part["pads"]) < 2:
        return None
    families = set(said.families)
    if not families or not families <= _FAMILIES | _BENT | _SEATED or not land_boxes(part):
        return None
    numbers = {d["number"] for d in part["pads"]}
    # A single metal clip has one number, and a full row of pins can carry another board.
    if len(numbers) < 2 or families == {"module"} and pin_strips(pad_geometry(part)):
        return None
    name = part["package"].lower().rpartition(":")[2]
    if families & _STANDS and _LYING.search(name) or _EITHER_FACE.search(name):
        return None
    corners = [p for line in court for p in line]
    room = bounds(corners) if len(corners) >= 4 else None
    # The other rules share one count, and this one must not use it up for the parts that follow.
    shared, steps["left"] = steps["left"], allowance["left"]
    try:
        case = families <= _BENT | _SEATED and small_case(part, families, fab, silk, user)
        if case and touched(part, box_of(case), targets()):
            return None
        case = case or families <= _FAMILIES and large_case(part, families, fab, silk, court, room, user, targets)
    except Overworked:
        return None
    finally:
        allowance["left"], steps["left"] = steps["left"], shared
    if not case or room and max(beyond(box_of(case), room)) > 0.01 or blocked(case):
        return None
    return case


def unnamed_case(part, texts, fab, silk, court, neighbours, user=lambda: (), targets=lambda: (), files=()):
    """Return the drawn case of a part whose words name no known family.

    Nothing proves which contacts such a case covers, so each of them stays free through an opening. The same goes for
    the lands of other parts beneath it. The function that finds those gives them for each part.
    """
    if not part["mounted"] or part["layout"]["role"] != "unknown" or not land_boxes(part):
        return None
    if len({d["number"] for d in part["pads"] if d["number"]}) < 2 or left_open(texts) or awaits_board(part, texts, files):
        return None
    corners = [p for line in court for p in line]
    room = bounds(corners) if len(corners) >= 4 else None
    with own_work():
        case = large_case(part, {"unknown"}, fab, silk, [], room, user, targets)
        if not case or room and max(beyond(box_of(case), room)) > 0.01 or not shows_walls(part, case):
            return None
        under, held = beneath(part, case, neighbours(case))
        return None if held and not spans(part, texts, case) else over_others(case, under)
    return None


@contextmanager
def own_work():
    """Count the work of a rule on its own, so that it takes nothing from the others, and end it if it is too much."""
    shared, steps["left"] = steps["left"], allowance["left"]
    try:
        yield
    except Overworked:
        pass
    finally:
        allowance["left"], steps["left"] = steps["left"], shared


def beneath(part, case, neighbours):
    """Return the copper of other parts that a case reaches, and the parts with a land whose middle it holds."""
    box, under, held = box_of(case), [], []
    for owner, lands in neighbours.items():
        spend(sum(len(ring) for land in lands for ring in land["outline"]) + len(lands))
        found = touched(part, box, lands)
        under += found
        if any(within(p, box) for p in found):
            held.append(owner)
    return under, held


def shows_walls(part, case):
    """Tell whether an outline shows the walls of a part and not just the place of its lands or pins."""
    pads, box = pad_geometry(part), box_of(case)
    # Silkscreen that goes around the few lands of a small part, or runs between them, does not show its walls. Nor does
    # that of a diode with the bar at one end of it.
    lands = land_boxes(part)
    if case["evidence"] == "case-silk" and len(lands) <= _FEW:
        middle = around([edges(p) for p in lands])
        off = max(abs(middle[i] + middle[i + 2] - box[i] - box[i + 2]) / 2 for i in (0, 1))
        paired = len({d["number"] for d in part["pads"]}) == 2
        inside_all = max(max(past(p, box)) for p in lands) < _AGREES
        if inside_all or paired and off > _AGREES or not any(touches(p, box) for p in lands):
            return False
    if pin_strips(pads) or all(d["drill"] for d in part["pads"]) and pitched(pads):
        # A line close around rows of pins shows a pin header, which can be left open or carry another part. That of a
        # lying one goes around its pins too.
        name = part["package"].lower().rpartition(":")[2]
        return not _LYING.search(name) and max(beyond(box, around([edges(p) for p in pads]))) >= _HEADER
    return True


def spans(part, texts, case):
    """Tell whether a part can stand over others, as a display or a plug-in board does on its own contacts.

    An outline that reaches far past them can show a cartridge or another thing beside the part.
    """
    reach = around([edges(p) for p in pad_geometry(part)])
    return max(beyond(box_of(case), reach)) <= _SPANS or bool(_HOLDER.search(" | ".join(texts.names)))


def over_others(case, under):
    """Return a case that stands over the lands of other parts with an opening for each, or None for too many."""
    if not under:
        return case
    box = box_of(case)
    windows = [(w["x"], w["y"], w["x"] + w["width"], w["y"] + w["height"]) for w in case.get("openings", ())]
    more = openings(under, box)
    if more is None or len(windows + more) > _WINDOWS or sum(map(area, windows + more)) > area(box) * _OPEN:
        return None
    return opened(case, more)


def key_over_others(part, case, neighbours, is_key):
    """Return the housing of a key switch over a lamp or another small part, but not over a second place for a key."""
    with own_work():
        under, held = beneath(part, case, neighbours())
        return None if any(map(is_key, held)) else over_others(case, under)
    return None


def gridded(part):
    """Tell whether most places of a grid that is several rows deep both ways hold a surface land, inside it as well."""
    lands = zip(pad_geometry(part), part["pads"])
    held = {(round(p[0], 1), round(p[1], 1)) for p, land in lands if land["number"] and not land["drill"]}
    places = [sorted({p[i] for p in held}) for i in (0, 1)]
    columns, rows = map(len, places)
    if min(columns, rows) < _DEEP_GRID:
        return False
    gaps = [b - a for side in places for a, b in zip(side, side[1:])]
    inner = sum(all(side[0] < p[i] < side[-1] for i, side in enumerate(places)) for p in held)
    filled = len(held) >= _GRID_FILLED * columns * rows and inner >= _GRID_FILLED * (columns - 2) * (rows - 2)
    return filled and max(gaps) <= _GRID_STEP * min(gaps)


def awaits_board(part, texts, files):
    """Tell whether a part is a pair of sockets for another board, whose outline would show the absent board."""
    pads = pad_geometry(part)
    if not pin_strips(pads):
        return False
    gaps = [b - a for i in (0, 1) for side in [sorted({round(p[i], 1) for p in pads})] for a, b in zip(side, side[1:])]
    if not gaps or max(gaps) <= _ROWS_APART * min(gaps):
        return False
    names = [re.split(r"[\\/]", file)[-1].lower() for file in files]
    return any(SOCKET_WORDS.search(text) for text in (*texts.names, *texts.words, *names))


def pitched(pads):
    """Tell whether every contact has a neighbour at one short pitch, as the pins of a header do."""
    if not 3 <= len(pads) <= _PINS:
        return False
    near = [min(hypot(p[0] - q[0], p[1] - q[1]) for q in pads if q is not p) for p in pads]
    return max(near) <= _PITCH and max(near) - min(near) <= _AGREES


def left_open(texts):
    """Tell whether the words of a part name bare contacts or something that is no part on the board."""
    names = " | ".join(texts.names)
    return bool(_OPEN_PARTS.match(texts.reference) or _BARE.search(names) or _EITHER_FACE.search(names))


def fitted(box, disc, room, fronted, pads):
    """Return a case cut to its courtyard, or None if it passes the courtyard too far."""
    if not room:
        return box
    reach = beyond(box, room)
    cut = tuple(max(a, b) if i < 2 else min(a, b) for i, (a, b) in enumerate(zip(box, room)))
    if disc:
        # A disc shrinks on its centre, because the viewer draws it whole.
        inset = max(0, *reach)
        return tuple(v + inset * (1 if i < 2 else -1) for i, v in enumerate(box)) if inset <= _SLACK else None
    if max(reach) <= _SLACK:
        return cut
    front = [i for i in range(4) if reach[i] > _SLACK]
    # Only the front of a port hangs over the edge of the board, and its contacts end before it.
    held = max(beyond(around([edges(p) for p in pads]), room)) <= 0
    return cut if fronted and len(front) == 1 and reach[front[0]] <= _OVERHANG and held else None


def large_case(part, families, fab, silk, court, room, user, targets):
    """Fit a case to the outline that explains the contacts, with an opening over each that may show."""
    contacts = Contacts(part, families)
    for name, lines in (("fab", fab), ("silk", silk)):
        if found := lines and outline(lines, contacts, name):
            break
    else:
        # A drawing of the case itself that explains nothing is in doubt, and no other layer settles that.
        if any(near_contacts(boxes_of(lines), contacts) for lines in (fab, silk)):
            return None
        name, lines = "user", user()
        found = lines and outline(lines, contacts, name)
        if not found:
            name, found = "court", courtyard_case(court, [*fab, *silk], contacts)
    if not found:
        return None
    box, disc, shown, *cut = found
    if name == "silk" and not disc and families <= _FRONTED:
        box = mated(box, [*fab, *silk], contacts.pads)
    hangs = room and max(beyond(box, room)) > _SLACK
    # A frame on the silkscreen can go around more than the part, and it would hide contacts here.
    box = fitted(box, disc, room, name != "silk" and families <= _PORTS, contacts.pads)
    if not box:
        return None
    if "module" in families and min(box[2] - box[0], box[3] - box[1]) < _CONVERTER:
        return None
    under = touched(part, box, targets())
    # Only the fabrication layer shows that a part covers a mark on the board.
    if under and name != "fab":
        return None
    # KiCad's models cover copper beside the position of a contact only in coaxial connectors.
    if (hangs or under or any(land.get("exposed") for land in part["pads"])) and not families <= {"coax"}:
        shown = [*shown, *contacts.beside(box, shown)]
    if families == {"unknown"} and gridded(part):
        # No probe gets between the balls of a part that lies on a grid of them.
        balls = {c for c, land in zip(contacts.copper, part["pads"]) if not land["drill"] and max(past(c, box)) < _AGREES}
        shown = [p for p in shown if p not in balls]
    windows = openings(shown, box)
    marks = openings(under, box)
    if windows is None or marks is None:
        return None
    windows += marks
    # An opening cannot reach out of its case.
    windows += [[*(max(p, q) for p, q in zip(w[:2], box)), *(min(p, q) for p, q in zip(w[2:], box[2:]))] for c in cut for w in c]
    drilled = all(d["drill"] for d in part["pads"])
    case = fit("through" if drilled else "neutral", f"{'drilled' if drilled else 'case'}-{name}" + "-round" * disc, box)
    return opened(case, windows)


def redrawn(part, estimate, said, fab, court, blocked):
    """Return the drawn case of a part whose fitted size is only a guess from its row of contacts, if they differ."""
    if estimate["evidence"] != "anchored-row":
        return estimate
    case = named_case(part, said, fab, [], court, blocked)
    # A courtyard line shows less than the contacts do.
    if case and not case["evidence"].endswith("-court") and any(abs(case[side] / estimate[side] - 1) > _DIFFERS for side in ("width", "height")):
        return case
    return estimate
