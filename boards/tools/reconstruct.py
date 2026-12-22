"""Fit estimated bodies in footprint coordinates (millimetres, Y down)."""

from collections import defaultdict
import re
from statistics import median

from land_patterns import (
    angled_connector,
    fit,
    group_rows,
    lead_rows,
    module_envelope,
    perimeter,
    rows,
    shield,
    socket,
    thermal_rows,
)
from placement import local


def bounds(points):
    xs = [p["x"] for p in points]
    ys = [p["y"] for p in points]
    return (min(xs), min(ys), max(xs), max(ys))


def paired_device(name, pads, box):
    pair = len(pads) == 2 and any(abs(pads[0][i] - pads[1][i]) < 0.05 for i in (0, 1))
    corners = len(pads) == 4 and len({p[:2] for p in pads}) == 4 and all(group_rows(pads, i) for i in (0, 1))
    if "crystal" in name and box and (pair or corners):
        return fit("crystal", "fabrication", box)
    if not corners or not re.search(r"(^|:)led[-_]", name):
        return None
    if box:
        return fit("led", "four-lands", box)
    dimensions = re.search(r"[-_]l(\d{1,2}(?:\.\d+)?)-w(\d{1,2}(?:\.\d+)?)", name)
    if dimensions:
        w, h = map(float, dimensions.groups())
        if all(abs(abs(x) - w / 2) < dx / 2 and abs(y) < h / 2 for x, y, dx, _ in pads):
            return fit("led", "four-lands", (-w / 2, -h / 2, w / 2, h / 2))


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
    edges = {
        tuple(sorted(((a["x"], a["y"]), (b["x"], b["y"])))) for line in fab for a, b in zip(line, line[1:])
    }
    box = frame_bounds(edges)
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


def pad_geometry(part):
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
    return pads


def through_body(ref, pads, fab, envelope):
    if not re.match(r"^(?:U|IC|R|C|D|Q|L)\d", ref):
        return None
    if envelope and closed(fab):
        return fit("through", "drilled-fab", envelope)
    if len(pads) == 2 and ref[0] in "RCLD" and abs(pads[0][1] - pads[1][1]) < 0.05:
        x, y = sorted(p[0] for p in pads)
        mid = pads[0][1]
        r = min((y - x) * 0.15, median(p[3] for p in pads))
        return fit("through", "drilled-pair", (x + r, mid - r, y - r, mid + r))


def leadless_body(pads, envelope):
    if envelope:
        return fit("leadless", "fabrication", envelope)
    if len(pads) >= 4 and any(rows(pads, axis) for axis in (0, 1)):
        corners = [
            dict(x=x + i * w / 2, y=y + j * h / 2) for x, y, w, h in pads for i, j in [(-1, -1), (1, 1)]
        ]
        return fit("leadless", "pad-envelope", bounds(corners))


def two_terminal(name, ref, pads, envelope):
    a, b = pads
    axis = int(abs(a[0] - b[0]) < 0.05)
    if not axis and not envelope and re.search(r"(^|:)(r|c|led)_(0402|0603|0805|1206)", name):
        return None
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


def leaded_body(part, pads, fab, envelope, connector):
    if connector:
        signals = [p for p, land in zip(pads, part["pads"]) if land["number"].isdigit()]
        return lead_rows(signals or pads, envelope, True)

    sides = [line for line in fab if len(line) == 2]
    body = envelope
    if len(sides) >= 4:
        straight = [[a, b] for a, b in sides if a["x"] == b["x"] or a["y"] == b["y"]]
        if len(straight) == 4 and closed(straight):
            body = bounds([p for line in straight for p in line])
        elif closed(sides):
            body = bounds([p for line in sides for p in line])
        if body and closed(sides):
            result = perimeter(pads, body)
            if result:
                return result
    return lead_rows(pads, body, False)


def estimate(part, fab):
    name = part["package"].lower()
    ref = part["reference"]
    pads = pad_geometry(part)
    if pads is None:
        return None
    points = [p for line in fab for p in line]
    envelope = bounds(points) if len(points) >= 4 else None
    if not pads:
        return ribbon(fab) if envelope and re.search(r"outline|flex|module", name) else None
    if len(pads) < 2 or not any(p["number"] for p in part["pads"]):
        return None
    if "module" in name and not envelope:
        return module_envelope(pads)

    connector = bool(re.search(r"connector|socket|jst|fpc|ffc", name))
    drilled = [p["drill"] > 0 for p in part["pads"]]
    if any(drilled):
        if all(drilled):
            result = angled_connector(name, pads, fab)
            if result:
                return result
        if connector or re.search(r"usb|hdmi|jack", name):
            return shield(pads, part["pads"], envelope)
        if all(drilled):
            return through_body(ref, pads, fab, envelope)
        if not envelope or not re.match(r"^(U|IC)\d", ref):
            return None
        pads = thermal_rows(pads, part["pads"], envelope)
        if not pads or len(pads) < 4:
            return None

    result = framed_device(name, pads, fab)
    if result:
        return result
    if connector:
        anchored = socket(pads)
        if anchored:
            return anchored
    if re.search(r"(^|[:_])([vt]?qfn|dfn|[wv]?son|lga|bga)(?:[-_\d]|$)", name):
        return leadless_body(pads, envelope)
    result = paired_device(name, pads, envelope)
    if result:
        return result
    if len(pads) == 2 and re.match(r"^[RCLD]\d", ref):
        if ref[0] == "L" and not re.search(r"[0-9]\s*[munµ]?H($|/)|^FB\d", part["value"], re.I):
            return None
        if ref[0] == "D" and "sod" in name and not closed(fab):
            return None
        result = two_terminal(name, ref, pads, envelope)
        if result:
            return result
    if connector or re.match(r"^(U|IC|Q)\d", ref) or re.search(r"(^|:)sot-?\d", name):
        result = leaded_body(part, pads, fab, envelope, connector)
        if result:
            return result
    return neutral_body(ref, pads, fab, envelope)


def neutral_body(ref, pads, fab, envelope):
    if not envelope or not closed(fab) or re.match(r"^(J|TP|JP|FID)\d", ref):
        return None
    for axis in (0, 1):
        center = (envelope[axis] + envelope[axis + 2]) / 2
        if not min(p[axis] for p in pads) <= center <= max(p[axis] for p in pads):
            return None
    return fit("neutral", "fabrication", envelope)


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
