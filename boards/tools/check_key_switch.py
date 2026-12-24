"""Check the housing of a Cherry MX switch, which only the holes of its footprint give."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from baseline import measure
from check_other_side import by_name, imported
from land_patterns import key_switch, overlapping
from placement import local

MIDDLE = "", 0, 0, 4, 4, False
CONTACTS = ("1", -3.81, -2.54, 1.5, 1.5, True), ("2", 2.54, -5.08, 1.5, 1.5, True)
PEGS = ("", -5.08, 0, 1.7, 1.7, False), ("", 5.08, 0, 1.7, 1.7, False)
SWITCH = MIDDLE, *CONTACTS


def moved(hole, **changes):
    """Return a hole with another place, size or number."""
    found = dict(zip(("number", "x", "y", "width", "height", "copper"), hole)) | changes
    return *(found[key] for key in ("number", *"xy")), found["width"], found["height"], found["copper"]


def mirrored(holes):
    return [(n, -x, y, *rest) for n, x, y, *rest in holes]


def turned(holes, angle, origin=(0, 0)):
    for n, x, y, *rest in holes:
        p = local(x - origin[0], y - origin[1], angle)
        yield n, p["x"], p["y"], *rest


class HoleTest(unittest.TestCase):
    def test_the_holes_give_the_housing_around_their_middle(self):
        for holes in (SWITCH, (*SWITCH, *PEGS)):
            for turn in (0, 90, 180, 270):
                for origin in ((0, 0), (2.54, -5.08)):
                    case = key_switch(list(turned(holes, turn, origin)), False)
                    middle = local(-origin[0], -origin[1], turn)
                    self.assertEqual((case["offsetX"], case["offset"]), (middle["x"], middle["y"]))
                    self.assertEqual((case["width"], case["height"], case["depth"], case["type"]), (15.6, 15.6, 11.6, "switch"))

    def test_a_switch_fits_from_one_face_only(self):
        for turn in (0, 90, 180, 270):
            holes = list(turned((*SWITCH, *PEGS), turn))
            self.assertIsNone(key_switch(holes, True))
            self.assertIsNone(key_switch(mirrored(holes), False))
            self.assertIsNotNone(key_switch(mirrored(holes), True))

    def test_holes_for_both_faces_name_none(self):
        both = [MIDDLE, *PEGS, *CONTACTS, *mirrored(CONTACTS)]
        shared = [MIDDLE, *CONTACTS, mirrored(CONTACTS)[0]]
        for holes in (both, shared):
            for back in (False, True):
                self.assertIsNone(key_switch(holes, back))

    def test_the_stabilizer_of_a_wide_key_lies_outside_the_housing(self):
        far = [("", x, y, d, d, False) for x in (-11.94, 11.94) for y, d in ((-6.985, 3.05), (8.255, 4))]
        case = key_switch([*far, *SWITCH], False)
        self.assertEqual((case["offsetX"], case["offset"]), (0, 0))

    def test_a_footprint_with_very_many_holes_is_no_switch(self):
        far = [("", 30, 30, 3, 3, False)] * 37
        self.assertIsNotNone(key_switch([*SWITCH, *far], False))
        self.assertIsNone(key_switch([*SWITCH, *far, far[0]], False))

    def test_every_hole_must_have_its_place_and_size(self):
        near, beyond = 0.14, 0.16
        for i, hole in enumerate(SWITCH):
            for key in ("x", "y", "width", "height"):
                for step, fits in ((near, True), (-near, True), (beyond, False), (-beyond, False)):
                    if i == 0 and key in "xy":
                        continue
                    changes = {key: dict(x=hole[1], y=hole[2], width=hole[3], height=hole[4])[key] + step}
                    holes = [moved(h, **changes) if h is hole else h for h in SWITCH]
                    self.assertEqual(key_switch(holes, False) is not None, fits, (hole, changes))

    def test_other_holes_and_lands_show_another_or_a_second_part(self):
        for extra in (
            ("3", -1.27, 5.08, 1, 1, True), ("", 0, 5.08, 1, 1, True), ("1", -7, -2.54, 0, 0, True),
            ("1", 20, 20, 1, 1, True), ("", -5.22, 0.3, 1.7, 1.7, False), ("", 5.08, 0, 1.9, 1.9, False),
            ("", 0, -5.9, 3, 3, False), ("", 7.7, 7.7, 1.7, 1.7, False),
        ):  # fmt: skip
            self.assertIsNone(key_switch([*SWITCH, extra], False), extra)

    def test_both_contacts_need_copper_and_their_own_number(self):
        a, b = CONTACTS
        for pair in ((a,), (a, moved(b, number="1")), (a, moved(b, number="")), (a, moved(b, copper=False)), (a, moved(a, number="2"))):
            self.assertIsNone(key_switch([MIDDLE, *pair], False), pair)
        self.assertIsNone(key_switch(CONTACTS, False))
        self.assertIsNone(key_switch([moved(MIDDLE, copper=True, number="3"), *CONTACTS], False))

    def test_cases_from_holes_may_touch_but_not_run_into_each_other(self):
        def placed(x, y, angle=0, offset=0):
            return dict(x=x, y=y, angle=angle), dict(width=10, height=4, offsetX=offset, offset=0)

        one = placed(0, 0)
        for other, both in (
            (placed(9.9, 0), True), (placed(10, 0), False), (placed(0, 3.9), True), (placed(0, 4), False),
            (placed(6.9, 0, 90), True), (placed(7, 0, 90), False), (placed(3, 0, 0, 7), False), (placed(3, 0, 180, 7), True),
            (placed(0, 5, 90, 1.9), True), (placed(0, 5, 90, -2.1), False),
        ):  # fmt: skip
            self.assertEqual(overlapping([one, other]), [one[0], other[0]] if both else [], other)
            for turn in (90, 37):
                spots = [(dict(**local(p["x"], p["y"], -turn), angle=p["angle"] + turn), case) for p, case in (one, other)]
                self.assertEqual(overlapping(spots), [p for p, _ in spots] if both else [], (turn, other))


def written(ref, at, holes, angle=0, back=False, name="Lab:Zed", extra=""):
    """Write a drilled footprint, as KiCad stores it. A rear footprint holds mirrored Y."""
    side, flip = ("B", -1) if back else ("F", 1)
    pads = "".join(
        f'(pad "{n}" {"thru_hole" if copper else "np_thru_hole"} circle (at {x} {flip * y} {angle})'
        f' (size {w + 0.8 * copper} {w + 0.8 * copper}) (drill {w}) (layers "*.Cu" "*.Mask"))'
        for n, x, y, w, _, copper in holes
    )
    return (f'(footprint "{name}" (layer "{side}.Cu") (at {at[0]} {at[1]} {angle})'
            f'(property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS")) {extra} {pads})')  # fmt: skip


LAMP = '(pad "9" smd rect (at {} {}) (size 1 1) (layers "{}.Cu" "{}.Mask"))'


def lamp(ref, x, y, side):
    lands = LAMP.format(0, 0, side, side) + LAMP.format(2, 0, side, side).replace('"9"', '"8"')
    return f'(footprint "Lab:Lamp" (layer "{side}.Cu") (at {x} {y}) (property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS")) {lands})'


class ImportTest(unittest.TestCase):
    def test_the_housing_covers_its_contacts_on_the_face_that_takes_the_switch(self):
        parts, faces, probes, wanted = [], {}, [], []
        whole = (*SWITCH, *PEGS)
        for i, (angle, back) in enumerate((a, b) for a in (0, 90, 180, 37) for b in (False, True)):
            at = 12 + 24 * (i % 4), 15 + 28 * (i // 4)
            faces[f"MX{i}"] = back, at
            parts.append(written(f"MX{i}", at, whole, angle, back))
        board = imported(parts)
        sides = by_name(board), by_name(board["back"])
        for ref, (back, at) in faces.items():
            near, far = sides[back][ref], sides[not back][ref]
            self.assertEqual((near["fit"]["evidence"], near["fit"]["type"]), ("standard-holes", "switch"), ref)
            self.assertNotIn("fit", far)
            for pad in near["pads"]:
                # Beside the hole, on the ring.
                spot = dict(x=pad["x"] + 0.95, y=pad["y"])
                probes += [dict(spot, back=back, padId=None), dict(spot, back=not back, padId=pad["id"])]
                wanted += [None, pad["id"]]
        _, audit = measure(board, probes)
        self.assertEqual([ray["actual"] for ray in audit["rays"]], wanted)

    def test_a_reversible_or_unfitted_footprint_keeps_its_contacts_open_and_a_lamp_shows_through_the_housing(self):
        whole = (*SWITCH, *PEGS)
        both = (*whole, *mirrored(CONTACTS))
        board = imported([
            written("MX1", (15, 15), both, name="Lab:MX_reversible"),
            written("MX2", (40, 15), whole, extra="(attr through_hole dnp)"),
            written("MX3", (65, 15), whole), lamp("D3", 64, 20, "F"),
            written("MX4", (15, 40), whole), lamp("D4", 14, 45, "B"),
            written("MX5", (40, 40), whole), lamp("D5", 48, 40, "F"),
            # A key at the usual distance does not matter, but one in the same place does.
            written("MX6", (84.05, 15), whole), written("MX7", (70, 45), whole), written("MX8", (74, 45), whole, 90),
        ])  # fmt: skip
        front = by_name(board)
        found = {ref: bool(front[ref].get("fit")) for ref in (f"MX{i}" for i in range(1, 9))}
        self.assertEqual(found, dict(MX1=False, MX2=False, MX3=True, MX4=True, MX5=True, MX6=True, MX7=False, MX8=False))
        lamps = [dict(x=x, y=20, back=False, padId=pad["id"]) for x, pad in zip((64, 66), front["D3"]["pads"])]
        _, audit = measure(board, lamps)
        self.assertEqual([ray["actual"] for ray in audit["rays"]], [pad["id"] for pad in front["D3"]["pads"]])
        self.assertFalse(any(p.get("fit") for ref, p in by_name(board["back"]).items() if ref.startswith("MX")))

    def test_places_that_run_into_each_other_are_alternatives(self):
        whole = (*SWITCH, *PEGS)
        for back in (False, True):
            for angle in (0, 90, 180, 270):
                board = imported([
                    # Side by side with a little room, and one key away from the rest.
                    written("MX1", (12, 12), whole, angle, back), written("MX2", (27.62, 12), whole, angle, back),
                    # The next two are too close by a hair.
                    written("MX3", (12, 40), whole, angle, back), written("MX4", (27.58, 40), whole, angle, back),
                    # Corner to corner. Only the turned one reaches the other.
                    written("MX5", (60, 12), whole, angle, back), written("MX6", (78, 12), whole, angle + 45, back),
                    written("MX7", (60, 40), whole, angle, back), written("MX8", (79, 40), whole, angle + 45, back),
                    # On the other face, in the same place as nothing else there.
                    written("MX9", (90, 25), whole, angle, not back),
                ])  # fmt: skip
                near, far = (by_name(side) for side in ((board["back"], board) if back else (board, board["back"])))
                drawn = {ref for ref, part in near.items() if part.get("fit")}
                self.assertEqual(drawn, {"MX1", "MX2", "MX7", "MX8"}, (back, angle))
                self.assertEqual([ref for ref, part in far.items() if part.get("fit")], ["MX9"])


if __name__ == "__main__":
    unittest.main()
