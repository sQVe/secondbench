"""Check the drawn cases of named parts, from invented footprints that do and do not explain their contacts."""

from pathlib import Path
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from cases import steps
from check_leadless import box, corner_marks, dot, imported, land, placed, points, quad, rectangle, written
from families import family, texts
import named_cases
from named_cases import named_case, redrawn


def drawn(reference, name, pads, fab=(), silk=(), court=(), description="", blocked=lambda case: False):
    named_cases.allowance["left"] = 1_000_000
    said = family(texts(reference, f"Lab:{name}", "", description, "", [], []))
    part = placed(f"Lab:{name}", pads, ref=reference)
    part["layout"] = dict(role="unknown")
    return named_case(part, said, points(fab), points(silk), points(court), blocked)


def free(case, x, y):
    return any(o["x"] < x < o["x"] + o["width"] and o["y"] < y < o["y"] + o["height"] for o in case.get("openings", ()))


FRAME = rectangle(-6, -5, 6, 5)
PINS = [land(1, -3, 0, 2, 2, 1.2), land(2, 3, 0, 2, 2, 1.2)]
# Two drilled contacts under the case and one that comes out at its right wall.
JACK = [land("S", -3, 0, 2, 2, 1), land("T", 1, 2, 2, 2, 1), land("R", 5.5, 0, 2, 2, 1)]
# A row of surface contacts inside the outline and a drilled mounting leg.
CARD = [*(land(i + 1, i - 3, -3, 0.6, 1.4) for i in range(7)), land("SH", -5.5, 3, 1.6, 1.6, 0.8)]
WINGS = [land(1, -2, -1, 1, 0.6), land(2, -2, 1, 1, 0.6), land(3, 2, 0, 1, 0.6)]


class NamedCaseTest(unittest.TestCase):
    def test_outline_of_a_named_part_is_its_case(self):
        for reference, name in (
            ("J4", "TerminalBlock_Zed"), ("K2", "Relay_Zed"), ("RV1", "Potentiometer_Zed"), ("U3", "Converter_ACDC_Zed"),
        ):  # fmt: skip
            case = drawn(reference, name, PINS, FRAME)
            self.assertEqual((case["kind"], case["evidence"], box(case)), ("through", "drilled-fab", (0, 0, 12, 10)), name)
            self.assertNotIn("openings", case, name)
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, silk=FRAME)["evidence"], "drilled-silk")
        disc = drawn("BZ1", "Buzzer_Zed", PINS, [dot(0, 0, 5)])
        self.assertEqual((disc["evidence"], disc["width"]), ("drilled-fab-round", 10))

    def test_words_that_name_no_such_family_give_no_case(self):
        for reference, name, description in (
            ("J4", "Zed", ""), ("J4", "PinHeader_1x02", ""), ("J4", "PinSocket_1x02", ""), ("Q3", "TO-220-2", ""),
            ("J4", "Terminalblocker", ""), ("K2", "TerminalBlock_Zed", ""), ("J4", "Relay_Shield", ""),
            ("J4", "BoxHeader_USB", ""), ("SW3", "Zed", "goes with a relay"), ("J4", "Zed", "PIN HEADER for a USB hub"),
            ("SW3", "SW_Push_Horizontal", ""), ("J4", "JST_Zed_1x02_Horizontal", ""), ("J4", "Jack_reversible", ""),
        ):  # fmt: skip
            self.assertIsNone(drawn(reference, name, PINS, FRAME, description=description), name)

    def test_outlines_that_hide_other_metal_give_no_case(self):
        narrow = rectangle(-3.5, -5, 3.5, 5)
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, [*FRAME, *narrow]))
        inner = rectangle(-5, -4.5, 5, 4.5)
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, [*FRAME, *inner])["width"], 12)
        # A knob is less than half as large as the part below it.
        knob = drawn("SW3", "SW_Zed", PINS, [*FRAME, dot(0, 0, 2.5)])
        self.assertEqual(knob["width"], 12)

    def test_outline_must_go_around_and_explain_every_contact(self):
        lead = [dot(-3, 0, 2.5), [(-0.5, 0), (3, 0)]]
        for lines in ([], FRAME[:2], FRAME[:3:2], lead, rectangle(-6, -5, 0, 5), rectangle(20, 20, 30, 30)):
            self.assertIsNone(drawn("L4", "Inductor_Zed", PINS, lines))
        ragged = [line for line in FRAME if line[0] != (6, -5)] + [[(6, -5), (6, -3)], [(6, 3), (6, 5)]]
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, ragged)["width"], 12)

    def test_contact_without_proof_stays_open(self):
        jack = drawn("J4", "Jack_Zed", JACK, FRAME)
        self.assertEqual([free(jack, *p["at"]) for p in JACK], [False, False, True])
        # The opening runs out through the wall that the contact crosses.
        (opening,) = jack["openings"]
        self.assertAlmostEqual(opening["x"] + opening["width"], 6)
        self.assertNotIn("openings", drawn("J4", "Jack_Zed_Vertical", JACK, FRAME))
        self.assertNotIn("openings", drawn("K2", "Relay_Zed", JACK, FRAME))

        card = drawn("J4", "SD_Card_Holder_Zed", CARD, FRAME)
        self.assertTrue(all(free(card, *p["at"]) for p in CARD))
        self.assertEqual((card["kind"], len(card["openings"])), ("neutral", 2))

    def test_lying_part_shows_its_pins_even_if_its_name_does_not_say_that_it_lies(self):
        behind = rectangle(-6, -2, 6, 9)
        for reference, name, frame in (
            ("J4", "DSUB-9_Male_Horizontal", FRAME), ("J4", "DE9_Plug", FRAME), ("J4", "DB25_Male", behind),
            ("J4", "IDC-Header_2x05_RA", behind), ("D4", "LED_5mm_RA", behind),
        ):  # fmt: skip
            case = drawn(reference, name, PINS, frame)
            self.assertTrue(all(free(case, *p["at"]) for p in PINS), name)
        for reference, name, frame in (
            ("J4", "DSUB-9_Male_Vertical", FRAME), ("J4", "IDC-Header_2x05", FRAME), ("D4", "LED_5mm", FRAME),
            ("J4", "IDC-Header_2x05_Vertical", behind),
        ):  # fmt: skip
            self.assertNotIn("openings", drawn(reference, name, PINS, frame), name)

    def test_battery_lands_stay_open(self):
        lands = [land(1, -6.5, 0, 2, 4), land(1, 6.5, 0, 2, 4), land(2, 0, 0, 8, 8)]
        case = drawn("BT1", "BatteryHolder_Zed", lands, FRAME)
        self.assertTrue(all(free(case, *at) for at in ((-5.8, 0), (5.8, 0), (0, 0), (3.9, 3.9))))
        self.assertIsNone(drawn("BT1", "BatteryHolder_Zed", [*lands[:2], land(2, 0, 0, 11, 9.5)], FRAME))
        self.assertIsNone(drawn("BT1", "BatteryClip_Zed", [dict(p, number="1") for p in PINS], FRAME))

    def test_contact_in_a_recess_stays_open(self):
        corners = [(-6, -5), (6, -5), (6, 5), (-6, 5), (-6, 2), (-1, 2), (-1, -2), (-6, -2), (-6, -5)]
        notched = [list(edge) for edge in zip(corners, corners[1:])]
        case = drawn("K2", "Relay_Zed", PINS, notched)
        self.assertTrue(case is None or free(case, -3, 0))
        corners[4:8] = [(-6, 1.4), (-1.6, 1.4), (-1.6, -1.4), (-6, -1.4)]
        shallow = [list(edge) for edge in zip(corners, corners[1:])]
        case = drawn("K2", "Relay_Zed", PINS, shallow)
        self.assertEqual([free(case, *p["at"]) for p in PINS], [True, False])

    def test_shell_that_adjoins_the_case_belongs_to_it(self):
        flange = rectangle(-7, 5, 7, 6)
        self.assertEqual(box(drawn("J4", "DIN-5_Zed", PINS, [*FRAME, *flange])), (0, 0.5, 14, 11))
        front = [[(-6, -5), (-9, -5)], [(-9, -5), (-9, 5)], [(-9, 5), (-6, 5)]]
        self.assertEqual(box(drawn("J4", "Jack_Zed", PINS, front, FRAME)), (-1.5, 0, 15, 10))

    def test_courtyard_and_neighbours_limit_a_case(self):
        court = rectangle(-5.8, -5.5, 5.8, 5.5)
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, FRAME, court=court)["width"], 11.6)
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, FRAME, court=rectangle(-5, -5.5, 5, 5.5)))
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, FRAME, blocked=lambda case: True))

    def test_board_on_pins_is_no_module_case(self):
        rows = [land(i + 1, x, i * 2.54 - 8.89, 1.6, 1.6, 1) for x in (-7, 7) for i in range(8)]
        self.assertIsNone(drawn("U3", "Module_Zed", rows, rectangle(-9, -11, 9, 11)))
        self.assertIsNone(drawn("U3", "Module_Zed", PINS, rectangle(-5, -2, 5, 2)))


class SmallCaseTest(unittest.TestCase):
    def test_chip_ends_where_its_leads_come_out(self):
        for name in ("SOT-223", "SOIC-3"):
            case = drawn("U3", name, WINGS, rectangle(-1.7, -1.5, 1.7, 1.5))
            self.assertEqual((case["evidence"], box(case)), ("case-fab", (0, 0, 3.4, 3)), name)
        for frame in (rectangle(-3, -2, 3, 2), rectangle(-1, -1.5, 1, 1.5)):
            self.assertIsNone(drawn("U3", "SOT-223", WINGS, frame))
        self.assertIsNone(drawn("U3", "SOT-223", PINS, FRAME))
        both = [*rectangle(-1.7, -1.5, 1.7, 1.5), *rectangle(-2.6, -1.6, 2.6, 1.6)]
        self.assertIsNone(drawn("U3", "SOT-223", WINGS, both))

    def test_size_in_a_name_needs_contacts_that_agree(self):
        lands = quad(4.6, 8, 0.5, 1.2, 0)
        marks = corner_marks(3.7)
        case = drawn("U3", "LQFP-32_7x7mm_P0.5mm", lands, silk=marks)
        self.assertEqual((case["evidence"], box(case)), ("stated-size", (0, 0, 7, 7)))
        self.assertEqual(box(drawn("U3", "LQFP-32_L7.0-W7.0-P0.50", lands)), (0, 0, 7, 7))
        for name in ("LQFP-32_12x12mm", "LQFP-32_4x4mm", "LQFP-32_7x5mm", "LQFP-32_P0.5mm", "LQFP-32_EP7x7mm"):
            self.assertIsNone(drawn("U3", name, lands), name)

    def test_standard_size_belongs_to_the_named_package(self):
        lands = quad(6.6, 16, 0.5, 1.2, 0)
        self.assertEqual(box(drawn("U3", "QFP50P1200X1200-64", lands)), (0, 0, 10, 10))
        self.assertIsNone(drawn("U3", "QFP80P1200X1200-64", lands))
        ends = [land(1, -2, 0, 2, 1.8), land(2, 2, 0, 2, 1.8)]
        case = drawn("D9", "DO214AC", ends, silk=rectangle(-2.3, -1, 2.3, 1))
        self.assertEqual((case["evidence"], box(case)), ("standard-size", (0, 0, 4.25, 2.67)))
        upright = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in ends]
        self.assertEqual(box(drawn("D9", "DO214AC", upright)), (0, 0, 2.67, 4.25))
        self.assertIsNone(drawn("D9", "D_Zed", ends))


class GuessTest(unittest.TestCase):
    ROW = dict(kind="socket", evidence="anchored-row", width=8, height=3, offsetX=0, offset=0, axis=1, pitch=1, opening=1)

    def redraw(self, estimate, fab, reference="J4"):
        part = placed("Lab:FPC_Zed", CARD, ref=reference)
        part["layout"] = dict(role="unknown")
        said = family(texts(reference, "Lab:FPC_Zed", "", "", "", [], []))
        return redrawn(part, estimate, said, points(fab), [], lambda case: False)

    def test_drawn_outline_replaces_a_size_guessed_from_contacts(self):
        case = self.redraw(self.ROW, FRAME)
        self.assertEqual((case["evidence"], box(case)), ("case-fab", (0, 0, 12, 10)))
        self.assertTrue(all(free(case, *p["at"]) for p in CARD))

    def test_other_cases_stay(self):
        for estimate, fab in ((self.ROW, []), (dict(self.ROW, width=12, height=10), FRAME), (dict(self.ROW, evidence="shield-fab"), FRAME)):
            self.assertIs(self.redraw(estimate, fab), estimate)
        self.assertIs(self.redraw(self.ROW, FRAME, "D9"), self.ROW)


class CostTest(unittest.TestCase):
    def test_hostile_layouts_stay_cheap_and_leave_the_shared_work_alone(self):
        shared = steps["left"]
        many = [land(i, i % 100 - 50, i // 100 - 25, 0.6, 0.6) for i in range(5_000)]
        nested = [line for i in range(2_000) for line in rectangle(-60 - i / 100, -60, 60 + i / 100, 60)]
        spiral = [[(i % 97, i % 89), (i % 83, i % 79)] for i in range(20_000)]
        start = perf_counter()
        for pads in (PINS, many):
            for lines in (nested, spiral, [[(1e6, -1e6), (-1e6, 1e6)]] * 9_000, [[(0, 0), (0, 0)]] * 9_000):
                drawn("J4", "USB_Zed", pads, lines, lines)
                drawn("U3", "QFN-8_9x9mm", pads, lines, lines)
        self.assertLess(perf_counter() - start, 20)
        self.assertEqual(steps["left"], shared)

    def test_openings_are_few(self):
        scattered = [land(i, i % 9 * 3 - 12, i // 9 * 3 - 12, 0.6, 0.6) for i in range(81)]
        self.assertIsNone(drawn("J4", "USB_Zed", scattered, rectangle(-14, -14, 14, 14)))


class KicadTest(unittest.TestCase):
    def test_import_draws_a_named_case_unless_it_hides_a_neighbour(self):
        def card(reference, name, x):
            return written(f"Lab:{name}", reference, CARD, FRAME, [], (x, 20), 90, False)

        chip = [land(1, -0.8, 0, 0.8, 0.9), land(2, 0.8, 0, 0.8, 0.9)]
        near = written("Lab:R_0603", "R1", chip, rectangle(-0.8, -0.4, 0.8, 0.4), [], (70, 22), 0, False)
        parts = imported([card("J1", "SD_Card_Zed", 20), card("J2", "Zed", 45), card("J3", "SD_Card_Zed", 70), near])
        case = parts["J1"][0]["fit"]
        self.assertEqual((case["kind"], case["type"], case["evidence"]), ("neutral", "socket", "case-fab"))
        self.assertTrue(all(free(case, *p["at"]) for p in CARD))
        for reference in ("J2", "J3"):
            self.assertNotIn("fit", parts[reference][0], reference)


if __name__ == "__main__":
    unittest.main()
