"""Fit a module soldered flat by its castellated edge to its drawn board (millimetres, Y down)."""

from collections import Counter
from itertools import combinations
import re
from statistics import median

from land_patterns import fit

_MODULE = re.compile(r"modules?|castellat(?:ed|ions?)|wroom|wrover|esp(?:32(?:[chps]\d{1,2})?|8266)|pico|xiao|xbee")
_OTHER = {
    *("connector", "conn", "socket", "header", "holder", "adapter", "slot", "cage", "card", "jack"),
    *("terminal", "molex", "jst", "switch", "button", "encoder", "relay", "display", "lcd", "oled", "tft"),
}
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


def words_of(text):
    return set(re.split(r"[^a-z0-9]+", text.lower()))


def names_module(name):
    words = words_of(name.rpartition(":")[2])
    return any(map(_MODULE.fullmatch, words)) and not {word.removesuffix("s") for word in words} & _OTHER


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
    side = Counter(wall for wall in found if wall != "covered").most_common(1)[0][0]
    along = 1 - side // 2
    row = sorted({round(p[along], 2) for p, wall in zip(pads, found) if wall == side})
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
