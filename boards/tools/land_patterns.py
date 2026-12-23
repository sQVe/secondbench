"""Fit packages to rows of local lands represented by (x, y, width, height)."""

from collections import Counter
from math import hypot
import re
from statistics import median


def fit(kind, evidence, box, **extra):
    x, y, right, bottom = box
    if min(right - x, bottom - y) < 0.1:
        return None
    return dict(
        kind=kind,
        evidence=evidence,
        width=round(right - x, 5),
        height=round(bottom - y, 5),
        offsetX=round((x + right) / 2, 5),
        offset=round((y + bottom) / 2, 5),
        **extra,
    )


def transpose(box):
    x, y, a, b = box
    return y, x, b, a


def group_rows(pads, across):
    along = 1 - across
    groups = {}
    for p in pads:
        groups.setdefault(round(p[across], 2), []).append(p)
    if len(groups) != 2:
        return None
    a, b = [sorted(group, key=lambda p: p[along]) for _, group in sorted(groups.items())]
    return a, b


def rows(pads, across):
    pair = group_rows(pads, across)
    if not pair:
        return None
    along = 1 - across
    a, b = pair
    gaps = [q[along] - p[along] for group in pair for p, q in zip(group, group[1:])]
    if not gaps or min(gaps) <= 0:
        return None
    pitch = median(gaps)
    # A missing pin can leave one double-pitch gap in a staggered package.
    if any(abs(gap / pitch - 1) > 0.1 and abs(gap / pitch - 2) > 0.1 for gap in gaps):
        return None
    return a, b, round(pitch, 5)


def lead_rows(pads, fab, connector):
    for axis in (0, 1):
        pair = rows(pads, axis)
        if not pair:
            continue
        a, b, pitch = pair
        if min(len(a), len(b)) < 2:
            continue
        along = 1 - axis
        start, end = a[0][axis], b[0][axis]
        left = start + median(p[axis + 2] for p in a) * 0.4
        right = end - median(p[axis + 2] for p in b) * 0.4
        low = min(p[along] for p in pads) - pitch / 2
        high = max(p[along] for p in pads) + pitch / 2
        if right - left < 0.2 or (not connector and end - start < pitch):
            continue
        box = (low, left, high, right) if axis else (left, low, right, high)
        kind = "socket" if connector else "chip"
        if fab:
            x, y, xmax, ymax = fab
            if connector:
                # The socket drawing can include the solder tails.
                box = (x, left, xmax, right) if axis else (left, y, right, ymax)
            elif start < fab[axis] < fab[axis + 2] < end:
                box = fab
        return fit(kind, "opposing-rows", box, axis=axis, pitch=pitch)


def perimeter(pads, box):
    edges = [[], [], [], []]
    for pad in pads:
        outside = [i for i in range(2) if not box[i] <= pad[i] <= box[i + 2]]
        if len(outside) != 1:
            return None
        axis = outside[0]
        if pad[axis + 2] <= pad[3 - axis]:
            return None
        edge = axis + (2 if pad[axis] > box[axis + 2] else 0)
        edges[edge].append(pad)
    if min(map(len, edges)) < 3:
        return None
    pitches = []
    for axis in (0, 1):
        a, b = edges[axis], edges[axis + 2]
        pair = rows(a + b, axis)
        if not pair or len(a) != len(b):
            return None
        for p, q in zip(*pair[:2]):
            if abs(p[1 - axis] - q[1 - axis]) > 0.01:
                return None
        pitches.append(pair[2])
    if abs(pitches[0] - pitches[1]) <= 0.01:
        return fit("chip", "perimeter-rows", box, pitch=pitches[0])


def module_envelope(pads):
    # Alternate footprints can share a thermal land. The opposing rows bound only
    # the occupied centre, not the antenna or the fitted variant's full outline.
    for axis in (0, 1):
        lo, hi = min(p[axis] for p in pads), max(p[axis] for p in pads)
        outer = [p for p in pads if p[axis] in (lo, hi)]
        pair = rows(outer, axis)
        if not pair or len(pair[0]) < 6 or len(pair[0]) != len(pair[1]):
            continue
        along = 1 - axis
        if any(abs(a[along] - b[along]) > 0.01 for a, b in zip(*pair[:2])):
            continue
        start, end = pair[0][0][along], pair[0][-1][along]
        inner = [p for p in pads if lo < p[axis] < hi and start < p[along] < end]
        if not any(min(p[2:]) > pair[2] for p in inner):
            continue
        middle = (start + end) / 2
        for v, count in Counter(p[along] for p in inner).items():
            if count >= 4:
                if v < middle:
                    start = max(start, v)
                else:
                    end = min(end, v)
        box = (start, lo, end, hi) if axis else (lo, start, hi, end)
        return fit("neutral", "module-rows", box)


def angled_connector(name, pads, fab):
    family = re.search(r"(?:^|:)pin(header|socket).*horizontal", name)
    if not family:
        return None
    size = re.search(r"_([12])x(\d{1,3})(?:_p(\d{1,2}(?:\.\d+)?)mm)?(?=_)", name)
    for axis, (u, v) in enumerate((("x", "y"), ("y", "x"))):
        pair = rows(pads, axis)
        single = len({p[axis] for p in pads}) == 1
        if single and len(pads) >= 2 and re.search(r"_1x\d+_", name):
            a = b = sorted(pads, key=lambda p: p[1 - axis])
            gaps = [q[1 - axis] - p[1 - axis] for p, q in zip(a, a[1:])]
            pitch = round(median(gaps), 5)
            if not 0.5 <= pitch <= 5.08 or any(abs(gap - pitch) > 0.025 for gap in gaps):
                continue
        elif pair:
            a, b, pitch = pair
            if len(a) < 2 or len(a) != len(b) or abs(b[0][axis] - a[0][axis] - pitch) > 0.05:
                continue
        else:
            continue
        if any(abs(q[1 - axis] - p[1 - axis]) > 0.01 for p, q in zip(a, b)):
            continue
        if size and (int(size[1]), int(size[2])) != (1 if single else 2, len(a)):
            continue
        if size and size[3] and abs(float(size[3]) - pitch) > 0.025:
            continue
        lo = a[0][1 - axis] - pitch / 2
        hi = a[-1][1 - axis] + pitch / 2
        # A pin-one bevel can shorten one long wall by up to half a pitch.
        walls = sorted(
            {
                p[u]
                for p, q in (line for line in fab if len(line) == 2)
                if p[u] == q[u]
                and abs(p[v] - q[v]) >= hi - lo - pitch / 2
                and min(p[v], q[v]) >= lo - 0.01
                and max(p[v], q[v]) <= hi + 0.01
            }
        )
        if len(walls) != 2 or not (walls[1] < a[0][axis] or walls[0] > b[0][axis]):
            continue
        if not any(
            len(line) == 2 and sorted(p[u] for p in line) == walls and line[0][v] == line[1][v]
            for line in fab
        ):
            continue
        start, end = walls
        box = (lo, start, hi, end) if axis else (start, lo, end, hi)
        result = fit(
            family[1], "bent-rows", box, axis=axis, pitch=pitch, opening=1 if start > b[0][axis] else -1
        )
        if result and single:
            result["depth"] = pitch
        return result


def shield(pads, lands, fab, drawing=None):
    """Return a shell that ends at `fab`. A drawing that adds its leads can reach further to the contacts."""
    drawing = drawing or fab
    if not fab:
        return None
    tabs, signals = [], []
    for p, land in zip(pads, lands):
        if land.get("slot") or re.fullmatch(r"0|sh(?:ield)?\d*|mp\d*|s\d+|tab\d*", land["number"], re.I):
            if land["drill"]:
                tabs.append(p)
        elif land["number"]:
            signals.append(p)
    if len(tabs) not in (2, 4) or len(signals) < 4:
        return None
    for axis in (0, 1):
        along = 1 - axis
        low = min(p[along] for p in signals)
        high = max(p[along] for p in signals)
        left = sorted(t[axis] for t in tabs if t[along] < low)
        right = sorted(t[axis] for t in tabs if t[along] > high)
        if high - low < 1 or len(left) != len(right) or len(left) * 2 != len(tabs):
            continue
        if any(abs(a - b) > 0.05 for a, b in zip(left, right)):
            continue
        back = median(p[axis] for p in signals)
        if not all(fab[i] <= p[i] <= fab[i + 2] for p in tabs for i in (0, 1)):
            continue
        if not all(
            drawing[i] - p[i + 2] / 2 < p[i] < drawing[i + 2] + p[i + 2] / 2 for p in signals for i in (0, 1)
        ):
            continue
        center = (fab[axis] + fab[axis + 2]) / 2
        if abs(center - back) < (fab[axis + 2] - fab[axis]) / 4:
            continue
        return fit("socket", "shield-fab", fab, axis=axis, opening=1 if center > back else -1)


def thermal_via(land, hole):
    rings = land["outline"]
    if "slot" in hole or len(rings) != 1 or land.get("net") != hole.get("net"):
        return False
    # A drill must clear every wall of the copper, including chamfered corners.
    direction = 0
    ring = rings[0]
    for a, b in zip(ring, ring[1:] + ring[:1]):
        dx, dy = b["x"] - a["x"], b["y"] - a["y"]
        if not dx and not dy:
            continue
        cross = dx * (hole["y"] - a["y"]) - dy * (hole["x"] - a["x"])
        if direction * cross < 0 or abs(cross) <= hypot(dx, dy) * hole["drill"] / 2:
            return False
        direction = cross
    return direction != 0


def thermal_rows(pads, lands, fab):
    holes = [land for land in lands if land["drill"]]
    numbers = {hole["number"] for hole in holes}
    split = len(numbers) > 1
    owners, rows = [], []
    for p, land in zip(pads, lands):
        if not land["number"] or land["number"] not in numbers:
            rows.append(p)
        if land["drill"] or not land["number"] or land["number"] not in numbers:
            continue
        inside = all(fab[i] < p[i] - p[i + 2] / 2 and p[i] + p[i + 2] / 2 < fab[i + 2] for i in (0, 1))
        central = all(abs(p[i] - (fab[i] + fab[i + 2]) / 2) < p[i + 2] / 2 for i in (0, 1))
        if inside if split else central:
            owners.append(land)
        elif split:
            return None
        elif not inside:
            # A same-number land past the case can be a lead or a tab, so the rows must explain it.
            rows.append(p)
    if split and len(owners) != len(numbers):
        return None
    if all(any(o["number"] == h["number"] and thermal_via(o, h) for o in owners) for h in holes):
        return rows


def socket(pads):
    for axis in (0, 1):
        along = 1 - axis
        pair = group_rows(pads, axis)
        if not pair:
            continue
        tabs, signals = sorted(pair, key=len)
        if len(tabs) != 2 or len(signals) < 3:
            continue
        gaps = [q[along] - p[along] for p, q in zip(signals, signals[1:])]
        if min(gaps) <= 0 or max(gaps) > min(gaps) * 1.1:
            continue
        lo, hi = sorted(p[along] for p in tabs)
        if not lo < signals[0][along] < signals[-1][along] < hi:
            continue
        start, end = signals[0][axis], tabs[0][axis]
        sign = 1 if end > start else -1
        edges = sorted([start + sign * signals[0][axis + 2] * 0.35, end + sign * tabs[0][axis + 2] * 0.45])
        margin = min(tabs[0][along + 2] / 4, median(gaps) / 3)
        box = (
            (lo - margin, edges[0], hi + margin, edges[1])
            if axis
            else (edges[0], lo - margin, edges[1], hi + margin)
        )
        return fit("socket", "anchored-row", box, axis=axis, pitch=round(median(gaps), 5), opening=sign)


def module_rows(pads, lands, alternate):
    sides = []
    bottom = []
    thermal = []
    for p, d in zip(pads, lands):
        key = d["number"]
        if not re.fullmatch(r"[1-9]\d?", key):
            return None
        n = int(key)
        if n == 39:
            thermal.append((p, d))
        elif d["drill"] or n > 38:
            return None
        elif p[2] > p[3]:
            sides.append((n, p, d))
        else:
            bottom.append((n, p, d))
    if len(bottom) != 10 or len(sides) not in (28, 38):
        return None
    if len(sides) > 28 and not alternate:
        return None
    banks = {n: (p, d) for n, p, d in sides}
    cross = {n: (p, d) for n, p, d in bottom}
    if set(cross) != set(range(15, 25)) or len(banks) != len(sides):
        return None
    if set(banks) | set(cross) != set(range(1, 39)):
        return None
    if any(banks[n][1].get("net") != cross[n][1].get("net") for n in set(banks) & set(cross)):
        return None
    return banks, cross, thermal


def radio_module(part, pads):
    if not 38 <= len(pads) <= 80:
        return None
    # ESP32-WROOM-32E mechanical drawing, figure 10. Several modules share
    # a pinout but only the PCB antenna variant has this overhang.
    variant = r"(?:^|[:_])esp32[-_]wroom[-_]32[de]?(?:$|[-_])"
    value = part.get("value", "").lower()
    confirmed = bool(re.search(variant, value))
    if not confirmed and (value or not re.search(variant, part["package"].lower())):
        return None
    pin_one = next((p for p, d in zip(pads, part["pads"]) if d["number"] == "1"), None)
    if not pin_one or pin_one[2] == pin_one[3]:
        return None
    axis = int(pin_one[2] > pin_one[3])
    pattern = pads if axis else list(map(transpose, pads))
    rows = module_rows(pattern, part["pads"], confirmed)
    if not rows:
        return None
    banks, cross, thermal = rows
    x = (banks[1][0][0] + banks[38][0][0]) / 2
    sign = 1 if cross[15][0][1] > banks[1][0][1] else -1
    side = 1 if banks[1][0][0] < x else -1
    first = banks[1][0][1]
    end = first + sign * (13 * 1.27 + 1.5)
    for n, (p, _) in banks.items():
        direction = -1 if n <= 19 else 1
        if not 8.3 <= side * direction * (p[0] - x) <= 9.2 or abs(p[0] - x) + p[2] / 2 <= 9:
            return None
        if abs(p[1] - first - sign * (min(n, 39 - n) - 1) * 1.27) > 0.04 or p[3] >= 1.27:
            return None
    for n, (p, _) in cross.items():
        if abs(p[0] - x - side * (n - 19.5) * 1.27) > 0.05 or abs(p[1] - end) >= p[3] / 2 or p[2] >= 1.27:
            return None
    if any(abs(p[0] - x) > 5 or not 1 < sign * (p[1] - first) < 16 for p, _ in thermal):
        return None
    start = end - sign * 25.5
    solder = [d["id"] for _, d in (banks | cross).values()]
    solder.extend(d["id"] for _, d in thermal if not d["drill"])
    box = (x - 9, min(start, end), x + 9, max(start, end))
    return fit(
        "module",
        "castellated-rows",
        box if axis else transpose(box),
        axis=axis,
        opening=sign,
        pitch=1.27,
        depth=3.1,
        solderIds=solder,
    )


# HopeRF's radios with eight contacts at 2 mm on each of two walls, by the distance between those walls. The sizes are
# from HopeRF's datasheets: page 78 of RFM69HW V1.3 and of the RFM69 specification give 19.7 x 16 mm, page 122 of
# RFM95W V2.0 and page 120 of RFM95/96/97/98(W) give 16 x 16 mm. The RFM69CW and RFM69HCW are narrower and stay out.
_HOPERF = re.compile(r"(?<![a-z0-9])rfm(?:(69)h?|9[5-8x])w(?![a-z0-9])")
_HOPERF_LENGTH = 16


def hoperf_radio(part, pads):
    """Fit a HopeRF radio whose lands lie across the walls that its name promises."""
    item = part["package"].lower().rpartition(":")[2]
    found = {match[1] for match in _HOPERF.finditer(f"{item} {part.get('value', '').lower()}")}
    if len(found) != 1 or any(land["drill"] for land in part["pads"]):
        return None
    width = 19.7 if found.pop() else 16
    for axis in (0, 1):
        sides = group_rows(pads, axis)
        if not sides or len(sides[0]) != 8 or len(sides[1]) != 8:
            continue
        places = [sorted(p[1 - axis] for p in side) for side in sides]
        level = all(abs(p - places[0][0] - 2 * i) < 0.05 for row in places for i, p in enumerate(row))
        middle = (sides[0][0][axis] + sides[1][0][axis]) / 2
        across = all(abs(abs(p[axis] - middle) - width / 2) < p[axis + 2] / 2 for p in pads)
        if level and across:
            along = places[0][0] + 7
            box = (middle - width / 2, along - _HOPERF_LENGTH / 2, middle + width / 2, along + _HOPERF_LENGTH / 2)
            return fit(
                "module",
                "castellated-rows",
                box if axis == 0 else transpose(box),
                axis=1 - axis,
                opening=1,
                pitch=2,
                antenna=0,
                depth=0.8,
                solderIds=[land["id"] for land in part["pads"]],
            )
    return None


def exposed_land(pads, lands, body):
    if not body or len(pads) < 5 or len(pads) != len(lands):
        return None
    inner = [
        (p, land)
        for p, land in zip(pads, lands)
        if all(body[i] < p[i] - p[i + 2] / 2 and p[i] + p[i + 2] / 2 < body[i + 2] for i in (0, 1))
    ]
    if len(inner) != 1:
        return None
    center, land = inner[0]
    if not land["number"] or sum(d["number"] == land["number"] for d in lands) != 1:
        return None
    if min(center[2:]) <= median(min(p[2:]) for p in pads):
        return None
    if all(abs(center[i] - (body[i] + body[i + 2]) / 2) < center[i + 2] / 2 for i in (0, 1)):
        return land


def power_tab(pads, body):
    if len(pads) not in (3, 5):
        return None
    for axis in (0, 1):
        along = 1 - axis
        mid = (body[along] + body[along + 2]) / 2
        tab, *pins = sorted(pads, key=lambda p: -p[axis + 2])
        extent = body[axis + 2] - body[axis]
        if tab[axis + 2] < extent or abs(tab[along] - mid) > 0.05:
            continue
        if not all(p[axis + 2] * 1.5 < tab[axis + 2] and p[along + 2] < tab[along + 2] for p in pins):
            continue
        if not all(
            body[along] < p[along] < body[along + 2] and abs(p[along] - mid) > tab[along + 2] / 2
            for p in pins
        ):
            continue
        by_row = group_rows(pins, along)
        if not by_row or len(by_row[0]) != len(by_row[1]):
            continue
        a, b = by_row
        if abs(a[0][along] + b[0][along] - 2 * mid) > 0.05 or any(
            abs(p[axis] - q[axis]) > 0.05 for p, q in zip(a, b)
        ):
            continue
        if len(a) == 2:
            if (
                not a[0][axis] < body[axis] < body[axis + 2] < a[1][axis]
                or abs(tab[axis] - (body[axis] + body[axis + 2]) / 2) > 0.1
            ):
                continue
        elif body[axis] <= a[0][axis] <= body[axis + 2] or abs(a[0][axis] - tab[axis]) > 0.15:
            continue
        if all(min(abs(p[axis] - body[i]) for i in (axis, axis + 2)) < p[axis + 2] / 2 + 0.15 for p in pins):
            return fit("chip", "power-tab", body, axis=axis)


def heat_tab(pads, body):
    """Fit a case that stands on one large land, with its leads in a row past the opposite wall."""
    if not 3 <= len(pads) <= 12:
        return None
    for axis in (0, 1):
        along = 1 - axis
        tab, *pins = sorted(pads, key=lambda p: -p[2] * p[3])
        sign = 1 if tab[axis] > pins[0][axis] else -1
        near, far = (axis, axis + 2) if sign > 0 else (axis + 2, axis)
        start, end = (sign * tab[axis] + i * tab[axis + 2] / 2 for i in (-1, 1))
        # The land starts under the front half of the case and ends past its far wall, along with the tab.
        if not sign * body[near] < start < sign * (body[near] + body[far]) / 2 or end <= sign * body[far] + 0.1:
            continue
        middle = (body[along] + body[along + 2]) / 2
        if abs(tab[along] - middle) > 0.1 or tab[along + 2] < 0.7 * (body[along + 2] - body[along]):
            continue
        level = all(abs(p[axis] - pins[0][axis]) < 0.05 and p[2:] == pins[0][2:] for p in pins)
        clear = all(sign * p[axis] + p[axis + 2] / 2 < sign * body[near] for p in pins)
        if level and clear and all(body[along] < p[along] < body[along + 2] for p in pins):
            # Such cases are about this much lower than they are wide.
            depth = 0.37 * min(body[2] - body[0], body[3] - body[1])
            return fit("chip", "power-tab", body, axis=axis, depth=round(depth, 4))


def triple(pads, body):
    for axis in (0, 1):
        pair = group_rows(pads, axis)
        if not pair:
            continue
        a, b = pair
        if not a[0][axis] < body[axis] < body[axis + 2] < b[0][axis]:
            continue
        single, double = sorted(pair, key=len)
        along = 1 - axis
        pitch = (double[1][along] - double[0][along]) / 2
        if pitch <= 0 or abs(single[0][along] - (double[0][along] + pitch)) > 0.025:
            continue
        if all(body[along] < p[along] < body[along + 2] for p in pads):
            return fit("chip", "opposing-rows", body, axis=axis, pitch=round(pitch, 5))
