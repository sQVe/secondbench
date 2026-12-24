"""Check the cases of parts that only their drawing shows, from invented footprints."""

from pathlib import Path
import sys
from time import process_time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from cases import steps
from check_leadless import box, dot, imported, land, leaves_open, placed, points, rectangle, written
from check_named_cases import CARD, FRAME, PINS, free
from families import texts
import named_cases
from named_cases import unnamed_case

LOW = rectangle(-6, -4.5, 6, 4.5)


def drawn(reference, name, pads, fab=(), silk=(), court=(), others=(), user=(), targets=()):
    named_cases.allowance.update(left=1_000_000, shapes=5_000)
    said = texts(reference, f"Lab:{name}", "", "", "", [], [])
    part = placed(f"Lab:{name}", pads, ref=reference)
    part["layout"] = dict(role="unknown")
    beneath = placed("", others)["pads"] if others else []
    return unnamed_case(
        part, said, points(fab), points(silk), points(court), lambda case: {1: beneath} if others else {},
        lambda: points(user), lambda: placed("", targets)["pads"] if targets else [],
    )  # fmt: skip


def pins(count, pitch=2.54, rows=1):
    return [land(r * count + i + 1, (i - (count - 1) / 2) * pitch, r * pitch, 1.7, 1.7, 1) for r in range(rows) for i in range(count)]


class UnnamedCaseTest(unittest.TestCase):
    def test_a_clear_outline_is_the_case_and_every_contact_stays_open(self):
        for pads, kind in ((PINS, "through"), (CARD, "neutral")):
            for layers in (dict(fab=FRAME), dict(silk=FRAME)):
                case = drawn("J4", "1770940", pads, **layers)
                self.assertEqual((case["kind"], box(case)), (kind, (0, 0, 12, 10)))
                self.assertTrue(all(free(case, *p["at"]) for p in pads))
        for lines in ([], FRAME[:2], rectangle(20, 20, 30, 30)):
            self.assertIsNone(drawn("J4", "1770940", PINS, lines))

    def test_bare_contacts_and_marks_are_no_part(self):
        for reference, name in (
            ("JP4", "Zed"), ("TP4", "Zed"), ("H4", "Zed"), ("J4", "PinHeader_1x02"), ("J4", "SolderJumper"), ("J4", "SolderWire"), ("J4", "Pogo_Zed"),
            ("J4", "TC2030_Zed"), ("J4", "Wire_Pads"), ("U4", "Zed_reversible"), ("G4", "Logo"),
        ):  # fmt: skip
            self.assertIsNone(drawn(reference, name, PINS, FRAME), (reference, name))
        self.assertIsNone(drawn("J4", "Zed", [dict(p, number="1") for p in PINS], FRAME))

    def test_a_line_close_around_pins_shows_a_header(self):
        for pads, reach in ((pins(4), 1.27), (pins(6, 2, 2), 1), (pins(3, 1.27), 0.7), (pins(4, 2.55), 1.3)):
            xs, ys = ([p["at"][i] for p in pads] for i in (0, 1))
            close = min(xs) - reach, min(ys) - reach, max(xs) + reach, max(ys) + reach
            self.assertIsNone(drawn("J4", "Zed", pads, rectangle(*close)))
            wide = close[0], close[1] - 2, close[2], close[3]
            self.assertIsNotNone(drawn("J4", "Zed", pads, rectangle(*wide)))
            self.assertIsNone(drawn("J4", "Zed_Horizontal", pads, rectangle(*wide)))
        # Two pins alone are the leads of a part.
        self.assertIsNotNone(drawn("C4", "Zed", [land(1, -1, 0, 1.2, 1.2, 0.6), land(2, 1, 0, 1.2, 1.2, 0.6)], [dot(0, 0, 2.5)]))

    def test_two_rows_of_sockets_wait_for_a_board(self):
        rows = [land(i + 1, 2.54 * (i % 3), 10 * (i // 3), 1.7, 1.7, 1) for i in range(6)]
        frame = rectangle(-5, -1.5, 10, 11.5)
        self.assertIsNone(drawn("U4", "PinSocket_2x03", rows, frame))
        self.assertIsNone(drawn("U4", "Zed_Female_Headers", rows, frame))
        self.assertIsNotNone(drawn("U4", "Zed", rows, frame))
        fine = [land(i + 1, 1.27 * (i % 3), 5.08 * (i // 3), 0.8, 0.8, 0.5) for i in range(6)]
        self.assertIsNone(drawn("U4", "PinSocket_2x03", fine, frame))

    def test_lands_on_one_spot_do_not_stop_the_import(self):
        for count in (2, 3, 20):
            for drill in (0, 0.8):
                stacked = [land(i + 1, 0, 0, 1, 1, drill) for i in range(count)]
                self.assertTrue(free(drawn("J4", "Zed", stacked, FRAME) or dict(openings=[dict(x=-1, y=-1, width=2, height=2)]), 0, 0))

    def test_silkscreen_around_or_between_few_lands_is_no_case(self):
        ends = [land(1, -2, 0, 1.2, 1.4), land(2, 2, 0, 1.2, 1.4)]
        for frame in (rectangle(-3, -1.2, 3, 1.2), rectangle(-1.2, -1.2, 1.2, 1.2), rectangle(-2.5, -1.2, 2.1, 1.2)):
            self.assertIsNone(drawn("D4", "Zed", ends, silk=frame))
        self.assertEqual(box(drawn("D4", "Zed", ends, silk=rectangle(-2, -1.2, 2, 1.2))), (0, 0, 4, 2.4))
        self.assertEqual(box(drawn("D4", "Zed", ends, rectangle(-3, -1.2, 3, 1.2))), (0, 0, 6, 2.4))

    def test_only_a_deep_grid_of_lands_stays_covered(self):
        def grid(rows, *more):
            return [*(land(f"{i}.{j}", i - 3.5, j - rows / 2 + 0.5, 0.5, 0.5) for i in range(8) for j in range(rows)), *more]

        peg = land("P", 0, 4, 1, 1, 0.8)
        case = drawn("J4", "Zed", grid(6, peg), FRAME)
        self.assertEqual([free(case, *p["at"]) for p in grid(6, peg)], [False] * 48 + [True])
        ring = [p for p in grid(6) if abs(p["at"][0]) > 3 or abs(p["at"][1]) > 2]
        banks = [land(f"{i}.{j}", s * (3.5 + i), s * (2.5 + j), 0.5, 0.5) for s in (1, -1) for i in (0, 1) for j in (0, 1)]
        close = [land("", s * (0.5 + i), s * (0.5 + j), 0.5, 0.5) for s in (1, -1) for i, j in ((0, 0), (0, 0), (0, 1), (1, 0), (1, 1))]
        for pads in (grid(2), ring, [dict(p, number=str(i)) for i, p in enumerate(close)], [dict(p, number=str(i)) for i, p in enumerate(banks)]):
            case = drawn("J4", "Zed", pads, FRAME)
            self.assertTrue(all(free(case, *p["at"]) for p in pads))

    def test_a_part_over_others_leaves_their_lands_open(self):
        under = [land(1, -1, -3, 0.8, 0.9), land(2, 1, -3, 0.8, 0.9)]
        case = drawn("U4", "Zed", PINS, FRAME, others=under)
        self.assertTrue(all(free(case, *p["at"]) for p in (*PINS, *under)))
        # Farther out the outline can show something beside the part.
        far = rectangle(-6, -5, 6, 20)
        self.assertIsNone(drawn("U4", "Zed", PINS, far, others=under))
        self.assertIsNotNone(drawn("BT4", "BatteryHolder_Zed", PINS, far, others=under))
        # Copper that only its edge reaches does not make the outline doubtful.
        edge = drawn("U4", "Zed", PINS, far, others=[land(1, 6.3, 0, 1, 1)])
        self.assertTrue(free(edge, 5.9, 0))
        many = [land(i, i % 9 * 1.2 - 5, i // 9 * 1.2 - 4.5, 0.9, 0.9) for i in range(72)]
        self.assertIsNone(drawn("U4", "Zed", PINS, FRAME, others=many))

    def test_the_courtyard_limits_the_case(self):
        self.assertIsNone(drawn("J4", "Zed", PINS, FRAME, court=rectangle(-4, -4, 4, 4)))
        self.assertIsNotNone(drawn("J4", "Zed", PINS, FRAME, court=rectangle(-6.25, -5.25, 6.25, 5.25)))

    def test_hostile_layouts_stay_cheap_and_leave_the_shared_work_alone(self):
        shared = steps["left"]
        many = [land(i, i % 100 - 50, i // 100 - 25, 0.6, 0.6, 0.3 * (i % 2)) for i in range(5_000)]
        nested = [line for i in range(2_000) for line in rectangle(-60 - i / 100, -60, 60 + i / 100, 60)]
        start = process_time()
        for pads in (PINS, many):
            for lines in (nested, rectangle(-60, -60, 60, 60)):
                drawn("J4", "Zed", pads, lines, lines, others=many, user=lines)
        self.assertLess(process_time() - start, 20)
        self.assertEqual(steps["left"], shared)


class KicadTest(unittest.TestCase):
    def test_import_draws_the_outline_on_both_faces_and_over_a_neighbour(self):
        for corner in ((0, 0), (-90, -70)):
            with self.subTest(corner=corner):
                self.check_import(corner)

    def check_import(self, corner):
        def part(reference, x, angle=0, back=False, name="1770940", lines=FRAME):
            return written(f"Lab:{name}", reference, PINS, lines, [], (x, 20), angle, back)

        near = written("Lab:R_0603", "R1", [land(1, 0, 0, 0.8, 0.9), land(2, 1.6, 0, 0.8, 0.9)], [], [], (69, 17), 0, False)
        spare = written("Lab:R_0603", "R2", [land(1, 0, 0, 0.8, 0.9), land(2, 1.6, 0, 0.8, 0.9)], [], [], (69, 23), 0, False)
        spare = spare.replace("(pad", "(attr smd dnp) (pad", 1)
        parts = imported([
            part("J1", 12), part("J2", 30, 90), part("J3", 50, 37, True), part("J4", 70, lines=LOW), near, spare,
            part("J5", 90, name="PinHeader_1x02"), part("J6", 110, lines=[]),
            # The middle of this long land lies far from the case above its end.
            part("J7", 20, lines=LOW).replace("(at 20 20 0)", "(at 20 45 0)"),
            written("Lab:Zed", "X7", [land(1, 0, 0, 24, 1)], [], [], (36, 48), 0, False),
            # The next one crosses the whole case.
            part("J8", 60, lines=LOW).replace("(at 60 20 0)", "(at 75 45 0)"),
            written("Lab:Zed", "X8", [land(1, 0, 0, 24, 1)], [], [], (75, 48), 0, False),
        ], corner=corner)  # fmt: skip
        for reference in ("7", "8"):
            crossed = parts[f"J{reference}"][0]
            self.assertTrue("fit" in crossed and leaves_open(crossed, [parts[f"X{reference}"][0]]), reference)
        for reference in ("J1", "J2", "J3", "J4"):
            case = parts[reference][0]["fit"]
            height = 9 if reference == "J4" else 10
            self.assertEqual((case["evidence"], case["width"], case["height"]), ("drilled-fab", 12, height), reference)
            self.assertTrue(all(free(case, *p["at"]) for p in PINS), reference)
        case = parts["J4"][0]["fit"]
        self.assertTrue(free(case, -1, -3) and free(case, 0.6, -3))
        # A part that is not fitted shows its lands as well.
        self.assertTrue(free(case, -1, 3) and free(case, 0.6, 3))
        for reference in ("J5", "J6"):
            self.assertNotIn("fit", parts[reference][0], reference)


if __name__ == "__main__":
    unittest.main()
