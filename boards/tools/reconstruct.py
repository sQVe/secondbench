"""Fit estimated bodies in footprint coordinates (millimetres, Y down)."""

from math import cos, sin, radians
from statistics import median
import re


def local(x, y, angle):
    c, s = cos(radians(angle)), sin(radians(angle))
    return dict(x=round(c * x - s * y, 5), y=round(s * x + c * y, 5))


def bounds(points):
    xs = [p["x"] for p in points]
    ys = [p["y"] for p in points]
    return (min(xs), min(ys), max(xs), max(ys))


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


def role(name, reference):
    for category, pattern in (
        ("fiducial", "fiducial|^fid[0-9]"),
        ("test-point", "test[-_ ]?point|^tp[0-9]"),
        ("jumper", "jumper|solder[-_ ]?bridge|^jp[0-9]"),
        ("bare-land", "solder[-_ ]?pad|bare[-_ ]?land|wire[-_ ]?pad|contact[-_ ]?pad"),
        ("mechanical", "standoff|mountinghole|aesthetic"),
    ):
        if re.search(pattern, name.lower()) or re.search(pattern, reference.lower()):
            return category
    return "unknown"


def reconstruct(part, fab, court):
    if not part["mounted"] or role(part["package"], part["reference"]) != "unknown":
        return None
    result = estimate(part, fab)
    clearance = [p for line in court for p in line]
    if result and len(clearance) >= 4:
        x, y, right, bottom = bounds(clearance)
        for low, high, center, span in (
            (x, right, result["offsetX"], result["width"]),
            (y, bottom, result["offset"], result["height"]),
        ):
            if center - span / 2 < low - 0.01 or center + span / 2 > high + 0.01:
                return None
    return result


def estimate(part, fab):
    name = part["package"].lower()
    ref = part["reference"]
    pads = []

    def relative(p):
        return local(p["x"] - part["x"], p["y"] - part["y"], part["angle"])

    for pad in part["pads"]:
        center = relative(pad)
        corners = [relative(p) for ring in pad["outline"] for p in ring]
        if not corners:
            return None
        box = bounds(corners)
        pads.append((center["x"], center["y"], round(box[2] - box[0], 5), round(box[3] - box[1], 5)))
    points = [p for line in fab for p in line]
    envelope = bounds(points) if len(points) >= 4 else None
    if not pads:
        if not envelope or not re.search(r"outline|flex|module", name):
            return None
        return ribbon(fab)
    if len(pads) < 2 or not any(p["number"] for p in part["pads"]):
        return None
    drilled = [p["drill"] > 0 for p in part["pads"]]
    if any(drilled):
        if not all(drilled) or not re.search(r"^(?:U|IC|R|C|D|Q|L)\d", ref):
            return None
        if envelope and closed(fab):
            return fit("through", "drilled-fab", envelope)
        if len(pads) == 2 and ref[0] in "RCLD" and abs(pads[0][1] - pads[1][1]) < 0.05:
            x, y = sorted(p[0] for p in pads)
            mid = pads[0][1]
            r = min((y - x) * 0.15, median(p[3] for p in pads))
            return fit("through", "drilled-pair", (x + r, mid - r, y - r, mid + r))
        return None
    connector = bool(re.search(r"connector|socket|jst|fpc|ffc", name))
    if connector:
        result = socket(pads)
        if result:
            return result
    if re.search(r"(^|[:_])(qfn|dfn|lga|bga)", name):
        if envelope:
            return fit("leadless", "fabrication", envelope)
        if len(pads) >= 4 and any(rows(pads, axis) for axis in (0, 1)):
            return fit(
                "leadless",
                "pad-envelope",
                bounds(
                    [
                        dict(x=x + i * w / 2, y=y + j * h / 2)
                        for x, y, w, h in pads
                        for i, j in [(-1, -1), (1, 1)]
                    ]
                ),
            )
        return None
    if len(pads) == 2 and re.match(r"^[RCLD]\d", ref):
        if not envelope and re.search(r"(^|:)(r|c|led)_(0402|0603|0805|1206)", name):
            return None
        if ref[0] == "L" and not re.search(r"[0-9]\s*[munµ]?H$", part["value"], re.I):
            return None
        a, b = pads
        if abs(a[1] - b[1]) < 0.05 and (
            envelope or re.search(r"resistor|capacitor|inductor|led|passive", name)
        ):
            kind = {
                "R": "resistor",
                "C": "capacitor",
                "L": "inductor",
                "D": "led" if "led" in name else "chip",
            }[ref[0]]
            x, y = sorted([a[0], b[0]])
            w = median(p[3] for p in pads) * 0.9
            box = envelope or (x, a[1] - w / 2, y, a[1] + w / 2)
            return fit(kind, "fabrication" if envelope else "paired-pads", box, axis=0)
    if connector or re.match(r"^(U|IC|Q)\d", ref):
        signals = [p for p, land in zip(pads, part["pads"]) if land["number"].isdigit()]
        sides = [line for line in fab if len(line) == 2]
        body = envelope
        if not connector and len(sides) >= 4 and closed(sides):
            body = bounds([p for line in sides for p in line])
        result = lead_rows(signals if connector and signals else pads, body, connector)
        if result:
            return result
    if envelope and closed(fab) and not re.match(r"^(J|TP|JP|FID)\d", ref):
        x, y, right, bottom = envelope
        if min(p[0] for p in pads) <= (x + right) / 2 <= max(p[0] for p in pads) and min(
            p[1] for p in pads
        ) <= (y + bottom) / 2 <= max(p[1] for p in pads):
            return fit("neutral", "fabrication", envelope)
    return None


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
