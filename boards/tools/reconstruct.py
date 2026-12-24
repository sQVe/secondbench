"""Fit estimated bodies in footprint coordinates (millimetres, Y down)."""

from bisect import bisect_left
from collections import defaultdict
from math import atan2, hypot, pi, tau
import re
from statistics import median

from cases import (
    Overworked,
    array_body,
    bounds,
    choke,
    drilled_case,
    inset_coil,
    leadless_seat,
    limits,
    linked,
    moulded_body,
    paired_device,
    radial_can,
    radio_case,
    sop_case,
    spend,
    spring,
    strokes,
    tactile,
)
from connectors import card_socket, modular_jack, surface_shield, type_a, type_c, usb_opening
from headers import (
    boxed_header,
    carrier_socket,
    dual_inline,
    header_grids,
    left_bare,
    socket_lip,
    standard_dip,
    top_entry,
    vertical_header,
    wire_housing,
    with_chip,
)
from housings import beside, footed, past, seated
from land_patterns import (
    angled_connector,
    exposed_land,
    fit,
    heat_tab,
    hoperf_radio,
    lead_rows,
    module_envelope,
    perimeter,
    power_tab,
    radio_module,
    shield,
    socket,
    thermal_rows,
    triple,
)
from leadless import (
    bent_leads,
    drawn_case,
    evident_case,
    is_radio,
    leadless_case,
    names_leadless,
    outlines,
    seated_variant,
    spans,
)
from modules import castellated_module, on_pins, raised_module
from passives import sized_chip, surface_can
from placement import local


def frame_bounds(edges):
    down = defaultdict(list)
    for (x, y), (u, v) in edges:
        if x == u:
            down[x, y].append(v)
    biggest = 0
    box = None
    for (x, y), (right, bottom) in edges:
        if x == right or y != bottom:
            continue
        for low in down.get((x, y), []):
            if ((right, y), (right, low)) not in edges or ((x, low), (right, low)) not in edges:
                continue
            area = (right - x) * (low - y)
            if area > biggest:
                box = (x, y, right, low)
                biggest = area
            elif area == biggest:
                box = None
    return box


def framed_device(name, pads, fab):
    button = re.search(r"(?:^|[_:])buttons?[-_]|(?:^|:)sw[-_]", name)
    socket = re.search(r"(?:^|:)pinsocket.*horizontal", name)
    if not (button or socket):
        return None
    # Separate the closed case from projecting pin strokes and pin-one symbols.
    edges = strokes(fab)
    box = frame_bounds(edges)
    if button and (press := tactile(pads, fab, box)):
        return press
    if not box:
        return None
    if not all(box[i] - p[i + 2] / 2 <= p[i] <= box[i + 2] + p[i + 2] / 2 for p in pads for i in (0, 1)):
        return None
    if button and len(pads) not in (2, 3, 4):
        return None
    for axis in (0, 1):
        if socket:
            centers = sorted(p[1 - axis] for p in pads)
            gaps = [b - a for a, b in zip(centers, centers[1:])]
            if len(gaps) < 2 or min(gaps) <= 0 or max(gaps) > min(gaps) * 1.1:
                continue
            if max(p[axis] for p in pads) - min(p[axis] for p in pads) > 0.05:
                continue
        for sign, wall in ((-1, box[axis]), (1, box[axis + 2])):
            tips = [
                a[1 - axis]
                for a, b in edges
                if a[1 - axis] == b[1 - axis]
                and min(abs(a[axis] - wall), abs(b[axis] - wall)) < 0.1
                and max(sign * (q[axis] - wall) for q in (a, b)) > 0.1
            ]
            if len(set(tips)) >= 2:
                lip = socket_lip(edges, centers, wall, axis, sign) if socket else None
                if lip:
                    case = list(box)
                    case[axis + (2 if sign > 0 else 0)] = lip[0]
                    return fit("socket", "socket-lip", case, axis=axis, opening=sign, pitch=lip[1])
                return fit("switch" if button else "socket", "case-frame", box, axis=axis, opening=sign)
    if button:
        return fit("switch", "case-frame", box)


def role(name, reference):
    for category, pattern in (
        ("fiducial", "fiducial|^fid[0-9]"),
        ("test-point", r"test[-_ ]?point|^tp[0-9]|(?:^|:)tag[-_ ]?connect_tc\d+[-_a-z0-9]*[-_]fp(?:[-_]|$)"),
        ("jumper", "jumper|solder[-_ ]?bridge|^jp[0-9]"),
        ("bare-land", "solder[-_ ]?pad|bare[-_ ]?land|wire[-_ ]?pad|contact[-_ ]?pad"),
        ("mechanical", "standoff|mountinghole|aesthetic"),
    ):
        if re.search(pattern, name.lower()) or re.search(pattern, reference.lower()):
            return category
    return "unknown"


def contact_bank(lands):
    """Tell closely spaced numbered contacts from mounting pads and the holes of a bracket."""
    contacts = [d for d in lands if d["number"] and not re.fullmatch(r"0|(?:sh|mp|mh).*", d["number"], re.I)]

    def neighboured(contact):
        return any(
            other["number"] != contact["number"]
            and hypot(other["x"] - contact["x"], other["y"] - contact["y"]) < 5.1
            for other in contacts
        )

    return len({d["number"] for d in contacts}) >= 3 and all(map(neighboured, contacts))


def part_role(part):
    """Trust a jumper designator, library nickname or mounting-hole suffix only until the pads disprove it."""
    name, reference = part["package"].lower(), part["reference"]
    named = role(name, reference)
    if named not in ("jumper", "mechanical"):
        return named
    item = name.partition(":")[2] or name
    if named == "jumper":
        pads = pad_geometry(part)
        if pads and header_grids(item, pads, part["pads"]):
            return role(item, re.sub(r"^jp(?=\d)", "", reference, flags=re.I))
        return named
    connector = re.search(r"(?:^|:)(?:conn(?:ector)?|d-?sub|idc|jst|pin(?:header|socket))(?:[-_:\d]|$)", name)
    if connector and not item.startswith("mountinghole") and contact_bank(part["pads"]):
        return role(item.replace("mountinghole", ""), reference)
    return named


def unpopulated(value, fields):
    """Name what explicitly marks a part as not populated, unless another field disagrees or is unclear."""

    def marks(text):
        text = text.strip()
        if text[:1] + text[-1:] in ("()", "[]"):
            text = text[1:-1]
        return bool(re.fullmatch(r"dnp|do[\s_-]+not[\s_-]+populate", text, re.I))

    def says(text, *words):
        return text.strip().lower() in words or marks(text)

    filled = [(name.strip(), text) for name, text in fields if text.strip()]
    answers = [says(text, "1", "true", "y", "yes") for name, text in filled if marks(name)]
    agreed = all(
        says(text, "0", "false", "n", "no")
        for name, text in filled
        if name.lower() in ("fitted", "populate", "populated")
    )
    if not agreed or not all(answers):
        return None
    if answers:
        return "field"
    return "value" if marks(value) else None


def joined_tiles(part):
    """Return the part with one land in the place of a heat land that is laid out as touching rectangles with a via each.

    The other lands must lie on opposite sides of it, as the terminals of a chip do.
    """
    pads = pad_geometry(part)
    numbers = {land["number"] for land in part["pads"] if land["drill"]}
    if len(numbers) != 1 or not pads or len(pads) > _TILED:
        return part
    tiles = [i for i, land in enumerate(part["pads"]) if land["number"] in numbers]
    first = part["pads"][tiles[0]]
    sides = {round(side, 2) for i in tiles for side in pads[i][2:]}
    square = all(
        "slot" not in land and 0 < land["drill"] <= _VIA * min(sides) and [len(ring) for ring in land["outline"]] == [4]
        for land in (part["pads"][i] for i in tiles)
    )
    if len(tiles) < 2 or not square or len({part["pads"][i].get("net") for i in tiles}) != 1:
        return part
    boxes = [(x - w / 2, y - h / 2, x + w / 2, y + h / 2) for x, y, w, h in (pads[i] for i in tiles)]
    block = min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)
    rings = [part["pads"][i]["outline"][0] for i in tiles]
    copper = sum(abs(sum(p["x"] * q["y"] - q["x"] * p["y"] for p, q in zip(r, r[1:] + r[:1]))) / 2 for r in rings)
    filled = copper / ((block[2] - block[0]) * (block[3] - block[1]))
    apart = all(
        any(abs(pads[a][k] - pads[b][k]) > 0.99 * (pads[a][k + 2] + pads[b][k + 2]) / 2 for k in (0, 1))
        for n, a in enumerate(tiles) for b in tiles[:n]
    )  # fmt: skip
    others = [p for i, p in enumerate(pads) if i not in tiles]
    faced = any(
        any(p[k] + p[k + 2] / 2 < block[k] for p in others) and any(p[k] - p[k + 2] / 2 > block[k + 2] for p in others)
        for k in (0, 1)
    )
    if filled < _FILLED or not apart or not faced:
        return part
    corners = ((block[0], block[1]), (block[2], block[1]), (block[2], block[3]), (block[0], block[3]))
    ring = [local(x, y, -part["angle"]) for x, y in corners]
    middle = local((block[0] + block[2]) / 2, (block[1] + block[3]) / 2, -part["angle"])
    outline = [dict(x=part["x"] + p["x"], y=part["y"] + p["y"]) for p in ring]
    land = dict(first, x=part["x"] + middle["x"], y=part["y"] + middle["y"], drill=0, outline=[outline])
    land.update(width=block[2] - block[0], height=block[3] - block[1])
    return dict(part, pads=[*(pad for i, pad in enumerate(part["pads"]) if i not in tiles), land])


def reconstruct(part, fab, court, silk=(), blocked=lambda case: False):
    if (
        not part["mounted"]
        or len(part["package"]) > 256
        or part_role(part) != "unknown"
    ):
        return None
    part = joined_tiles(part)
    points = [p for line in court for p in line]
    clearance = bounds(points) if len(points) >= 4 else None
    result = estimate(part, fab, silk, court, clearance, blocked)
    if result and clearance:
        x, y, right, bottom = clearance
        for low, high, center, span in (
            (x, right, result["offsetX"], result["width"]),
            (y, bottom, result["offset"], result["height"]),
        ):
            if center - span / 2 < low - 0.01 or center + span / 2 > high + 0.01:
                return None
    return with_chip(part, result, fab)


def sized_by_viewer(part, pads, envelope):
    """Tell whether the viewer already knows this chip by its name and checks its lands itself."""
    level = abs(pads[0][0] - pads[1][0]) >= 0.05
    # The viewer tells capitals from small letters.
    return level and not envelope and re.search(r"(^|:)(R|C|LED)_(0402|0603|0805|1206)(_|$)", part["package"])


def copper_boxes(part):
    """Return the box around the copper of each land, or None if one has no copper."""
    boxes = []
    for pad in part["pads"]:
        corners = [local(p["x"] - part["x"], p["y"] - part["y"], part["angle"]) for ring in pad["outline"] for p in ring]
        if not corners:
            return None
        boxes.append(bounds(corners))
    return boxes


def pad_geometry(part):
    """Return the position of each pad and the size of its copper, which can lie beside that position."""
    boxes = copper_boxes(part)
    if boxes is None:
        return None
    centers = [local(pad["x"] - part["x"], pad["y"] - part["y"], part["angle"]) for pad in part["pads"]]
    return [(c["x"], c["y"], round(u - x, 5), round(v - y, 5)) for c, (x, y, u, v) in zip(centers, boxes)]


# Chosen, not measured: the most lands of a chip that is read here, which bounds the work, the widest drill as a share of
# its pad, and how much of their outline the pads of a heat land must fill.
_TILED = 300
_VIA = 0.6
_FILLED = 0.98
CASED_REFERENCE = re.compile(r"(?:U|IC|R|RN|C|D|LED|Q|L|K|RL|SW|F|T|Y|BZ|LS)\d", re.I)
# Only whole words in the footprint's own name count. A library name says too little about one part.
# An LED stands on its leads unless its name says that it lies down.
UPRIGHT_NAME = re.compile(r"(?<![a-z])(?:to-?\d|vertical(?![a-z])|led(?![a-z])(?!.*horizontal))")
OPEN_NAME = re.compile(r"(?<![a-z])(?:holder|clip|module|breakout|board|pcb|carrier|open[-_ ]?frame)(?![a-z])")
# The leads of these come out beside the case when they lie down. For other parts the word can mean the
# way that wires enter.
LYING = r"(?<![a-z])(?:horizontal|angled|right[-_ ]?angled?|lying|flat|side)(?![a-z])"
STANDING = rf"^(?!.*{LYING}).*"
TRANSISTOR = r"(?<![a-z0-9])to-?\d"
SWITCH_NAME = re.compile(r"^(?!.*relay)(?:.*[-_])?(?:sw|switch|button|push[-_ ]?button)(?![a-z])")
# Only these show a round cap on top. A slide or a lever looks different, so its type stays open.
PUSHED_NAME = re.compile(STANDING + r"(?<![a-z])(?:push|tactile)(?![a-z])")
# These hold wires at any pitch, so a single full row of them carries no other board.
WIRED_NAME = re.compile(r"terminal[-_ ]?block|screw|phoenix")
# KiCad's models of these families show a housing on the board above its own pads. Members without a model
# get the same case by inference. The last value tells whether a strip of pins can still be a separate board.
RESTING = [
    (re.compile(reference + r"\d", re.I), re.compile(name), strip)
    for reference, name, strip in (
        ("(?:K|RLY?|RY)", r"^relay[-_](?:\d-form|[sd\d]p[sd\d]t)(?![a-z])", False),
        ("(?:J|P|X|TB|CN|CON)", r"^(?:terminal[-_ ]?block|altech)[-_].*\d+x\d+.*[-_]p\d", False),
        ("(?:J|P|X|TB|CN|CON)", r"(?<![a-z])phoenix[-_ ]?contact[-_]", False),
        ("(?:J|P|X|TB|CN|CON)", r"^\d+x\d+[-_](?!.*hole).*(?<![a-z])screw(?:[-_ ]?term(?:inal)?s?)?(?![a-z])", False),
        ("(?:J|P|X|CN|CON)", STANDING + r"(?<![a-z])(?:idc|box|shrouded)[-_ ]?header(?![a-z])", True),
        ("(?:SW|S)", r"^sw[-_](?:th[-_])?(?:push|tactile)(?![a-z])", True),
        ("(?:SW|S)", r"^(?:sw[-_](?:.*[-_])?)?(?:dip|slide|[sd\d]p[sd\d]t)(?![a-z])", True),
        ("(?:RV|VR|R|POT)", r"(?<![a-z])(?:potentiometer|trimmer|trimpot)(?![a-z])", True),
        ("(?:RV|VR|R|VDR)", r"(?<![a-z])(?:varistor|rv[-_](?:disc|rect))(?![a-z])", True),
        ("(?:RN|R)", r"(?<![a-z])r(?:esistor)?[-_]array[-_]sip(?![a-z])", True),
        ("(?:D|LED)", STANDING + r"(?<![a-z])led(?![a-z])", True),
        ("(?:Q|T|U|IC|D)", STANDING + TRANSISTOR, True),
        ("TR?", r"^transformer[-_].*(?<![a-z])(?:ei|ui|ef)\d", False),
        ("(?:BZ|LS)", r"^(?:magnetic)?buzzer[-_]", False),
        ("(?:U|IC|PS)", r"^converter[-_]dcdc[-_]bothhand[-_]", False),
    )
]


def case_drawing(part, fab):
    """Drop a fabrication drawing that only shows leads or marks pin one, so that the silkscreen can give the case."""
    pads = pad_geometry(part) or []
    longest = median(max(p[2:]) for p in pads) if pads else 0
    middle = pads and [(min(p[i] for p in pads) + max(p[i] for p in pads)) / 2 for i in (0, 1)]
    margin = 0.15

    def is_dot(box, piece):
        """Tell whether a drawing is a small round mark that lies off the middle of the lands."""
        w, h = box[2] - box[0], box[3] - box[1]
        off = pads and any(not box[i] <= middle[i] <= box[i + 2] for i in (0, 1))
        return off and len(piece) >= 8 and max(w, h) <= longest and abs(w - h) <= 0.1 * w

    def leads(box, p):
        """Tell whether a drawing no longer than a common land lies on or against this one."""
        return max(box[2] - box[0], box[3] - box[1]) <= longest and all(
            box[i] - margin <= p[i] + p[i + 2] / 2 and p[i] - p[i + 2] / 2 <= box[i + 2] + margin
            for i in (0, 1)
        )

    held, dots = set(), []
    try:
        for piece in linked(fab):
            spend(len(pads))
            box = limits(piece)
            dots.append(is_dot(box, piece))
            owners = [i for i, p in enumerate(pads) if leads(box, p)]
            if len(owners) == 1:
                held.update(owners)
            elif not dots[-1]:
                return fab
    except Overworked:
        return fab
    # A single drawing on one land can still be a small case over a wide land for heat.
    return [] if len(held) > 1 or dots and all(dots) else fab


def drilled_holes(part):
    """Return each hole as (x, y, width, height) in the footprint frame."""
    holes = []
    for pad in part["pads"]:
        center = local(pad["x"] - part["x"], pad["y"] - part["y"], part["angle"])
        w = h = pad["drill"]
        if pad.get("slot"):
            slot = [local(p["x"] - part["x"], p["y"] - part["y"], part["angle"]) for p in pad["slot"]]
            x, y, u, v = bounds(slot)
            w, h = u - x, v - y
        holes.append((center["x"], center["y"], w, h))
    return holes


def pin_strips(pads):
    """Recognise complete rows at header pitch, which also carry daughterboards and sockets."""
    for axis in (0, 1):
        banks = {}
        for p in pads:
            banks.setdefault(round(p[axis], 2), []).append(p[1 - axis])
        gaps = [b - a for bank in banks.values() for a, b in zip(sorted(bank), sorted(bank)[1:])]
        if min(map(len, banks.values())) >= 3 and max(gaps) <= 2.55 and max(gaps) - min(gaps) <= 0.05:
            return True
    return False


def rests_on_board(ref, item, pads):
    """Name a family whose case may hide its own pads. A pin strip may carry a separate board instead."""
    wired = WIRED_NAME.search(item) and any(len({round(p[i], 1) for p in pads}) == 1 for i in (0, 1))
    return any(
        reference.match(ref) and name.search(item) and (strip or wired or not pin_strips(pads))
        for reference, name, strip in RESTING
    )


# KiCad's radial cans are at most 5.2 times as wide as their lead spacing. Silkscreen runs just outside them.
WIDEST_CAN = 5.5


# Millimetres, from KiCad's 3D models of upright diodes. Most are twice as long as they are thick, up to a DO-201.
LONGEST_DIODE = 9.5
# How far the rim of the body stands above the board in KiCad's 3D models of upright diodes, resistors and coils. The
# rim of a resistor is rounded, and it is this high for the usual DIN0207.
CLEARANCES = {"d": 0.5, "r": 1.3}
COIL_CLEARANCE = 0.3
AXIAL_NAME = re.compile(r"(?<![a-z])(?:axial|(?:do|sod)-?\d)|^[rdl]_")
NOT_AXIAL_NAME = re.compile(r"clip|spring|conn|(?<![a-z])pot|trim|photo")


def laid_down(item, pads, box):
    """An upright transistor is flat, so a case that is deeper across its row of leads shows it lying down."""
    if not re.search(TRANSISTOR, item):
        return False
    rows = [(sum(abs(p[i] - q[i]) < 0.05 for q in pads), i) for i in (0, 1) for p in pads]
    most = max(rows)[0]
    # The tab hole and the middle lead can tie with the row, so either direction counts.
    return most > 1 and any(
        box[i + 2] - box[i] > box[3 - i] - box[1 - i] + 0.05 for count, i in rows if count == most
    )


def drawn_can(ref, box, pads):
    """A circle around the middle of both leads of a capacitor is its can."""
    if not re.match(r"C\d", ref) or len(pads) != 2:
        return None
    if any(abs(sum(p[i] for p in pads) - box[i] - box[i + 2]) > 0.2 for i in (0, 1)):
        return None
    if box[2] - box[0] > WIDEST_CAN * hypot(pads[0][0] - pads[1][0], pads[0][1] - pads[1][1]):
        return None
    return fit("through", "radial-can", box, depth=round(max(5, box[2] - box[0]), 4))


def standing_part(ref, item, pads, holes, found):
    """Fit an axial part that stands on one lead. Its circle lies on that hole, and the other lead runs down beside it."""
    box, disc, *_ = found
    if not disc or len(pads) != 2 or not re.match(r"(?:R|D|L|FB)(?![a-z])", ref, re.I):
        return None
    if not AXIAL_NAME.search(item) or NOT_AXIAL_NAME.search(item):
        return None
    diameter = box[2] - box[0]
    apart = [hypot(p[0] - (box[0] + box[2]) / 2, p[1] - (box[1] + box[3]) / 2) for p in pads]
    if min(apart) > 0.1 or max(apart) - max(max(hole[2:]) for hole in holes) / 2 < diameter / 2:
        return None
    stated = re.search(r"_l(\d{1,2}(?:\.\d+)?)mm", item)
    length = float(stated[1]) if stated else min(2 * diameter, LONGEST_DIODE)
    # KiCad's axial parts with a stated length are 1.4 to 4.3 times as long as they are thick.
    if stated and not diameter <= length <= 5 * diameter:
        return None
    rise = CLEARANCES.get(ref[0].lower(), COIL_CLEARANCE)
    return fit("through", "drilled-fab-round", box, depth=round(length, 2), rise=rise)


# These hold the lens beside its leads or above the board.
MOUNTED_LED = re.compile(rf"{LYING}|(?<![a-z])side|(?<![\d.])90(?![\d.])|spacer|light[-_ ]?pipe|adapt")


def open_led(ref, item, pads, lines):
    """Fit a round LED of a stated diameter around the middle of its leads, if arcs there show at least half of its rim."""
    stated = re.search(r"(?<![a-z])led[-_ ]?d?(\d{1,2}(?:\.\d+)?)[-_ ]?mm(?![a-z\d])", item)
    if not stated or MOUNTED_LED.search(item) or len(pads) != 2 or not re.match(r"(?:D|LED)\d", ref):
        return None
    radius = float(stated[1]) / 2
    x, y = ((a + b) / 2 for a, b in zip(pads[0][:2], pads[1][:2]))
    if hypot(pads[0][0] - x, pads[0][1] - y) > radius:
        return None
    curves = [[(p["x"] - x, p["y"] - y) for p in line] for line in lines if len(line) > 4]
    # The flange is wider than the lens, and a drawing can follow either.
    if any(not -0.3 <= hypot(*p) - radius <= 0.7 for curve in curves for p in curve):
        return None
    # An arc can run beside another one, so count the directions in which there is any.
    seen = {int((atan2(b, a) + pi) / tau * 24) % 24 for curve in curves for a, b in curve}
    box = (x - radius, y - radius, x + radius, y + radius)
    return fit("through", "drilled-silk-round", box) if len(seen) >= 12 else None


def through_body(part, pads, fab, silk, envelope, blocked):
    ref = part["reference"]
    item = part["package"].lower().rpartition(":")[2]
    if OPEN_NAME.search(item):
        return None
    upright = UPRIGHT_NAME.search(item)
    known = re.match(r"(?:U|IC|R|C|D|Q|L)\d", ref)
    framed = known and envelope and closed(fab)
    holes = drilled_holes(part)
    evidence = "drilled-fab" if fab else "drilled-silk"
    kind = "switch" if re.match(r"SW?\d", ref) and PUSHED_NAME.search(item) else "through"
    found = drilled_case(pads, holes, fab or silk)
    if rests_on_board(ref, item, pads) and not (found and found[3]):
        # A neighbour can only rule out a guess by family.
        over = found[:2] if found and found[2] != "led" else seated(pads, part["pads"], holes, fab or silk)
        if over and not laid_down(item, pads, over[0]):
            case = fit("through" if over[1] else kind, evidence + "-round" * over[1], over[0])
            if not blocked(case):
                return case
    if found:
        box, disc, support, clear = found
        case = fit("through" if disc else kind, evidence + "-round" * disc, box)
        if clear:
            # Silkscreen can also frame a clearance, so it needs a package type that explains it.
            cased = CASED_REFERENCE.match(ref) and (fab or len(pads) == 2 and re.match(r"[RLDF]\d", ref))
        elif framed:
            cased = not upright
        else:
            can = disc and support == "seated" and drawn_can(ref, box, pads)
            if can and not upright and not blocked(case):
                return can
            cased = False
        if cased:
            return case
    if upright:
        case = found and fab and standing_part(ref, item, pads, holes, found) or not found and open_led(ref, item, pads, silk)
        return case if case and not blocked(case) else None
    if known and re.search(LYING, item) and (box := beside(pads, holes, fab)):
        return fit("through", "drilled-fab", box)
    if framed:
        return fit("through", "drilled-fab", envelope)
    # Two holes under a label can also be for wires.
    if part.get("labelled"):
        return None
    if len(pads) == 2 and known and ref[0] in "RCLD" and abs(pads[0][1] - pads[1][1]) < 0.05:
        x, y = sorted(p[0] for p in pads)
        mid = pads[0][1]
        r = min((y - x) * 0.15, median(p[3] for p in pads))
        return fit("through", "drilled-pair", (x + r, mid - r, y - r, mid + r))


def crowded(part, case, contacts, owner):
    """Check whether a case would hide a contact of another footprint. The contacts run from left to right."""
    reach = hypot(abs(case["offsetX"]) + case["width"] / 2, abs(case["offset"]) + case["height"] / 2)
    first, last = (bisect_left(contacts, (part["x"] + side,)) for side in (-reach, reach))
    try:
        spend(last - first)
    except Overworked:
        return True
    for x, y, i in contacts[first:last]:
        if i == owner or abs(y - part["y"]) > reach:
            continue
        q = local(x - part["x"], y - part["y"], part["angle"])
        dx, dy = q["x"] - case["offsetX"], q["y"] - case["offset"]
        if case["evidence"].endswith("-round"):
            if hypot(dx, dy) < case["width"] / 2:
                return True
        elif abs(dx) < case["width"] / 2 and abs(dy) < case["height"] / 2:
            return True
    return False


def two_terminal(name, ref, pads, envelope):
    a, b = pads
    axis = int(abs(a[0] - b[0]) < 0.05)
    if abs(a[1 - axis] - b[1 - axis]) >= 0.05:
        return None
    if not envelope and not re.search(r"resistor|capacitor|inductor|led|passive|(?:^|:)[rcl]_\d{4}", name):
        return None
    kind = {
        "R": "resistor",
        "C": "capacitor",
        "L": "inductor",
        "D": "led" if "led" in name else "chip",
    }[ref[0]]
    lo, hi = sorted((a[axis], b[axis]))
    radius = median(p[3 - axis] for p in pads) * 0.45
    start, end = a[1 - axis] - radius, a[1 - axis] + radius
    box = envelope or ((start, lo, end, hi) if axis else (lo, start, hi, end))
    return fit(kind, "fabrication" if envelope else "paired-pads", box, axis=axis)


def leaded_body(part, pads, fab, envelope, connector, silk):
    if connector:
        signals = [p for p, land in zip(pads, part["pads"]) if land["number"].isdigit()]
        return lead_rows(signals or pads, envelope, True)

    sides = [line for line in fab if len(line) == 2]
    case = moulded_body(fab)
    body = envelope
    if len(sides) >= 4:
        straight = [[a, b] for a, b in sides if a["x"] == b["x"] or a["y"] == b["y"]]
        if len(straight) == 4 and closed(straight):
            body = bounds([p for line in straight for p in line])
        elif closed(sides):
            body = bounds([p for line in sides for p in line])
    if not fab:
        body = sop_case(part["package"].lower(), pads, silk)
    elif not closed(sides):
        body = case or moulded_body(sides) or body
    if case and re.search(r"(?:^|:)sot-?89(?:$|[_-])", part["package"], re.I):
        return power_tab(pads, case)
    if len(pads) == 3 and case and len(strokes(fab)) == 5 and "sot" in part["package"].lower():
        return triple(pads, case)
    thermal = exposed_land(pads, part["pads"], case)
    if thermal:
        pads = [p for p, d in zip(pads, part["pads"]) if d is not thermal]
    result = None
    if body and (case or (len(sides) >= 4 and closed(sides))):
        result = perimeter(pads, body)
    result = result or lead_rows(pads, body, False)
    if result and thermal:
        result["thermalId"] = thermal["id"]
    if result and body and not fab:
        result["evidence"] = "dimensioned-rows"
    return result


# Families with bent leads, whatever the designator says that the part does.
LEADED_NAME = re.compile(r"(?:^|:)(?:sot|to|so|soic|[tvm]?ss?op|msop)-?\d")
# The leads of these mostly come out beside the case. SOT-6xx to SOT-9xx and SOT numbers of four digits hold
# many leadless packages, and the lands of a flat TO package can lie under it.
BESIDE_NAME = re.compile(r"(?:^|:)(?:sot-?(?![6-9]\d\d|\d{4})|(?:so|soic|[tvm]?ss?op|msop)-?)\d")
# These take the place of the chip that their name describes.
CHIPLESS_NAME = re.compile(r"(?<![a-z])(?:adapt[eo]r|clip|socket)s?(?![a-z])")


def surface_body(part, pads, fab, silk, *, connector, envelope, clearance, blocked):
    name = part["package"].lower()
    ref = part["reference"]
    result = framed_device(name, pads, fab)
    if result:
        return result
    if re.match(r"(?:SW|S)\d", ref) and SWITCH_NAME.search(name.rpartition(":")[2]):
        kind = "switch" if PUSHED_NAME.search(name.rpartition(":")[2]) else "neutral"
        case = footed(pads, part["pads"], fab or silk)
        if case and not blocked(case := fit(kind, "case-frame", case)):
            return case
    if slot := card_socket(name, pads, part["pads"], fab):
        return slot
    if port := surface_shield(name, pads, part["pads"], fab):
        return port
    if connector:
        if fab and (header := boxed_header(pads, fab)):
            return header
        anchored = socket(pads)
        if anchored:
            return anchored
    if names_leadless(name) and not connector:
        if is_radio(name):
            return neutral_body(part, pads, fab, envelope)
        if found := leadless_case(name, pads, fab, silk, envelope):
            return fit("leadless", *found)
        if not envelope or not bent_leads(pads, envelope):
            return neutral_body(part, pads, fab, envelope) if envelope and spans(pads, envelope) else None
    if seat := seated_variant(name, pads, fab, envelope):
        return seat
    if re.search(r"^package_(?:son|csp):|(?:^|[-_:])(?:t[di]son|vsonp|(?:lf|wl)?csp)(?:[-_\d]|$)", name):
        case = drawn_case(name, pads, fab, envelope) or envelope
        return leadless_seat(pads, fab, case) or neutral_body(part, pads, fab, envelope)
    result = paired_device(name, pads, envelope, clearance)
    if result:
        return result
    if len(pads) >= 4 and ref.startswith(("R", "D")):
        result = array_body(name, pads, part["pads"], envelope)
        if result:
            return result
    known = len(pads) == 2 and sized_by_viewer(part, pads, envelope)
    if len(pads) == 2 and not known:
        chip = sized_chip(part, pads, fab, silk, envelope)
        if chip is not None:
            return chip or None
    if len(pads) == 2 and re.match(r"^[RCLD]\d", ref):
        if ref[0] == "L" and not re.search(r"[0-9]\s*[munµ]?H($|/)|^FB\d", part["value"], re.I):
            return None
        if ref[0] == "L" and not fab and (case := choke(pads, silk)):
            return case
        if ref[0] == "L" and fab and (coil := inset_coil(pads, fab)):
            return coil
        if ref[0] == "D" and "sod" in name and fab:
            case = moulded_body(fab)
            if not case:
                return None
            axis = int(abs(pads[0][0] - pads[1][0]) < 0.05)
            if not all(
                abs(p[axis] - wall) < p[axis + 2] / 2 + 0.08
                for p, wall in zip(sorted(pads, key=lambda p: p[axis]), (case[axis], case[axis + 2]))
            ):
                return None
            if not all(case[1 - axis] < p[1 - axis] < case[3 - axis] for p in pads):
                return None
            return fit("chip", "diode-frame", case, axis=axis)
        result = None if known else two_terminal(name, ref, pads, envelope)
        if result:
            return result
    if LEADED_NAME.search(name) and CHIPLESS_NAME.search(name.rpartition(":")[2]):
        return None
    if connector or re.match(r"^(U|IC|Q)\d", ref) or LEADED_NAME.search(name):
        # The outline of a metal tab can start at the corners of the case, unless the case is one closed line.
        case = moulded_body(fab) or moulded_body([line for line in fab if len(line) > 2 and line[0] == line[-1]])
        if case and not connector and (tab := heat_tab(pads, case)):
            return tab
        result = leaded_body(part, pads, fab, envelope, connector, silk)
        # Rows without a closed drawing only guess the walls, so a drawn case that the lands prove wins.
        guessed = not result or not fab or not closed(fab)
        if guessed and not connector and re.match(r"^(U|IC)\d", ref) and not BESIDE_NAME.search(name):
            found = evident_case(name, pads, fab, silk)
            if found:
                return fit("neutral", *found)
            if found is False:
                # Lands that run under a case are not bent leads.
                result = None
        if result:
            return result
    return neutral_body(part, pads, fab, envelope, connector=connector)


def estimate(part, fab, silk, court, clearance, blocked):
    name = part["package"].lower()
    ref = part["reference"]
    pads = pad_geometry(part)
    if pads is None:
        return None
    points = [p for line in fab for p in line]
    envelope = bounds(points) if len(points) >= 4 else None
    if not pads:
        if envelope and (contact := spring(name, fab)):
            return contact
        return ribbon(fab) if envelope and re.search(r"outline|flex|module", name) else None
    if len(pads) < 2 or not any(p["number"] for p in part["pads"]):
        return None
    if module := radio_module(part, pads):
        return module
    if module := radio_case(part, pads, fab) or not fab and hoperf_radio(part, pads):
        return module
    if module := castellated_module(part, pads, fab, silk, clearance):
        return module
    pinned = on_pins(part)
    if "module" in name and not envelope and not pinned:
        return module_envelope(pads)

    if not fab and (can := surface_can(part, pads)):
        return can

    connector = bool(re.search(r"connector|socket|jst|fpc|ffc", name))
    drilled = [p["drill"] > 0 for p in part["pads"]]
    if left_bare(name):
        return None
    if grid := vertical_header(name, pads, part["pads"], fab, court):
        return grid
    if pinned:
        # A header can be named after the board that plugs into it.
        return angled_connector(name, pads, fab) or raised_module(pads, part["pads"], fab or silk, blocked)
    for match in (wire_housing, dual_inline):
        if grid := match(name, pads, part["pads"], fab):
            return grid
    if (socket := carrier_socket(name, pads, part["pads"], fab)) and not blocked(socket):
        return socket
    if not fab and (chip := standard_dip(part, name, pads)) and not blocked(chip):
        return chip
    if any(drilled):
        if all(drilled):
            if ref.startswith("C") and re.search(
                r"(?:^|:)(?:cp_radial_(?:tantal_)?d|c(?:pol|p)[_-]rm)\d", name
            ):
                return radial_can(name, pads, fab or silk)
            if connector and (socket_case := top_entry(name, pads, part["pads"], silk)):
                return socket_case
            result = angled_connector(name, pads, fab)
            if result:
                return result
        if not envelope and (port := type_c(name, pads, part["pads"], court)):
            return port
        if connector or re.search(r"usb|hdmi|jack", name):
            if not envelope and (hdmi := type_a(name, pads, part["pads"])):
                return hdmi
            frame = frame_bounds(strokes(fab))
            feet = [p for p, land in zip(pads, part["pads"]) if land["number"] and not land["drill"]]
            # The drawing can add the leads of surface contacts that lie in front of the case.
            leads = frame and any(o >= p[2 + i % 2] for p in feet for i, o in enumerate(past(p, frame)))
            result = leads and shield(pads, part["pads"], frame, envelope) or shield(pads, part["pads"], envelope)
            if "usb" in name:
                return usb_opening(part, result, pads)
            jack = modular_jack(name, result, pads, part["pads"], fab)
            # A library can hold connectors of every kind, so its nickname does not rule out a family.
            item = name.rpartition(":")[2]
            if jack or re.search(r"connector|socket|jst|fpc|ffc|hdmi|jack", item) or not rests_on_board(ref, item, pads):
                return jack
        if all(drilled):
            return through_body(part, pads, fab, silk, envelope, blocked)
        case = envelope
        named = names_leadless(name)
        if named:
            lands = [p for p, hole in zip(pads, drilled) if not hole]
            found = leadless_case(name, lands, fab, silk, envelope) if lands else None
            case = found[1] if found else envelope
        if not case or not (named or re.match(r"^(U|IC)\d", ref)):
            return None
        pads = thermal_rows(pads, part["pads"], case)
        if not pads or len(pads) < 4:
            return None

    return surface_body(
        part, pads, fab, silk, connector=connector, envelope=envelope, clearance=clearance, blocked=blocked
    )


def surrounds(pads, fab, envelope):
    """Tell whether a drawing also frames the lands of a part whose leads come out beside its case."""

    def inside(p, box):
        return [box[i] < p[i] < box[i + 2] for i in (0, 1)]

    if 2 * sum(all(inside(p, envelope)) for p in pads) <= len(pads):
        return False
    return any(
        bent_leads(pads, box) and all(sum(inside(p, box)) == 1 for p in pads) for box in outlines(fab)
    )


def neutral_body(part, pads, fab, envelope, *, connector=False):
    # A pin-one bevel leaves loose ends in a whole outline. In a connector they can show its open side.
    drawn = closed(fab) or (not connector and whole(fab, envelope))
    if not envelope or not drawn or re.match(r"^(J|TP|JP|FID)\d", part["reference"]):
        return None
    if surrounds(pads, fab, envelope):
        return None
    for axis in (0, 1):
        center = (envelope[axis] + envelope[axis + 2]) / 2
        if not min(p[axis] for p in pads) <= center <= max(p[axis] for p in pads):
            return None
    return fit("neutral", "fabrication", envelope)


def whole(lines, envelope):
    return any(all(abs(a - b) < 0.001 for a, b in zip(box, envelope)) for box in outlines(lines))


def closed(lines):
    ends = set()
    for line in lines:
        if len(line) > 1:
            for p in (line[0], line[-1]):
                ends.symmetric_difference_update([(round(p["x"], 3), round(p["y"], 3))])
    return not ends


def ribbon(fab):
    # Keep the long free section of a ribbon clear of its mating connector.
    spans = [
        (min(a["y"], b["y"]), max(a["y"], b["y"]), a["x"])
        for line in fab
        for a, b in zip(line, line[1:])
        if abs(a["x"] - b["x"]) < 0.01
    ]
    for lo, hi, x in spans:
        for start, end, y in spans:
            if abs(x - y) > 1 and hi - lo > 2 * abs(x - y) and abs(start - lo) + abs(end - hi) < 0.05:
                return fit("flex", "parallel-fab-edges", (min(x, y), lo, max(x, y), hi))
    return None


# The body of each SOD package, along its leads first.
SOD_BODIES = {"123": (2.675, 1.6), "323": (1.7, 1.25)}


def opposite_pair(owner, mate, models, paste):
    if not owner["mounted"] or owner.get("models") or len(models) != 1 or len(paste) != 2:
        return None
    if len(owner["pads"]) != 2 or len(mate["pads"]) != 4 or not all(p["drill"] for p in owner["pads"]):
        return None
    # A model basename is only a package hint. The path never leaves the sandbox.
    hint = re.fullmatch(
        r"(?:d_)?sod-?(123|323)(?:[fF])?\.(?:step|stp|wrl)(?:\.gz)?",
        models[0].replace(chr(92), "/").split("/")[-1],
        re.I,
    )
    if not hint or not re.search(r"diode|(?:^|:)d[-_]", owner["package"], re.I):
        return None
    lands = pad_geometry(mate)
    if not lands:
        return None
    contacts = list(zip(lands, mate["pads"]))
    holes = {d["number"]: (p, d) for p, d in contacts if d["drill"]}
    wet = [(p, d) for p, d in contacts if not d["drill"]]
    if set(paste) != {"1", "2"} or set(holes) != set(paste) or {d["number"] for _, d in wet} != set(paste):
        return None
    length, width = SOD_BODIES[hint[1]]
    for axis in (0, 1):
        start, end = sorted(p[axis] for p, _ in wet)
        if not length <= end - start <= length * 1.5:
            continue
        along = 1 - axis
        mid = (start + end) / 2
        origin = wet[0][0][along]
        for p, d in wet:
            drill, pin = holes[d["number"]]
            if (
                pin.get("net") != d.get("net")
                or abs(p[along] - origin) > 0.03
                or abs(drill[along] - origin) > 0.03
            ):
                break
            if (drill[axis] - p[axis]) * (p[axis] - mid) <= 0 or abs(drill[axis] - p[axis]) < (
                pin["drill"] + p[axis + 2]
            ) / 2:
                break
            if (
                abs(p[axis] - mid) - length / 2 > p[axis + 2] / 2
                or not 0.55 * width < p[along + 2] < 1.4 * width
            ):
                break
        else:
            lo, hi = mid - length / 2, mid + length / 2
            x, y = origin - width / 2, origin + width / 2
            box = (x, lo, y, hi) if axis else (lo, x, hi, y)
            return fit("chip", "opposite-paste", box, axis=axis, solderIds=[d["id"] for _, d in wet])
