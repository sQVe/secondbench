"""Fit a module to its drawn board: soldered flat, raised on header pins or plugged in (millimetres, Y down)."""

from collections import Counter
from itertools import combinations
from math import atan2, degrees, dist, hypot
import re
from statistics import median

from cases import limits, linked
from land_patterns import fit
from placement import local

_MODULE = re.compile(r"modules?|castellat(?:ed|ions?)|wroom|wrover|esp(?:32(?:[chps]\d{1,2})?|8266)|pico|xiao|xbee")
_OTHER = {
    *("connector", "conn", "socket", "header", "holder", "adapter", "slot", "cage", "card", "jack"),
    *("terminal", "molex", "jst", "switch", "button", "encoder", "relay", "display", "lcd", "oled", "tft"),
}
# A board on pins also goes by the name of its family.
_KIT = re.compile(r"arduino[a-z]*|devkit[a-z]*|devboard|nodemcu|feather|wemos")
# These state a part that rests on its own case.
_RESTING = {"dip", "sip", "power", "converter", "igbt", "seg", "digit"}
# A word that ends in one of these states a board that carries the named one, or a display.
_ENDINGS = ("shield", "hat", "wing", "carrier", "segment", "display")
# The caps bound the work for a hostile layout. Real drawings stay well below them.
_WALLS = 6
_BREAKS = 64
_LANDS = 400
_CONTACTS = 12
_ROW = 3
# Millimetres. Chosen, not measured: how far a wall may stray from straight, the least metal that
# counts as past or under a wall, how far two drawn walls may differ and still agree, the smallest
# board and the finest pitch of its contacts, how far silkscreen stops short of a land, how far a
# connector may overhang the board, and how far one wall may stray past the courtyard that cuts it off.
_CROOKED = 0.02
_TOE = 0.1
_AGREES = 0.1
_SMALLEST = 9
_PITCH = 0.6
_CLEARANCE = 0.6
_OVERHANG = 3
_SLACK = 0.15
# The square post of a header is a quarter of its pitch wide, so its hole is over 0.35 of the pitch.
_POST = 0.35
# A board without a drawn can shows only its laminate, because its parts are unknown.
_LAMINATE = 0.8
_CANNED = 3
# Millimetres. The pitch of the pins under a separate board, how far they may stray from it, the fewest pins
# in a single row and in each of two, and how unevenly two rows may lie between their walls. Numeric displays and
# other moulded parts called modules also stand on two rows, but on shorter ones than the usual boards.
_PIN_PITCH = 2.54
_STRAY = 0.05
_PINS = 5
_PAIRED_PINS = 7
_UNEVEN = 0.5
# A narrow in-line case has three pitches between its rows and half a pitch beyond each. A board is wider.
_INLINE = 4 * _PIN_PITCH
# KiCad models boards on soldered headers, 2.54 above the main board, and on sockets that add 8.5. A layout does
# not say which is fitted. The taller stack is the estimate, because parts can be too tall for the lower one.
_STACK = 8.5 + 2.54
# What may name a plugged-in board. Every word must be known, because one more word can turn the name of a board
# into that of a cable, a signal or another place. So most names are missed.
_NOUNS = {"oled", "lcd", "tft", "display", "screen", "module", "board", "breakout"}
_BOARDS = {"board", "breakout", "module"}
_ADJECTIVES = {"i2c", "spi", "inch"}
_MAKES = {"esp", "raspberry", "pi", "nano"}
# A number, a size such as 128x64 or a display chip such as SSD1306. Other letters with digits can name a connector.
_DESIGNATION = re.compile(r"\d+(?:x\d+)?|(?:ili|sh|ssd|st)\d{4}")
_LONGEST_NAME = 64
# Chosen, not measured. A plugged-in board has fewer than two pitches between a row and its wall, or another row
# would fit there. It needs at least four pins, for power, ground and two signals.
_BESIDE = 2 * _PIN_PITCH
# Millimetres. A drawing whose walls all lie this close to an edge, and about equally close, is a frame along it.
_FRAME = 12
_PLUGGED_PINS = 4
# Millimetres. Chosen, not measured. A wall that is wrong by more than one pitch says little about the board.
_MOVE = _PIN_PITCH
# These bound the work for a hostile layout: the strokes on all layers or of the main board, the rectangles, the
# texts that name a board and the pads that one drawing is moved past.
_STROKES = 10_000
_SKETCHES = 100
_TITLES = 1000
_MOVES = 50


def words_of(text):
    return set(re.split(r"[^a-z0-9]+", text.lower()))


def names_module(name):
    words = words_of(name.rpartition(":")[2])
    return any(map(_MODULE.fullmatch, words)) and not {word.removesuffix("s") for word in words} & _OTHER


def names_raised(name):
    item = name.rpartition(":")[2]
    # A castellated edge can lie flat, so that word alone does not state pins.
    words = {word for word in words_of(item) if not word.startswith("castellat")}
    kit = any(map(_KIT.fullmatch, words)) or re.search(r"(?<![a-z])dev(?:elopment)?[-_ ]?board(?![a-z])", item.lower())
    parts = {part.removesuffix("s") for part in re.split(r"[^a-z]+", item.lower())}
    other = parts & (_OTHER | _RESTING) or any(part.endswith(_ENDINGS) for part in parts)
    return bool(kit or any(map(_MODULE.fullmatch, words))) and not other


def states_board(value, name):
    """Tell whether a value calls the very thing that the footprint is named after a board, as in SI5351 board.

    A value alone can name the board at the other end of a cable.
    """
    words, item = re.findall(r"[a-z0-9]+", value[:_LONGEST_NAME].lower()), name.rpartition(":")[2]
    parts = {part.removesuffix("s") for part in re.split(r"[^a-z]+", item.lower())}
    if not words or words[-1] not in _BOARDS or parts & (_OTHER | _RESTING):
        return False
    number = any(re.search(r"\d{2}", word) and re.search(r"[a-z]{2}", word) for word in words[:-1])
    return number and set(words[:-1]) <= words_of(item)


def merge(spans):
    merged = []
    for low, high in sorted(spans):
        if merged and low <= merged[-1][1] + _CROOKED:
            merged[-1][1] = max(merged[-1][1], high)
        else:
            merged.append([low, high])
    return merged


def length(spans):
    return sum(high - low for low, high in spans)


def straight(lines, axis):
    """Return the longest lines at one coordinate of an axis, with the spans drawn along each."""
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
    walls = [(at, merge(spans)) for at, spans in walls]
    walls = [wall for wall in walls if len(wall[1]) <= _BREAKS]
    return sorted(sorted(walls, key=lambda wall: -length(wall[1]))[:_WALLS])


def drawn(spans, low, high, share):
    inside = [(max(low, a), min(high, b)) for a, b in spans if min(high, b) > max(low, a)]
    return length(merge(inside)) >= share * (high - low)


def walled(walls, wall, outward, low, high, covers):
    """Tell whether lines run along a wall, except where a connector overhangs it or ink breaks at a land."""
    at, spans = wall
    if not drawn(spans, low, high, 0.1 if covers else 0.25):
        return False
    past = [span for other, line in walls if 0 < outward * (other - at) < _OVERHANG for span in line]
    if covers is None:
        return drawn(spans + past, low, high, 0.6)
    lands = [(a - _CLEARANCE, b + _CLEARANCE) for start, end, a, b in covers if start < at < end]
    return drawn(spans + past + lands, low, high, 0.9)


def frames(walls, covers):
    columns, rows = walls
    aside, across = covers or (None, None)
    for left, right in combinations(columns, 2):
        for top, bottom in combinations(rows, 2):
            x, y, right_edge, bottom_edge = box = left[0], top[0], right[0], bottom[0]
            if min(right_edge - x, bottom_edge - y) < _SMALLEST:
                continue
            level = all(
                walled(rows, wall, sign, x, right_edge, across) for wall, sign in ((top, -1), (bottom, 1))
            )
            if level and all(
                walled(columns, wall, sign, y, bottom_edge, aside) for wall, sign in ((left, -1), (right, 1))
            ):
                yield box


def crossed(pad, box):
    """Return the wall that a land runs out past, "covered", or None for a land that no edge contact fits."""
    past = [
        sign * (pad[i] - wall) + pad[i + 2] / 2
        for i in (0, 1)
        for sign, wall in ((-1, box[i]), (1, box[i + 2]))
    ]
    outside = [i for i, reach in enumerate(past) if reach > 0.01]
    if not outside:
        return "covered"
    wall = outside[0]
    if len(outside) == 1 and _TOE <= past[wall] <= pad[2 + wall // 2] - _TOE:
        return wall


def castellated(pads, found):
    contacts = {(wall, round(p[1 - wall // 2], 2)) for p, wall in zip(pads, found) if wall != "covered"}
    counts = Counter(wall for wall, _ in contacts)
    return sum(counts.values()) >= _CONTACTS and sum(count >= _ROW for count in counts.values()) >= 2


def contact_pitch(pads, found):
    """Return the axis that the fullest row of edge contacts runs along and their pitch."""
    contacts = [{round(p[1 - side // 2], 2) for p, wall in zip(pads, found) if wall == side} for side in range(4)]
    side = max(range(4), key=lambda wall: len(contacts[wall]))
    along, row = 1 - side // 2, sorted(contacts[side])
    return along, round(median(b - a for a, b in zip(row, row[1:])), 5)


def flat(lands, found, pitch):
    """Tell whether no edge contact has a hole for the post of a header, which would lift the module."""
    contacts = {land["number"] for land, wall in zip(lands, found) if wall != "covered"}
    return not any(
        land["drill"] >= _POST * pitch and (wall != "covered" or land["number"] in contacts)
        for land, wall in zip(lands, found)
    )


def second_row(part, pads, box, found, pitch):
    """Tell whether a row well inside the board has the pitch and the land size of its edge contacts."""
    sizes = {(p[2 + wall // 2], p[3 - wall // 2]) for p, wall in zip(pads, found) if wall != "covered"}
    for axis in (0, 1):
        ranks = {}
        for p, land, wall in zip(pads, part["pads"], found):
            # Contacts can also end level with the edge.
            depth = min(p[axis] - box[axis], box[axis + 2] - p[axis]) - p[axis + 2] / 2
            alike = any(abs(p[axis + 2] - a) + abs(p[3 - axis] - b) < _TOE for a, b in sizes)
            if wall == "covered" and depth > pitch and alike and not land["drill"]:
                ranks.setdefault(round(p[axis], 1), {})[land["number"]] = p[1 - axis]
        for rank in map(sorted, map(dict.values, ranks.values())):
            if sum(abs(b - a - pitch) < _TOE for a, b in zip(rank, rank[1:])) >= _ROW - 1:
                return True
    return False


def shared(part, found):
    """Tell whether lands under the board repeat edge contacts, as the row of a shorter module does."""
    contacts = {land["number"] for land, wall in zip(part["pads"], found) if wall != "covered"}
    repeated = {
        land["number"]
        for land, wall in zip(part["pads"], found)
        if wall == "covered" and not land["drill"] and land["number"] in contacts
    }
    return len(repeated) >= _ROW


def names_longer(part):
    """Tell whether the value settles a footprint for both ESP32 bodies. The WROVER is the longer one."""
    value, item = part["value"].lower(), part["package"].rpartition(":")[2]
    return "wroom" not in value and "wrover" in words_of(value) & words_of(item)


def dividers(walls, pads, box, found):
    """Return the axis, side and depth of each end that a drawn line parts from the contacts."""
    ends = [
        [p[axis] + sign * p[axis + 2] / 2 for p, wall in zip(pads, found) if wall != "covered" for sign in (-1, 1)]
        for axis in (0, 1)
    ]
    return [
        (axis, 1, at - box[axis]) if at < min(ends[axis]) else (axis, -1, box[axis + 2] - at)
        for axis in (0, 1)
        for at, spans in walls[axis]
        if box[axis] + 1 < at < box[axis + 2] - 1
        and not min(ends[axis]) <= at <= max(ends[axis])
        and drawn(spans, box[1 - axis], box[3 - axis], 0.9)
    ]


def board(walls, pads, covers, clearance):
    """Return the drawn board and the wall of each land, or None when frames disagree about any land."""
    fitting = []
    for frame in frames(walls, covers):
        box = frame
        if clearance:
            box = (*map(max, frame[:2], clearance[:2]), *map(min, frame[2:], clearance[2:]))
        cut = [abs(a - b) for a, b in zip(box, frame) if abs(a - b) > 0.01]
        # One wall drawn a little off is a slip. More of them mean that the frame is another part.
        cleared = len(cut) > 1 or any(depth > _SLACK for depth in cut)
        found = None if cleared else [crossed(p, box) for p in pads]
        if found and None not in found:
            fitting.append((box, found))
    if not fitting:
        return None
    box, found = max(fitting, key=lambda item: (item[0][2] - item[0][0]) * (item[0][3] - item[0][1]))
    used = {wall // 2 + wall % 2 * 2 for wall in found if wall != "covered"}
    for other, walls_found in fitting:
        if walls_found != found or any(abs(other[i] - box[i]) > _AGREES for i in used):
            return None
    return (box, found) if castellated(pads, found) else None


def castellated_module(part, pads, fab, silk, clearance):
    if not _CONTACTS <= len(pads) <= _LANDS or not names_module(part["package"]):
        return None

    lines = fab or silk
    walls = [straight(lines, axis) for axis in (0, 1)]
    covers = None
    if not fab:
        spans = [[(p[i] - p[i + 2] / 2, p[i] + p[i + 2] / 2) for p in pads] for i in (0, 1)]
        covers = [[(*a, *b) for a, b in zip(spans[i], spans[1 - i])] for i in (0, 1)]

    result = board(walls, pads, covers, clearance)
    if not result:
        return None
    box, found = result
    along, pitch = contact_pitch(pads, found)
    if pitch < _PITCH or not flat(part["pads"], found, pitch):
        return None
    doubled = shared(part, found) or second_row(part, pads, box, found, pitch)
    if doubled and not names_longer(part):
        return None

    parted = dividers(walls, pads, box, found)
    if len(parted) > 1:
        return None

    axis, opening, depth = parted[0] if parted else (along, 1, 0)
    return fit(
        "module",
        "castellated-frame" if fab else "castellated-ink",
        box,
        axis=axis,
        opening=opening,
        pitch=pitch,
        antenna=round(depth, 5),
        depth=_CANNED if parted else _LAMINATE,
        solderIds=[land["id"] for land in part["pads"] if not land["drill"]],
    )


def pin_rows(pads):
    """Return the axis across the rows and one or two full rows of pins as (place, first, last)."""
    for axis in (0, 1):
        ranks = []
        for p in sorted(pads, key=lambda p: p[axis]):
            if not ranks or p[axis] - ranks[-1][0] > _STRAY:
                ranks.append((p[axis], []))
            ranks[-1][1].append(p[1 - axis])
        rows = []
        for at, places in ranks:
            places.sort()
            level = all(abs(b - a - _PIN_PITCH) <= _STRAY for a, b in zip(places, places[1:]))
            if len(places) >= _PINS and level:
                rows.append((at, places))
        # A few pins beside the rows can serve a debugger or an antenna.
        spare = len(pads) - sum(len(places) for _, places in rows)
        shortest = min((len(places) for _, places in rows), default=0)
        enough = shortest >= (_PINS if len(rows) == 1 else _PAIRED_PINS)
        if len(rows) in (1, 2) and enough and 3 * spare <= shortest:
            return axis, [(at, places[0], places[-1]) for at, places in rows]
    return None


def whole(walls, box):
    """Tell whether one line runs along each side of a box. Lines of two drawings can also seem to meet in one."""
    return all(
        any(at == box[i] and drawn(spans, box[1 - i % 2], box[3 - i % 2], 0.9) for at, spans in walls[i % 2])
        for i in range(4)
    )


def explained(box, axis, rows):
    """Tell whether each row of pins runs along its own wall of a drawn board."""
    first, last = rows[0][0] - box[axis], box[axis + 2] - rows[-1][0]
    if len(rows) == 2:
        return max(first, last) <= _PIN_PITCH + _STRAY and abs(first - last) <= _UNEVEN
    _, low, high = rows[0]
    middle = (low + high - box[1 - axis] - box[3 - axis]) / 2
    return min(first, last) <= _PIN_PITCH + _STRAY and abs(middle) <= _PIN_PITCH / 2


def takes_header(part):
    return all(land["drill"] >= _POST * _PIN_PITCH and not land.get("slot") for land in part["pads"])


def on_pins(part):
    """Tell whether a named module has a row of holes for header pins and no others, so it cannot lie flat."""
    return takes_header(part) and len(part["pads"]) >= _PINS and names_raised(part["package"])


def raised_module(pads, lands, lines, blocked):
    """Fit a board that stands on header pins. It rests on nothing beneath it, so neighbours do not rule it out."""
    found = pin_rows(pads) if len(pads) <= _LANDS else None
    if not found:
        return None
    axis, rows = found

    walls = [straight(lines, i) for i in (0, 1)]
    boxes = []
    for box in frames(walls, None):
        reach = [
            min(p[i] - box[i] for i in (0, 1)) >= land["drill"] / 2
            and min(box[i + 2] - p[i] for i in (0, 1)) >= land["drill"] / 2
            for p, land in zip(pads, lands)
        ]
        if all(reach):
            boxes.append(box)
        elif any(reach) and whole(walls, box):
            return None
    if not boxes:
        return None
    box = max(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    if box[axis + 2] - box[axis] <= _INLINE + _AGREES or not explained(box, axis, rows):
        return None

    # Outlines that leave a contact of another part between them disagree about what lies under the board.
    for other in boxes:
        for i, wall in enumerate(box):
            strip = list(box)
            strip[i % 2], strip[i % 2 + 2] = sorted((wall, other[i]))
            between = fit("module", "raised-board", strip) if abs(wall - other[i]) > _AGREES else None
            # Outlines closer together than the narrowest body agree well enough.
            if between and blocked(between):
                return None

    return fit(
        "module",
        "raised-board",
        box,
        axis=axis,
        pitch=_PIN_PITCH,
        depth=_LAMINATE,
        rise=_STACK,
    )


def valued_board(part, pads, lines, blocked):
    """Fit a raised board whose value names it. The fabrication layer can show its header alone, so all lines count."""
    if pads and takes_header(part) and states_board(part["value"], part["package"]):
        return raised_module(pads, part["pads"], lines, blocked)


# Boards that go by a name of their own, with the pins in each row, the space between the rows and the width and length
# in millimetres. The first pin is half a pitch from one end. From SparkFun's board file and Pololu's drawing:
# https://github.com/sparkfun/Pro_Micro/blob/main/Hardware/v13/SparkFun_Pro_Micro.brd
# https://www.pololu.com/file/0J1075/drv8825-stepper-motor-driver-carrier-high-current-dimension-diagram.pdf
_KNOWN = (
    (re.compile(r"(?:(?:sparkfun|arduino)[-_ ]?)?pro[-_ ]?micro"), 12, 15.24, 17.78, 33.02),
    (re.compile(r"pololu[-_ ](?:a4988|drv8825|breakout-16_15\.2x20\.3mm)"), 8, 12.7, 15.24, 20.32),
)
# Pololu's own tolerance for the edge of a board.
_KNOWN_OFF = 0.3
# The square post of a header. KiCad's own footprint for the carriers has holes too narrow for its corners.
_KNOWN_POST = 0.64
# Words for the connector alone, as in the generic symbol Conn_02x12, show that the board may be left out.
SOCKET_WORDS = re.compile(
    r"(?<![a-z])(?:pin)?(?:sockets?|socketed|headers?|strips?|females?|receptacles?)(?![a-z])"
    r"|mill[-_ ]?max|(?<![a-z])conn(?:ector)?[-_ ]?\d|generic connector"
)


def known_board(part, pads, lines, words, models):
    """Fit a well-known board on pins, if its pins and an outline drawn around them are those of the maker.

    The words are all that the footprint says about itself. The models are the files of all its models, also hidden ones.
    """
    name = part["package"].rpartition(":")[2].lower()
    known = next((sizes for title, *sizes in _KNOWN if title.fullmatch(name)), None)
    files = [re.split(r"[\\/]", file)[-1] for file in models]
    if not known or any(SOCKET_WORDS.search(text.lower()) for text in (*words, *files)):
        return None
    count, spacing, across, along = known
    lands = part["pads"]
    if len({land["number"] for land in lands if land["number"]}) != len(lands) or len(lands) != 2 * count:
        return None
    if any(land["drill"] < _KNOWN_POST or land.get("slot") for land in lands):
        return None
    found = pin_rows(pads)
    if not found or len(found[1]) != 2:
        return None
    axis, ((left, low, high), (right, *_)) = found
    if abs(right - left - spacing) > _STRAY:
        return None
    side, near = (left + right - across) / 2, _PIN_PITCH / 2
    places = [(side, start, side + across, start + along) for start in (low - near, high + near - along)]
    outlines = list(frames([straight(lines, i) for i in (0, 1)], None))
    for place in ((p[1], p[0], p[3], p[2]) if axis else p for p in places):
        if any(all(abs(a - b) <= _KNOWN_OFF for a, b in zip(place, box)) for box in outlines):
            return fit("module", "raised-board", place, axis=axis, pitch=_PIN_PITCH, depth=_LAMINATE, rise=_STACK)
    return None


def stands(part):
    """Tell whether a part is an upright header or socket whose drilled pins another board can plug into."""
    case = part.get("fit") or {}
    upright = part["mounted"] and not part["models"] and case.get("evidence") == "vertical-grid"
    return upright and abs(case["pitch"] - _PIN_PITCH) <= _STRAY and all(land["drill"] for land in part["pads"])


def names_board(text, paired=False):
    """Tell whether a text only names a board or display. Between two rows the make of a board is enough."""
    if len(text) > _LONGEST_NAME or not text.isascii():
        return False
    # Any other mark stays in its word and makes it unknown, because it can change the meaning, as in LCD+ or ~{LCD}.
    words = set(re.split(r"[-_.\s]+", text.strip().lower()))
    makes = {word for word in words if word in _MAKES or _KIT.fullmatch(word) or _MODULE.fullmatch(word)}
    known = _NOUNS | _ADJECTIVES | makes
    named = words & _NOUNS or paired and makes
    return bool(named) and all(word in known or _DESIGNATION.fullmatch(word) for word in words)


def pieces(text):
    return set(re.findall(r"[a-z]+|\d+", text.lower()))


def distinct(text):
    """Return what sets the name of a board apart: its make or its chip, or else the kind of board."""
    words = words_of(text)
    return {w for w in words - _NOUNS - _ADJECTIVES if not re.match(r"\d", w)} - {""} or words & _NOUNS


def named_by(text, names):
    """Return the parts whose own names hold a distinct word of a text, as ESP32-WROOM-32 holds that of ESP32 BOARD."""
    words = [pieces(word) for word in distinct(text)]
    return {part for part, own in names.items() if any(word <= own for word in words)}


def turned(points, angle):
    return [tuple(local(x, y, angle).values()) for x, y in points]


def corners(place):
    """Return the corners of a box on the board. A place is an angle and a box in a frame at that angle."""
    angle, box = place
    return turned([(box[i], box[j]) for i in (0, 2) for j in (1, 3)], -angle)


def body_place(part):
    x, y = turned([(part["x"], part["y"])], part["angle"])[0]
    case = part["fit"]
    x, y, u, v = x + case["offsetX"], y + case["offset"], case["width"] / 2, case["height"] / 2
    return part["angle"], (x - u, y - v, x + u, y + v)


def sketched(piece):
    """Return the angle and the box of joined strokes that are one plain rectangle, or None."""
    if any(len(ends) != 2 for ends in piece.values()):
        return None
    strokes = [(a, b) for a in piece for b in piece[a]]
    a, b = max(strokes, key=lambda ends: dist(*ends))
    angle = -degrees(atan2(b[1] - a[1], b[0] - a[0])) % 90
    places = dict(zip(piece, turned(piece, angle)))
    box = limits(places.values())
    on_wall = all(
        any(max(abs(places[p][i % 2] - box[i]) for p in ends) <= _CROOKED for i in range(4)) for ends in strokes
    )
    return (angle, box) if on_wall and min(box[2] - box[0], box[3] - box[1]) >= _SMALLEST else None


def held(box, angle, headers):
    """Return the headers inside a drawn board with the extent of their pins, or None if one is only partly inside."""
    inside = []
    for part, back in headers:
        pins = turned([(land["x"], land["y"]) for land in part["pads"]], angle)
        reach = [
            min(x - box[0], box[2] - x, y - box[1], box[3] - y) >= land["drill"] / 2
            for (x, y), land in zip(pins, part["pads"])
        ]
        if all(reach):
            inside.append((part, back, limits(pins)))
        elif any(reach):
            return None
    return inside


def carries(box, inside, titled):
    """Tell whether a drawn board stands on the headers inside it: a named facing pair, or one that names the board."""
    if len(inside) not in (1, 2) or len({back for _, back, _ in inside}) > 1:
        return False
    spans = [span for *_, span in inside]
    # The axis across the rows. A header that is turned against the board is wider than its rows.
    axis = 0 if spans[0][2] - spans[0][0] < spans[0][3] - spans[0][1] else 1
    if any(
        abs(span[axis + 2] - span[axis] - (part["fit"]["rows"] - 1) * _PIN_PITCH) > _STRAY
        for part, _, span in inside
    ):
        return False
    first, last = min(spans, key=lambda s: s[axis]), max(spans, key=lambda s: s[axis])
    gaps = first[axis] - box[axis], box[axis + 2] - last[axis + 2]
    pins = [len(part["pads"]) // part["fit"]["rows"] for part, *_ in inside]
    if len(inside) == 1:
        named = names_board(inside[0][0]["value"]) and pins[0] >= _PLUGGED_PINS
        middle = (first[1 - axis] + first[3 - axis] - box[1 - axis] - box[3 - axis]) / 2
        wide = box[axis + 2] - box[axis] > _INLINE + _AGREES
        return named and wide and min(gaps) < _BESIDE and abs(middle) <= _PIN_PITCH / 2
    one, other = (part["value"] for part, *_ in inside)
    level = max(abs(first[i] - last[i]) for i in (1 - axis, 3 - axis)) <= _PIN_PITCH / 2
    apart = last[axis] - first[axis + 2] > _INLINE
    return titled and one == other and level and apart and max(gaps) < _BESIDE and min(pins) >= _PAIRED_PINS


def away(point, a, b):
    """Measure how far a point lies from a stroke."""
    (x, y), (u, v), (s, t) = point, a, b
    span = (s - u) ** 2 + (t - v) ** 2
    share = max(0, min(1, ((x - u) * (s - u) + (y - v) * (t - v)) / span)) if span else 0
    return hypot(x - u - share * (s - u), y - v - share * (t - v))


def beyond_or_along(box, angle, edges):
    """Tell whether a drawing leaves the main board, or follows its edge or a cut-out all the way around."""
    rings = [turned([(p["x"], p["y"]) for p in ring], angle) for ring in edges]
    x, y, right, bottom = limits([p for ring in rings for p in ring])
    if min(box[0] - x, box[1] - y, right - box[2], bottom - box[3]) < -_CROOKED:
        return True
    # The rest of the edge is too far away to matter.
    x, y, right, bottom = box[0] - _FRAME, box[1] - _FRAME, box[2] + _FRAME, box[3] + _FRAME
    strokes = [
        (a, b)
        for ring in rings
        for a, b in zip(ring, ring[1:] + ring[:1])
        if max(a[0], b[0]) > x and min(a[0], b[0]) < right and max(a[1], b[1]) > y and min(a[1], b[1]) < bottom
    ]
    if not strokes:
        return False
    u, v = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    middles = (box[0], v), (u, box[1]), (box[2], v), (u, box[3])
    margins = [min(away(p, *ends) for ends in strokes) for p in middles]
    return max(margins) < _FRAME and max(margins) - min(margins) < _BESIDE


def in_panel(box, places, edges):
    """Tell whether equal drawings side by side fill most of the main board, as the boards of a panel do."""

    def size(box):
        return sorted((box[2] - box[0], box[3] - box[1]))

    def alike(one, other):
        return max(abs(a - b) for a, b in zip(one, other)) <= _AGREES

    cells = []
    for _, other in places:
        # The same drawing can lie on two layers.
        if alike(size(other), size(box)) and not any(alike(other, cell) for cell in cells):
            cells.append(other)
    x, y, right, bottom = limits([(p["x"], p["y"]) for ring in edges for p in ring])
    short, long = size(box)
    return len(cells) > 1 and len(cells) * short * long > (right - x) * (bottom - y) / 2


def collide(one, other):
    """Tell whether two places on the board share more than a wall."""
    for angle, _ in (one, other):
        (x, y, u, v), (s, t, p, q) = (limits(turned(corners(place), angle)) for place in (one, other))
        if min(u, p) - max(x, s) <= _AGREES or min(v, q) - max(y, t) <= _AGREES:
            return False
    return True


def beneath(parts, behind):
    """Return the corners of all pads that a wall must clear, and of all pads and bodies that no board may cover.

    A board may cover an upright header, because the pins settle that. Of any other part nobody knows it.
    The joints of a part on the other face show here too, but nothing of it stands in the way.
    """

    def rims_of(lands):
        rims = ([(p["x"], p["y"]) for ring in land["outline"] for p in ring] for land in lands)
        return [rim for rim in rims if rim]

    pads, others = [], []
    for part in behind:
        if part["mounted"]:
            pads += rims_of(land for land in part["pads"] if land["drill"])
    for part in parts:
        if part["mounted"]:
            rims = rims_of(part["pads"])
            pads += rims
            if not stands(part):
                others += rims + ([corners(body_place(part))] if part.get("fit") else [])
    return [[(limits(rim), rim) for rim in rims] for rims in (pads, others)]


def cleared(place, inside, found, titled):
    """Move each wall that crosses a pad inwards past it, because a drawn wall is only roughly right.

    Return None if the board cannot clear the pads, or if it then still covers another part.
    """
    angle, box = place
    # Turn only what can lie under the board.
    x, y, u, v = limits(corners(place))
    lands, others = (
        [limits(turned(rim, angle)) for (a, b, c, d), rim in rims if c > x and a < u and d > y and b < v]
        for rims in found
    )
    least = limits([p for part, *_ in inside for p in turned(corners(body_place(part)), angle)])
    least = [pick(a, b) for pick, a, b in zip((max, max, min, min), box, least)]
    walls = list(box)
    for _ in range(_MOVES):
        moves = []
        for a, b, c, d in lands:
            if min(c, walls[2]) > max(a, walls[0]) and min(d, walls[3]) > max(b, walls[1]):
                past = [(c - walls[0], 0, c)] if a < walls[0] else []
                past += [(d - walls[1], 1, d)] if b < walls[1] else []
                past += [(walls[2] - a, 2, a)] if c > walls[2] else []
                past += [(walls[3] - b, 3, b)] if d > walls[3] else []
                if past:
                    moves.append((len(past), min(past)))
        if not moves:
            covers = any(
                min(c, walls[2]) - max(a, walls[0]) > _AGREES and min(d, walls[3]) - max(b, walls[1]) > _AGREES
                for a, b, c, d in others
            )
            return (angle, tuple(walls)) if not covers and carries(walls, inside, titled) else None
        # A pad at a corner can be cleared by either wall, so settle the others first.
        _, (_, wall, at) = min(moves)
        walls[wall] = at
        if abs(at - box[wall]) > _MOVE or (at > least[wall] if wall < 2 else at < least[wall]):
            return None
    return None


def settled(boards):
    """Return one outline for each place, whatever the order they are drawn in.

    Two boards cannot fill one place, and the drawing does not say which of them is fitted. So outlines that differ
    leave none, and neither does an outline that agrees with one of those.
    """
    rivals, twins = set(), {i: {i} for i in range(len(boards))}
    for (i, one), (j, other) in combinations(enumerate(boards), 2):
        if one[1] != other[1] or not collide(one[2], other[2]):
            continue
        if all(min(dist(p, q) for q in corners(other[2])) <= _AGREES for p in corners(one[2])):
            twins[i].add(j)
            twins[j].add(i)
        else:
            rivals |= {i, j}
    return [boards[i] for i, alike in twins.items() if min(alike) == i and not alike & rivals]


def plugged_boards(layers, edges, faces, titles, files):
    """Return the headers that carry a board drawn on a user layer, each with its new fit.

    The first header of a board shows it and stays below as its seat, because its plastic still covers its contacts.
    A title is a place, a side and the text that names a board. Its side is None on a layer of both faces.
    The files are the paths of the 3D models of a part, by its identity.
    """
    headers = [(part, back) for back, parts in enumerate(faces) for part in parts if stands(part)]
    strokes = sum(len(line) - 1 for lines in layers for line in lines)
    if not headers or max(strokes, sum(map(len, edges))) > _STROKES:
        return []
    titles = titles if len(titles) <= _TITLES else []
    places = sorted(found for lines in layers for piece in linked(lines) if (found := sketched(piece)))
    if len(places) > _SKETCHES:
        return []

    names = {}
    for part in (part for parts in faces for part in parts if part["mounted"]):
        models = (re.split(r"[/\\]", path)[-1] for path in files.get(id(part), ()))
        names[id(part)] = pieces(" ".join((part["value"], part["package"].rpartition(":")[2], *models)))
    values = {part["value"] for part, _ in headers if names_board(part["value"], paired=True)}
    owners = {text: named_by(text, names) for text in values | {text for *_, text in titles}}

    boards = []
    for angle, box in places:
        inside = held(box, angle, headers)
        if not inside:
            continue
        back = inside[0][1]
        seen = [title for title in titles if title[1] in (None, back)]
        spots = turned([spot for spot, *_ in seen], angle)
        within = {text for (x, y), (*_, text) in zip(spots, seen) if box[0] < x < box[2] and box[1] < y < box[3]}
        # A text that another part goes by names that part. So the value of a header outside never counts.
        carriers = {id(part) for part, *_ in inside}
        titled = any(owners[text] <= carriers for text in within | values)
        if not carries(box, inside, titled):
            continue
        if beyond_or_along(box, angle, edges) or in_panel(box, places, edges):
            continue
        # The one with the shorter and lower name shows the board. A blank name cannot point to it.
        inside.sort(key=lambda item: (not item[0]["reference"], len(item[0]["reference"]), item[0]["reference"]))
        boards.append((inside, back, (angle, box), titled))

    found = [beneath(parts, faces[1 - back]) if boards else [] for back, parts in enumerate(faces)]
    result = []
    for inside, back, place, titled in settled(boards):
        place = cleared(place, inside, found[back], titled)
        if not place:
            continue
        part, *mates = [part for part, *_ in inside]
        seat = part["fit"]
        outline = limits(turned([(x - part["x"], y - part["y"]) for x, y in corners(place)], part["angle"]))
        case = fit("module", "raised-board", outline, axis=seat["axis"], pitch=_PIN_PITCH, depth=_LAMINATE)
        result.append((part, dict(case, rise=_STACK, seat=seat)))
        # A shared name does not point to the one that shows the board. A blank one comes last, so it is shared too.
        result += [
            (mate, dict(mate["fit"], mate=part["reference"]))
            for mate in mates
            if part["reference"] != mate["reference"]
        ]
    return result
