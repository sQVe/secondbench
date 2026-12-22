"""Fit packages to rows of local lands represented by (x, y, width, height)."""

from collections import Counter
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
    for axis, (u, v) in enumerate((("x", "y"), ("y", "x"))):
        pair = rows(pads, axis)
        if not pair:
            continue
        a, b, pitch = pair
        if len(a) < 3 or len(a) != len(b) or abs(b[0][axis] - a[0][axis] - pitch) > 0.05:
            continue
        if any(abs(q[1 - axis] - p[1 - axis]) > 0.01 for p, q in zip(a, b)):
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
        return fit(
            family[1], "bent-rows", box, axis=axis, pitch=pitch, opening=1 if start > b[0][axis] else -1
        )


def shield(pads, lands, fab):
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
        if fab:
            if not all(fab[i] <= p[i] <= fab[i + 2] for p in pads for i in (0, 1)):
                continue
            center = (fab[axis] + fab[axis + 2]) / 2
            if abs(center - back) < (fab[axis + 2] - fab[axis]) / 4:
                continue
            return fit("socket", "shield-fab", fab, axis=axis, opening=1 if center > back else -1)
        if len(left) != 2 or left[1] - left[0] < 1 or left[0] <= back <= left[1]:
            continue
        if any(abs(p[axis] - back) > 0.05 for p in signals):
            continue
        lo, hi = min(t[along] for t in tabs), max(t[along] for t in tabs)
        start, end = left
        margin = median(t[axis + 2] for t in tabs) / 2
        sign = 1 if start > back else -1
        start -= margin if sign < 0 else 0
        end += margin if sign > 0 else 0
        box = (lo, start, hi, end) if axis else (start, lo, end, hi)
        return fit("socket", "shield-tabs", box, axis=axis, opening=sign)


def thermal_rows(pads, lands, fab):
    # Vias inside a same-number thermal pad do not turn an SMD package into a header.
    holes = [(p, d) for p, d in zip(pads, lands) if d["drill"]]
    for center, land in zip(pads, lands):
        if land["drill"] or not land["number"]:
            continue
        if not all(abs(center[i] - (fab[i] + fab[i + 2]) / 2) < center[i + 2] / 2 for i in (0, 1)):
            continue
        if all(
            d["number"] == land["number"] and all(abs(p[i] - center[i]) < center[i + 2] / 2 for i in (0, 1))
            for p, d in holes
        ):
            return [p for p, d in zip(pads, lands) if d["number"] != land["number"]]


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
