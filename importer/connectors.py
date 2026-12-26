"""Identify connector housings from pads and independent mechanical evidence."""

import re
from statistics import median

from cases import bounds, moulded_body, strokes
from land_patterns import fit, rows


def aligned(near, far, along):
    return len(near) == len(far) and all(abs(a[along] - b[along]) < 0.025 for a, b in zip(near, far))


def walls(fab, axis, minimum):
    along = 1 - axis
    return sorted(
        {a[axis] for a, b in strokes(fab) if a[axis] == b[axis] and abs(a[along] - b[along]) >= minimum}
    )


def box_at(axis, start, end, lo, hi):
    return (lo, start, hi, end) if axis else (start, lo, end, hi)


def card_walls(pads, lands, edges, axis):
    along = 1 - axis
    signals = [(int(d["number"]), p) for p, d in zip(pads, lands) if re.fullmatch("[1-8]", d["number"])]
    clips = [p for p, d in zip(pads, lands) if d["number"].lower() in ("sh", "shield")]
    if len(clips) < 4 or sorted(i for i, _ in signals) != list(range(1, 9)):
        return None
    bank = [p for _, p in sorted(signals)]
    row = bank[0][axis]
    pitch = (bank[-1][along] - bank[0][along]) / 7
    if abs(abs(pitch) - 1.1) > 0.02 or any(
        abs(p[axis] - row) > 0.05 or abs(p[along] - bank[0][along] - i * pitch) > 0.06
        for i, p in enumerate(bank)
    ):
        return None
    walls = sorted(
        (p[along], p[axis], q[axis])
        for p, q in edges
        if p[along] == q[along] and 10 <= q[axis] - p[axis] <= 18
    )
    if len(walls) != 2:
        return None
    (lo, a, b), (hi, c, d) = walls
    if not 11 <= hi - lo <= 15 or max(abs(a - c), abs(b - d)) > 0.55:
        return None
    start, end = min(a, c), max(b, d)
    mid = (hi + lo) / 2
    if any(sum(sign * (p[along] - mid) > 1 for p in clips) < 2 for sign in (-1, 1)):
        return None
    if not all(lo < p[along] < hi and start <= p[axis] <= end for p in bank):
        return None
    if not all(
        lo - p[along + 2] / 2 < p[along] < hi + p[along + 2] / 2
        and start - p[axis + 2] / 2 < p[axis] < end + p[axis + 2] / 2
        for p in clips
    ):
        return None
    # A card clearance can extend beyond either end of the metal walls.
    before = start - min(p[axis] for p, _ in edges)
    after = max(q[axis] for _, q in edges) - end
    if abs(after - before) > 1:
        sign = 1 if after > before else -1
    elif abs(row - (start + end) / 2) > 1:
        sign = 1 if row < (start + end) / 2 else -1
    else:
        return None
    return fit("socket", "card-frame", box_at(axis, start, end, lo, hi), axis=axis, opening=sign, depth=1.5)


def card_socket(name, pads, lands, fab):
    if not fab or not re.search(r"(?:^|[:_-])(?:u|micro[-_ ]?)sd(?=$|[^a-z0-9])", name):
        return None
    edges = strokes(fab)
    for axis in (0, 1):
        if case := card_walls(pads, lands, edges, axis):
            return case
        along = 1 - axis
        bank = [p for p in pads if p[axis + 2] > p[along + 2]]
        clips = [p for p in pads if p not in bank]
        if not 7 <= len(bank) <= 10 or len(clips) != 4 or len({p[axis] for p in bank}) != 1:
            continue
        pair = rows(clips, along)
        if not pair or not aligned(pair[0], pair[1], axis):
            continue
        lo, hi = min(p[along] for p in clips), max(p[along] for p in clips)
        if not all(lo < p[along] < hi for p in bank):
            continue
        row = bank[0][axis]
        low, high = pair[0][0][axis], pair[0][-1][axis]
        if low <= row <= high:
            continue
        sign = 1 if row > high else -1
        # Full-width crossbars delimit the shell, tails and drawn card clearance.
        bars = {}
        for p, q in edges:
            if p[axis] == q[axis] and abs(p[along] - lo) < 0.6 and abs(q[along] - hi) < 0.6:
                bars.setdefault((p[along], q[along]), set()).add(p[axis])
        for (u, v), ends in bars.items():
            if len(ends) != 3:
                continue
            start, end, tip = sorted(ends, key=lambda e: e * sign)
            if not end * sign < row * sign <= tip * sign or not all(
                start * sign <= p[axis] * sign <= end * sign for p in clips
            ):
                continue
            sides = [
                (p, q)
                for p, q in edges
                if p[along] == q[along] and p[along] in (u, v) and {p[axis], q[axis]} == {start, tip}
            ]
            if len(sides) == 2:
                return fit(
                    "socket",
                    "card-frame",
                    box_at(axis, min(start, end), max(start, end), u, v),
                    axis=axis,
                    opening=sign,
                    depth=1.5,
                )


def type_a(name, pads, lands):
    if "hdmi" not in name or len(pads) != 23:
        return None
    tabs = [p for p, d in zip(pads, lands) if d["drill"]]
    signal = [p for p, d in zip(pads, lands) if not d["drill"]]
    if len(tabs) != 4 or len(signal) != 19:
        return None
    for axis in (0, 1):
        along = 1 - axis
        pins = sorted(signal, key=lambda p: p[along])
        row = pins[0][axis]
        if any(
            abs(p[axis] - row) > 0.02 or abs(p[along] - pins[0][along] - 0.5 * i) > 0.02
            for i, p in enumerate(pins)
        ):
            continue
        by_row = sorted(tabs, key=lambda t: abs(t[axis] - row))
        near, far = by_row[:2], by_row[2:]
        start, end = near[0][axis], far[0][axis]
        sign = 1 if end > start else -1
        mid = median(t[along] for t in tabs)
        if not 0.75 < sign * (start - row) < 1.15 or abs(abs(end - start) - 4.9) > 0.05:
            continue
        # Stewart CT530001, Rev A1. Check both pairs of locating tabs before using the shell dimensions.
        if any(
            abs(p[axis] - at) > 0.05 or abs(abs(p[along] - mid) - radius) > 0.05
            for pair, at, radius in [(near, start, 7.25), (far, end, 7.85)]
            for p in pair
        ):
            continue
        if abs(abs(pins[9][along] - mid) - 0.25) > 0.05:
            continue
        rear = start - sign * 0.5
        lip = rear + sign * 9.5
        return fit(
            "socket",
            "type-a-shell",
            box_at(axis, min(rear, lip), max(rear, lip), mid - 7.5, mid + 7.5),
            axis=axis,
            opening=sign,
            depth=6.18,
            pitch=0.5,
        )


def straddle_plug(owner, mate, thickness, inside):
    from placement import local

    if not owner["mounted"] or owner.get("models") or not 0.7 <= thickness <= 0.9:
        return None
    if not re.search(r"usb[-_ ]?(?:type[-_ ]?)?c[-_ ]plug", owner["package"], re.I):
        return None
    a, b = owner["pads"], mate["pads"]
    if sorted((len(a), len(b))) != [11, 13] or any(p["drill"] for p in a + b):
        return None

    # Molex 1054440001, drawing C2. B6 and B7 are absent on the opposite face.
    def positions(pads):
        result = {}
        for p in pads:
            q = local(p["x"] - owner["x"], p["y"] - owner["y"], owner["angle"])
            result[p["number"]] = q["x"], q["y"]
        return result

    top, under = map(positions, sorted((a, b), key=len, reverse=True))
    if set(top) != {"S1", *(f"A{i}" for i in range(1, 13))} or set(under) != {
        "S1",
        *(f"B{i}" for i in range(1, 13) if i not in (6, 7)),
    }:
        return None
    axis = int(abs(top["A1"][1] - top["A12"][1]) < 0.1)
    along = 1 - axis
    mid = (top["A1"][along] + top["A12"][along]) / 2
    row = top["A1"][axis]
    across = 1 if top["A1"][along] < mid else -1
    sign = 1 if top["S1"][axis] < row else -1
    for bank, direction in ((top, across), (under, -across)):
        for pin, point in bank.items():
            dx, dy = (-3.42, -0.84) if pin == "S1" else ((int(pin[1:]) - 6.5) * 0.5, 0)
            if (
                abs(point[along] - mid - direction * dx) > 0.04
                or abs(point[axis] - row - sign * dy) > 0.04
                or not inside(*point)
            ):
                return None

    def board_at(offset, distance):
        u, v = mid + offset, row + sign * distance
        return inside(u, v) if axis else inside(v, u)

    for side in (-1, 0, 1):
        if not board_at(side * 2.7, 0.8) or board_at(side * 2.7, 1.2):
            return None
        if any(board_at(side * 4, d) for d in (1.5, 4, 8)):
            return None
    court = owner.get("layout", {}).get("courtyard", [])
    if court:
        box = bounds([p for line in court for p in line])
        if not box[along] <= mid - 4.125 < mid + 4.125 <= box[along + 2] or not all(
            box[axis] <= p[axis] <= box[axis + 2] for p in [*top.values(), *under.values()]
        ):
            return None
    start = row + sign * 1.2
    end = start + sign * 7.7
    return fit(
        "plug",
        "straddle",
        box_at(axis, min(start, end), max(start, end), mid - 4.125, mid + 4.125),
        axis=axis,
        opening=sign,
        pitch=0.5,
        depth=2.4,
    )


def usb_opening(part, case, pads):
    if not case or case["evidence"] != "shield-fab":
        return case
    axis = case["axis"]
    across = 1 - axis
    width = case["width" if axis else "height"]
    mid = case["offsetX" if axis else "offset"]
    name = part["package"].lower()
    contacts = list(zip(pads, part["pads"], strict=True))
    if re.search(r"usb[-_ ]?(?:type[-_ ]?)?c(?:$|[_-])", name) and 8.6 <= width <= 9.3:
        # GCT USB4085. The stagger is in the PCB tails, not the mating tongue.
        bank = {d["number"]: p for p, d in contacts if d["drill"] and d["number"][:1] in ("A", "B")}
        order = (1, 4, 5, 6, 7, 8, 9, 12)
        if len(pads) != 20 or set(bank) != {s + str(n) for s in "AB" for n in order}:
            return case
        sign = 1 if bank["A1"][across] < mid else -1
        for prefix, direction in (("A", sign), ("B", -sign)):
            row = bank[prefix + "1"][axis]
            for i, n in enumerate(order):
                p = bank[prefix + str(n)]
                if abs(p[axis] - row) > 0.025 or abs(p[across] - mid - direction * (i - 3.5) * 0.85) > 0.05:
                    return case
        if abs(abs(bank["A1"][axis] - bank["B1"][axis]) - 1.35) < 0.05:
            return dict(case, evidence="type-c-shell", depth=3.45)
    if "usb" in name and "micro" in name and 6.5 <= width <= 8.5:
        if not re.search(
            r"micro[-_ ]?(?:usb[-_ ]?)?b(?:$|[^a-z])|(?:^|[:_-])misb-",
            name + " " + part.get("value", "").lower(),
        ):
            return case
        signals = {d["number"]: p for p, d in contacts if not d["drill"] and d["number"] != "0"}
        if set(signals) != set("12345") or len(pads) not in (9, 11):
            return case
        orientation = 1 if signals["1"][across] < mid else -1
        if all(
            abs(p[axis] - signals["3"][axis]) < 0.025
            and abs(p[across] - mid - orientation * (int(n) - 3) * 0.65) < 0.1
            for n, p in signals.items()
        ):
            return dict(case, evidence="micro-b-shell", depth=2.73)
    return case


def surface_shield(name, pads, lands, fab):
    if "usb" not in name or not re.search("micro[-_ ]?b", name) or not fab:
        return None
    case = moulded_body(fab)
    if not case:
        return None
    pins = [p for p, d in zip(pads, lands) if d["number"] in {"1", "2", "3", "4", "5"}]
    tabs = [p for p, d in zip(pads, lands) if d["number"].lower() in ("sh", "shield")]
    if len(pins) != 5 or len(tabs) not in (4, 6) or len(tabs) + 5 != len(pads):
        return None
    if len({d["number"] for d in lands}) != 6:
        return None
    for axis in (0, 1):
        along = 1 - axis
        line = sorted(pins, key=lambda p: p[along])
        center = (case[along] + case[along + 2]) / 2
        row = line[0][axis]
        if not 6.5 <= case[along + 2] - case[along] <= 8.5 or not case[axis] < row < case[axis + 2]:
            continue
        if any(
            abs(p[axis] - row) > 0.025 or abs(p[along] - center - i * 0.65) > 0.025
            for i, p in zip(range(-2, 3), line)
        ):
            continue
        left = sorted((center - p[along], p[axis]) for p in tabs if p[along] < center)
        right = sorted((p[along] - center, p[axis]) for p in tabs if p[along] > center)
        if len(left) != len(right) or len(left) * 2 != len(tabs) or left[-1][0] < 3:
            continue
        if any(abs(a - b) > 0.05 or abs(u - v) > 0.05 for (a, u), (b, v) in zip(left, right)):
            continue
        if not all(case[i] - p[i + 2] / 2 < p[i] < case[i + 2] + p[i + 2] / 2 for p in tabs for i in (0, 1)):
            continue
        sign = 1 if row < (case[axis] + case[axis + 2]) / 2 else -1
        if min(abs(case[i] - row) for i in (axis, axis + 2)) < 0.5:
            return fit("socket", "micro-b-shell", case, axis=axis, opening=sign, depth=2.8)


def modular_jack(name, result, pads, lands, fab):
    if not re.search(r"(?:magjack|rj[-_ ]?(?:45|p[-_]))", name):
        return result
    if not result:
        return compact_jack(pads, lands, fab)
    axis = result["axis"]
    along = 1 - axis
    width, height = (result["height"], result["width"]) if axis == 0 else (result["width"], result["height"])
    if not 15 <= width <= 17 or not 19 <= height <= 34 or not all(p["drill"] for p in lands):
        return result
    numeric = [p for p, d in zip(pads, lands) if re.fullmatch(r"[1-9]\d?", d["number"])]
    if len(pads) - len(numeric) != 2:
        return result
    # Status LED leads can sit in separate rows behind the contact bank.
    for stagger in (2.54, 1.78):
        levels = sorted({p[axis] for p in numeric})
        for low in levels:
            bank = sorted(
                (p for p in numeric if p[axis] == low or abs(p[axis] - low - stagger) < 0.04),
                key=lambda p: p[along],
            )
            if len(bank) not in (8, 10, 12) or len(numeric) - len(bank) not in (0, 4):
                continue
            if staggered(bank, axis, stagger):
                return dict(result, depth=13.3, evidence="modular-jack")
    return result


def staggered(bank, axis, stagger):
    along = 1 - axis
    even, odd = bank[0][axis], bank[1][axis]
    if abs(abs(even - odd) - stagger) > 0.04 or any(
        abs(p[axis] - (odd if i % 2 else even)) > 0.04 for i, p in enumerate(bank)
    ):
        return False
    return any(
        all(abs(q[along] - p[along] - pitch) <= 0.04 for p, q in zip(bank, bank[1:])) for pitch in (1.016, 1.27)
    )


def compact_jack(pads, lands, fab):
    case = moulded_body(fab)
    if not case or not all(p["drill"] for p in lands):
        return None
    clips = [p for p, d in zip(pads, lands) if d["number"].lower() in ("sh", "shield")]
    bank = [p for p, d in zip(pads, lands) if re.fullmatch("[1-8]", d["number"])]
    if len(clips) != 2 or len(bank) != 8 or len(pads) not in (10, 14):
        return None
    for axis in (0, 1):
        along = 1 - axis
        if not 15 <= case[axis + 2] - case[axis] <= 18 or not 15 <= case[along + 2] - case[along] <= 17:
            continue
        pins = sorted(bank, key=lambda p: p[along])
        if not staggered(pins, axis, 1.78):
            continue
        mid = (pins[0][along] + pins[-1][along]) / 2
        rear = (pins[0][axis] + pins[1][axis]) / 2
        delta = (case[axis] + case[axis + 2]) / 2 - rear
        if abs(delta) < 0.6 or abs(mid - (case[along] + case[along + 2]) / 2) > 0.05:
            continue
        if any(
            abs(t[along] - edge) > 0.3 or abs(t[axis] - rear) > 0.2
            for t, edge in zip(sorted(clips, key=lambda p: p[along]), case[along::2])
        ):
            continue
        if all(case[i] <= p[i] <= case[i + 2] for p in pads for i in (0, 1)):
            return fit("socket", "modular-jack", case, axis=axis, opening=1 if delta > 0 else -1, depth=14.5)


def type_c(name, pads, lands, court):
    if not re.search(r"usb[-_ ]?c|type[-_ ]?c(?:$|[_-])", name) or len(pads) != 16:
        return None
    tabs = [p for p, d in zip(pads, lands) if d.get("slot")]
    pins = [p for p, d in zip(pads, lands) if not d["drill"]]
    if len(tabs) != 4 or len(pins) != 12:
        return None
    # HRO Type-C-31M-12. The two inset corners bound the tail bank, not the shell.
    for axis in (0, 1):
        along = 1 - axis
        ends = rows(tabs, along)
        if not ends or not aligned(ends[0], ends[1], axis):
            continue
        a, b, pitch = ends
        mid = (a[0][along] + b[0][along]) / 2
        if abs(b[0][along] - a[0][along] - 8.65) > 0.05 or abs(pitch - 4.18) > 0.05:
            continue
        row = pins[0][axis]
        tails = [sign * offset for sign in (-1, 1) for offset in (0.25, 0.75, 1.25, 1.75, 2.45, 3.225)]
        if any(abs(p[axis] - row) > 0.05 for p in pins) or any(
            abs(c - v) > 0.05 for c, v in zip(sorted(p[along] - mid for p in pins), sorted(tails))
        ):
            continue
        origin = median(p[axis] for p in tabs)
        sign = 1 if origin > row else -1
        lip = origin + sign * 4.69
        rear = lip - sign * 7.35
        if not 0.2 < (rear - row) * sign < 0.5:
            continue
        shoulders = [
            p
            for p, q in strokes(court)
            if p[axis] == q[axis] and abs(p[axis] - rear) < 0.25 and abs(q[along] - p[along]) < 1.0
        ]
        if len(shoulders) == 2 and min(p[along] for p in shoulders) < mid < max(p[along] for p in shoulders):
            box = box_at(axis, min(lip, rear), max(lip, rear), mid - 4.47, mid + 4.47)
            return fit("socket", "type-c-shell", box, axis=axis, opening=sign, depth=3.2)
