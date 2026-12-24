"""Check the drawn cases of named parts, from invented footprints that do and do not explain their contacts."""

from pathlib import Path
import sys
from time import process_time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from cases import steps
from check_leadless import box, corner_marks, dot, imported, land, leaves_open, placed, points, quad, rectangle, written
from families import family, texts
import named_cases
from named_cases import named_case, redrawn


ALLOWED = dict(named_cases.allowance)


def drawn(
    reference, name, pads, fab=(), silk=(), court=(), description="", blocked=lambda case: False, user=(), targets=()
):  # fmt: skip
    named_cases.allowance.update(left=1_000_000, shapes=5_000)
    said = family(texts(reference, f"Lab:{name}", "", description, "", [], []))
    part = placed(f"Lab:{name}", pads, ref=reference)
    part["layout"] = dict(role="unknown")
    return named_case(part, said, points(fab), points(silk), points(court), blocked, lambda: points(user), lambda: placed("", targets)["pads"])


def free(case, x, y):
    return any(o["x"] < x < o["x"] + o["width"] and o["y"] < y < o["y"] + o["height"] for o in case.get("openings", ()))


FRAME = rectangle(-6, -5, 6, 5)
MARK = land("", 0, 3, 1, 1)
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

    def test_card_drawn_in_its_slot_is_no_part_of_the_holder(self):
        walls = [[(-2, -5), (-6, -5), (-6, 5), (6, 5), (6, -5), (2, -5)]]
        ends = [(-4, -5), (-4, -8.5), (-3.8, -8.9), (-3.4, -9.1), (3.4, -9.1), (3.8, -8.9), (4, -8.5), (4, -5)]
        card = [list(edge) for edge in zip(ends, ends[1:])]
        name = "SD_Card_Holder_Zed"
        for layers in (([*walls, *card], []), ([], [*walls, *card])):
            case = drawn("J4", name, CARD, *layers)
            self.assertEqual(box(case), (0, 0, 12, 10))
            self.assertTrue(all(free(case, *p["at"]) for p in CARD))
        # Another port reaches as far as its drawing, and so does a holder without three square corners.
        self.assertEqual(box(drawn("J4", "Jack_Zed", CARD, [], [*walls, *card]))[3], 14.1)
        slanted = [[(-2, -5), (-6, -5), (-6, 4), (-5, 5), (5, 5), (6, 4), (6, -5), (2, -5)]]
        self.assertEqual(box(drawn("J4", name, CARD, [], [*slanted, *card]))[3], 14.1)
        chamfered = [[(-5, -5), (5, -5), (6, -4), (6, 4), (5, 5), (-5, 5), (-6, 4), (-6, -4), (-5, -5)]]
        detail = drawn("J4", name, CARD, [], [*chamfered, *rectangle(-1, 1, 1, 3)])
        self.assertEqual(box(detail), (0, 0, 12, 10))
        # The user layers can frame more than the part.
        self.assertIsNone(drawn("J4", name, CARD, user=walls))
        # Drilled contacts under the holder stay covered, with and without a card in the slot.
        pins = [land(i + 1, 2.54 * i - 3.81, 2, 1.6, 1.6, 0.9) for i in range(4)]
        for lines in ([*walls, *card], rectangle(-6, -5, 6, 5)):
            for reference in ("J4", "U4"):
                case = drawn(reference, name, pins, lines)
                self.assertEqual(box(case), (0, 0, 12, 10), reference)
                self.assertFalse(any(free(case, *p["at"]) for p in pins), reference)
        # The square detail lies inside a holder that has round corners itself.
        ring = [(-5, -5), (5, -5), (6, -4), (6, 4), (5, 5), (-5, 5), (-6, 4), (-6, -4), (-5, -5)]
        inner = drawn("J4", name, CARD[:7], [ring, *rectangle(-5, -4, 5, 4)])
        self.assertEqual(box(inner), (0, 0, 12, 10))
        # A contact far outside these corners belongs to a larger part.
        self.assertIsNone(drawn("J4", name, [*CARD, land(9, 0, 9, 1, 1)], [], walls))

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


def ringed(*corners):
    return [list(edge) for edge in zip(corners, [*corners[1:], corners[0]])]


# Both contacts run out past the left and right walls of this outline.
TIGHT = rectangle(-3.5, -5, 3.5, 5)
# These span 8 mm.
PINS_NEAR = [land(1, -3, 0, 2, 2, 1.2), land(2, 3, 0, 2, 2, 1.2)]
# A courtyard that steps in around the lands of a jack and passes them on every side.
STEPPED = ringed((-4.5, -4), (4.5, -4), (4.5, 3), (7, 3), (7, 9), (-7, 9), (-7, 3), (-4.5, 3))


class UserLayerTest(unittest.TestCase):
    def test_closed_outline_that_most_lands_cross_is_the_case(self):
        case = drawn("J4", "TerminalBlock_Zed", PINS, user=TIGHT)
        self.assertEqual((case["evidence"], box(case)), ("drilled-user", (0, 0, 7, 10)))
        chip = drawn("U3", "SOT-223", WINGS, user=rectangle(-1.7, -1.5, 1.7, 1.5))
        self.assertEqual((chip["evidence"], box(chip)), ("case-user", (0, 0, 3.4, 3)))
        # A circle can be the coin in a holder or the mark of a hole.
        self.assertIsNone(drawn("BZ1", "Buzzer_Zed", PINS, user=[dot(0, 0, 3.5)]))
        self.assertIsNone(drawn("J4", "Zed", PINS, user=TIGHT))

    def test_room_around_or_between_the_lands_is_no_case(self):
        for note, lines in (
            ("keep-out, mating plug or key spacing", FRAME), ("cable room", rectangle(-6, -5, 6, 40)),
            ("screw head", [dot(-3, 0, 2.4), dot(3, 0, 2.4)]), ("dimension", [[(-3, -9), (3, -9)], [(-3, -9), (-3, 0)]]),
            ("one land crossed", rectangle(-6, -5, 3.5, 5)), ("open corner", TIGHT[:3]), ("elsewhere", rectangle(20, 20, 30, 30)),
        ):  # fmt: skip
            self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, user=lines), note)
        self.assertIsNone(drawn("U3", "SOT-223", WINGS, user=rectangle(-3, -2, 3, 2)))
        self.assertEqual(drawn("U3", "QFN-16", quad(thermal=0), user=rectangle(-2, -2, 2, 2))["width"], 4)
        self.assertIsNone(drawn("U3", "QFN-16", quad(), user=rectangle(-2.6, -2.6, 2.6, 2.6)))
        self.assertIsNone(drawn("U3", "QFN-16", quad(thermal=0), user=rectangle(-2.6, -2.6, 2.6, 2.6)))

    def test_room_around_the_part_does_not_widen_its_outline(self):
        case = drawn("J4", "TerminalBlock_Zed", PINS, user=[*rectangle(-9, -8, 9, 20), *TIGHT])
        self.assertEqual(box(case), (0, 0, 7, 10))

    def test_outlines_that_hide_other_metal_give_no_case(self):
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, user=[*TIGHT, *rectangle(-2.6, -5, 2.6, 5)]))

    def test_detail_of_a_larger_drawing_is_no_case(self):
        row, column = ([land(i + 1, *at, 2.4, 2.4, 1.2) for i, at in enumerate(places)] for places in (
            ((0, 0), (3.5, 0), (7, 0)), ((0, 0), (0, 5), (0, 10))))  # fmt: skip
        body, front = rectangle(-6, -3, 1.5, 13), [*rectangle(1.5, 1.5, 6.5, 8.5), *rectangle(6.5, 3, 16.5, 7)]
        cells = [line for x in (0, 3.5, 7) for line in rectangle(x - 1.4, -3, x + 1.4, 0.75)]
        for reference, name, pads, lines in (
            ("RV1", "Potentiometer_Zed_Lying", column, [*body, *front]),
            ("J1", "TerminalBlock_Zed", row, [*rectangle(-2.25, -3.7, 9.25, 4.6), *cells]),
        ):  # fmt: skip
            self.assertIsNone(drawn(reference, name, pads, user=lines), name)
        # Here the lands cross the body as well.
        zigzag = [column[0], land(2, 2.5, 5, 2.4, 2.4, 1.2), column[2]]
        lines = [*rectangle(-0.1, 2, 5.1, 8), *rectangle(-0.1, -2, 5.1, 12)]
        self.assertEqual(box(drawn("RV1", "Potentiometer_Zed_Lying", zigzag, user=lines)), (2.5, 5, 5.2, 14))

    def test_other_layers_go_first(self):
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, FRAME, user=TIGHT)["evidence"], "drilled-fab")
        self.assertEqual(drawn("J4", "TerminalBlock_Zed", PINS, silk=FRAME, user=TIGHT)["evidence"], "drilled-silk")
        # The outlines on one layer disagree, and another layer cannot settle that.
        for layer in ("fab", "silk"):
            self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, user=TIGHT, **{layer: [*FRAME, *TIGHT]}), layer)

    def test_half_of_the_lands_do_not_prove_an_outline(self):
        lands = [*PINS, land(3, -2, 3, 1, 1, 0.6), land(4, 2, 3, 1, 1, 0.6)]
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", lands, user=TIGHT))
        self.assertIsNotNone(drawn("J4", "TerminalBlock_Zed", lands[:3], user=TIGHT))

    def test_knob_beside_the_lines_of_its_case_is_no_case(self):
        knob, loose = rectangle(-2, -2, 2, 2), [[(-5, -5), (5, -5)], [(-5, 5), (5, 5)]]
        lands = [land(1, -2.6, 0, 1, 1), land(2, 2.6, 0, 1, 1)]
        self.assertEqual(drawn("SW3", "SW_Zed", lands, user=knob)["width"], 4)
        self.assertIsNone(drawn("SW3", "SW_Zed", lands, user=[*knob, *loose]))

    def test_contacts_stay_open_because_the_outline_can_go_around_the_tips_of_the_leads(self):
        feet = [land(i + 1, x, y, 1.55, 1.3) for i, (x, y) in enumerate(((-3.1, -1.85), (3.1, -1.85), (-3.1, 1.85), (3.1, 1.85)))]
        wide = [land(i + 1, -3.15, y, 2, 1.5) for i, y in enumerate((-2.3, 0, 2.3))] + [land(4, 3.15, 0, 2, 3.8)]
        for reference, name, lands, lines in (
            ("J4", "Jack_Zed", PINS, TIGHT), ("J4", "USB_A_Zed", PINS, TIGHT), ("K2", "Relay_Zed", PINS, TIGHT),
            ("SW1", "SW_Push_Zed", feet, rectangle(-3.3, -2.6, 3.3, 2.6)), ("U1", "SOT-223_Zed", wide, rectangle(-3.5, -3.25, 3.5, 3.25)),
        ):  # fmt: skip
            case = drawn(reference, name, lands, user=lines)
            for p in lands:
                (x, y), (w, h) = p["at"], p["size"]
                for u, v in ((x + i * w / 2.1, y + j * h / 2.1) for i in (-1, 0, 1) for j in (-1, 0, 1)):
                    beside = abs(u) > case["width"] / 2 or abs(v) > case["height"] / 2
                    self.assertTrue(beside or free(case, u, v), (name, p["number"]))

    def test_only_a_few_shapes_are_read(self):
        named_cases.allowance.update(ALLOWED)
        self.assertEqual([named_cases.readable(200) for _ in range(26)], [True] * 25 + [False])
        named_cases.allowance["shapes"] = 250
        self.assertEqual([named_cases.readable(n) for n in (201, 200, 60, 50, 1)], [False, True, False, True, False])


class CourtyardTest(unittest.TestCase):
    def test_line_that_most_lands_cross_is_the_case(self):
        case = drawn("J4", "TerminalBlock_Zed", PINS, court=TIGHT)
        self.assertEqual((case["evidence"], box(case)), ("drilled-court", (0, 0, 7, 10)))
        self.assertTrue(all(free(case, *p["at"]) for p in PINS))

    def test_line_that_steps_along_the_part_is_its_case_and_its_clearance(self):
        case = drawn("J4", "Coaxial_Zed", PINS, court=STEPPED)
        self.assertIsNone(case)
        lands = [land(1, -1, 0, 2, 2, 1.2), land(2, 1, 0, 2, 2, 1.2)]
        case = drawn("J4", "BNC_Zed", lands, court=STEPPED)
        self.assertEqual((case["evidence"], box(case)), ("drilled-court", (0, 2.5, 13, 12)))
        for o in case["openings"]:
            self.assertTrue(-6.5 <= o["x"] and o["x"] + o["width"] <= 6.5 and -3.5 <= o["y"] and o["y"] + o["height"] <= 8.5, o)
        # A crystal, an upright one here, and a battery holder have the same clearance.
        self.assertEqual(box(drawn("Y2", "Crystal_Zed", lands, court=STEPPED)), (0, 2.5, 13, 12))
        self.assertEqual(box(drawn("BT1", "BatteryHolder_Zed", lands, court=STEPPED)), (0, 2.5, 13, 12))
        # The clearance of a part that is no connector is half as wide.
        self.assertEqual(box(drawn("K2", "Relay_Zed", lands, court=STEPPED)), (0, 2.5, 13.5, 12.5))
        self.assertTrue(all(free(case, *p["at"]) for p in lands))
        # The box around the line also spans the two notches beside the lands.
        self.assertEqual([free(case, x, y) for x, y in ((-5.5, -1), (5.5, -1), (-5.5, 5), (0, 7))], [True, True, False, False])

    def test_plain_or_doubtful_line_only_limits_a_size(self):
        lands = [land(1, -1, 0, 2, 2, 1.2), land(2, 1, 0, 2, 2, 1.2)]
        near = ringed((-2.5, -1.5), (2.5, -1.5), (2.5, 9), (-2.5, 9), (-2.5, 3), (-2.3, 3))
        for note, court in (
            ("four corners", rectangle(-7, -4, 7, 9)), ("close to the lands", near),
            ("two lines", [*STEPPED, *rectangle(-3, -2, 3, 2)]), ("open line", STEPPED[:-1]),
        ):  # fmt: skip
            self.assertIsNone(drawn("J4", "BNC_Zed", lands, court=court), note)
        self.assertIsNone(drawn("J4", "Zed", lands, court=STEPPED))
        # The part is drawn past the line, so the line is not around all of it.
        self.assertIsNone(drawn("J4", "BNC_Zed", lands, [[(0, -4), (0, -8)]], court=STEPPED))

    def test_stepped_line_must_pass_every_land_clearly_on_three_sides(self):
        lands = [land(1, -1, 0, 2, 2, 1.2), land(2, 1, 0, 2, 2, 1.2)]

        def court(left, top, right, bottom):
            """Leave the given room beside the lands, and a step in one corner."""
            x, y, u, v = -2 - left, -1 - top, 2 + right, 1 + bottom
            return ringed((x, y), (u, y), (u, v), (x + 0.6, v), (x + 0.6, v - 0.6), (x, v - 0.6))

        for room, shown in (
            ((1.01, 1.01, 1.01, 4), True), ((0.5, 1.01, 1.01, 4), True), ((0.99, 0.99, 1.01, 4), False), ((0.5, 0.5, 2, 4), False),
        ):  # fmt: skip
            self.assertEqual(drawn("J4", "BNC_Zed", lands, court=court(*room)) is not None, shown, room)

    def test_line_far_past_the_lands_holds_room_for_a_cable(self):
        for crossing in (False, True):
            for length, shown in ((15.5, True), (16.5, False), (40, False)):
                x = 2.5 if crossing else 5.5
                court = ringed((-x, -4), (x, -4), (x, 3), (2, 3), (2, 1 + length), (-2, 1 + length), (-2, 3), (-x, 3))
                case = drawn("J4", "BNC_Zed", PINS_NEAR, court=court)
                self.assertEqual(case is not None, shown, (crossing, length))

    def test_line_with_many_corners_gives_no_case(self):
        lands = [land(1, -1, 0, 2, 2, 1.2), land(2, 1, 0, 2, 2, 1.2)]
        for corners, shown in ((40, True), (41, False)):
            teeth = [(-7 + 14 * i / (corners - 3), 9 if i % 2 else 8.8) for i in range(corners - 2)]
            case = drawn("J4", "BNC_Zed", lands, court=ringed((-4.5, -4), *teeth, (4.5, -4)))
            self.assertEqual(case is not None, shown, corners)

    def test_clearance_depends_on_the_family(self):
        lands = [land(1, -1, 0, 2, 2, 1.2), land(2, 1, 0, 2, 2, 1.2)]
        for name, width in (
            ("TerminalBlock_Zed", 13), ("SD_Card_Zed", 13), ("FPC_Zed", 13), ("JST_Zed", 13), ("Box_Header_Zed", 13), ("DSUB-9_Female", 13),
            ("USB_A_Zed", 13), ("HDMI_A_Zed", 13), ("Jack_Zed", 13), ("DIN-5_Zed", 13), ("SW_Zed", 13.5),
        ):  # fmt: skip
            case = drawn("SW3" if name == "SW_Zed" else "J4", name, lands, court=STEPPED)
            self.assertEqual(case and case["width"], width, name)
            # The part ends as far inside the line beside the steps, so the free corners reach that far.
            inset = (14 - width) / 2
            for share, bare in ((0.8, True), (1.2, False)):
                at = share * inset
                self.assertEqual([free(case, -4.5 + at, -2), free(case, 5.5, 3 + at)], [bare, bare], (name, share))

    def test_front_of_a_port_may_hang_over_the_edge_of_the_board(self):
        def width(name, right, reference="J4", pads=PINS):
            case = drawn(reference, name, pads, FRAME, court=rectangle(-6.2, -5.2, right, 5.2))
            return case and case["width"]

        self.assertEqual(width("Jack_Zed", 5.2), 11.2)
        self.assertEqual([width(name, 5.2) for name in ("USB_A_Zed", "HDMI_A_Zed", "BNC_Zed", "DIN-5_Zed")], [11.2] * 4)
        self.assertIsNone(width("Jack_Zed", 4.8))
        self.assertIsNone(width("TerminalBlock_Zed", 5.2))
        self.assertIsNone(width("Jack_Zed", 5.2, pads=JACK))
        case = drawn("J4", "Jack_Zed", PINS, user=rectangle(-3.5, -5, 3.5, 5), court=rectangle(-6, -4.2, 6, 5.2))
        self.assertEqual(case["height"], 9.2)
        # A frame on the silkscreen can go around more than the part.
        self.assertIsNone(drawn("J4", "Jack_Zed", PINS, silk=FRAME, court=rectangle(-6.2, -5.2, 5.2, 5.2)))
        self.assertIsNone(drawn("J4", "Jack_Zed", PINS, FRAME, court=rectangle(-5.2, -5.2, 5.2, 5.2)))
        self.assertEqual(width("Jack_Zed", 5.02), 11.2 - 0.18)

    def test_disc_shrinks_into_its_courtyard_and_is_never_cut(self):
        disc = [dot(0, 0, 5)]
        for right, size in ((5.5, 10), (4.8, 9.6), (4.6, None), (4.1, None)):
            case = drawn("J4", "Jack_Zed", PINS, disc, court=rectangle(-5.5, -5.5, right, 5.5))
            self.assertEqual(case and (case["evidence"], *box(case)), size and ("drilled-fab-round", 0, 0, size, size), right)
        shell = drawn("J4", "Jack_Zed", PINS, [*disc, *rectangle(-4, 5, 4, 6)])
        self.assertEqual((shell["evidence"], box(shell)), ("drilled-fab-round", (0, 0, 10, 10)))
        front = [[(-1, -5), (-8, -5)], [(-8, -5), (-8, 5)], [(-8, 5), (-1, 5)]]
        case = drawn("J4", "Jack_Zed", PINS, front, [*disc, [(5, -3), (5, 3)]])
        self.assertEqual((case["evidence"], box(case)), ("drilled-silk-round", (0, 0, 10, 10)))


class CopperTest(unittest.TestCase):
    def sided(self, width, height, name="DSUB-9_Female_Horizontal", drill=1, targets=(), exposed=False, **drawing):
        """Draw a part whose two pads each have their position at the outer end of their copper."""
        named_cases.allowance.update(left=1_000_000, shapes=5_000)
        part = placed(f"Lab:{name}", [land(i + 1, x, 0, width, height, drill) for i, x in enumerate((width / 2 - 4.8, 4.8 - width / 2))], ref="J1")
        for pad, x in zip(part["pads"], (30 - 4.8, 30 + 4.8)):
            pad["x"] = x
            if exposed:
                pad["exposed"] = pad["outline"]
        part["layout"] = dict(role="unknown")
        fab, silk, court, user = (points(drawing.get(key, ())) for key in ("fab", "silk", "court", "user"))
        return named_case(part, family(texts("J1", part["package"], "", "", "", [], [])), fab, silk, court, lambda case: False, lambda: user, lambda: placed("", targets)["pads"])

    def test_contact_whose_copper_lies_beside_its_pad_stays_open(self):
        def broken(half):
            return [[(-half, y), (half, y)] for y in (-5, 5)] + [[(x, y), (x, y * 0.9)] for x in (-half, half) for y in (-5, 5)]

        for height, drawing in ((2, dict(user=rectangle(-4.5, -4, 4.5, 4))), (2, dict(court=rectangle(-4.5, -4, 4.5, 4))), (8.6, dict(silk=broken(4.5)))):
            case = self.sided(3, height, **drawing)
            self.assertIsNotNone(case, drawing)
            for x in (1.85, 3.3, 4.4):
                self.assertTrue(free(case, x, 0) and free(case, -x, 0), (drawing, x))

        # This outline ends past the copper, though a land of that size around the position would cross it.
        self.assertIsNone(self.sided(3, 2, user=rectangle(-5.2, -4, 5.2, 4)))
        self.assertIsNone(self.sided(3, 8.6, silk=broken(5.2)))

    def test_detail_of_a_larger_drawing_is_found_by_its_copper(self):
        named_cases.allowance.update(left=1_000_000, shapes=5_000)
        part = placed("Lab:Potentiometer_Zed_Lying", [land(i + 1, 0, y, 2.4, 2.4, 1.2) for i, y in enumerate((0, 5, 10))], ref="RV1")
        for pad in part["pads"]:
            pad["x"] += 3
        part["layout"] = dict(role="unknown")
        said = family(texts("RV1", part["package"], "", "", "", [], []))
        lines = points([*rectangle(-6, -3, 1.5, 13), *rectangle(1.5, 1.5, 6.5, 8.5), *rectangle(6.5, 3, 16.5, 7)])
        self.assertIsNone(named_case(part, said, [], [], [], lambda case: False, lambda: lines, lambda: []))

    def test_opening_that_other_rules_give_goes_around_the_position_of_the_pad(self):
        case = self.sided(3, 2, fab=rectangle(-6.5, -4, 6.5, 4))
        self.assertEqual([free(case, x, 0) for x in (1.85, 4.8, 6)], [False, True, True])

    def test_port_past_its_courtyard_part_over_a_target_or_drawn_mask_opening_opens_around_both(self):
        hangs, over, bare = dict(court=rectangle(-7, -4.2, 7, 3.5)), dict(targets=[MARK]), dict(exposed=True)
        for name, options, copper in (
            ("Jack_Zed", {}, False), ("Jack_Zed", hangs, True), ("Jack_Zed", over, True), ("USB_A_Zed", hangs, True),
            ("BNC_Zed", hangs, False), ("BNC_Zed", over, False), ("Jack_Zed", bare, True), ("BNC_Zed", bare, False),
        ):  # fmt: skip
            case = self.sided(3, 2, name, 0, fab=rectangle(-6.5, -4, 6.5, 4), **options)
            self.assertEqual([free(case, x, 0) for x in (1.85, 4.8, 6)], [copper, True, True], (name, options))
            # The position of the pad lies past this case, but its copper reaches under it.
            case = self.sided(3, 2, name, 0, fab=rectangle(-3, -4, 3, 4), **options)
            self.assertEqual(free(case, 2.5, 0), copper, (name, options))

    def test_copper_beside_a_pad_opens_but_does_not_move_a_small_case(self):
        def chip(name, pads, reach, user=()):
            """Move the right end of the copper of the first land, but not the position of its pad."""
            named_cases.allowance.update(left=1_000_000, shapes=5_000)
            part = placed(f"Lab:{name}", pads)
            for corner in part["pads"][0]["outline"][0][1:3]:
                corner["x"] += reach
            part["layout"] = dict(role="unknown")
            return named_case(part, family(texts("U3", part["package"], "", "", "", [], [])), [], [], [], lambda case: False, lambda: points(user))

        # The size in the name goes around the middle of the pads, so longer copper hardly moves it.
        lands = quad(4.6, 8, 0.5, 1.2, 0)
        right = max(range(len(lands)), key=lambda i: lands[i]["at"][0])
        lands.insert(0, lands.pop(right))
        self.assertLessEqual(chip("LQFP-32_7x7mm_P0.5mm", lands, 0.4)["offsetX"], 0.1)
        self.assertTrue(free(chip("SOT-223", WINGS, 0.4, rectangle(-1.7, -1.5, 1.7, 1.5)), -1.15, -1))


class DrawingTest(unittest.TestCase):
    def test_silkscreen_that_stops_at_the_lands_still_goes_around(self):
        lands = [land(1, -6, 0, 2, 8), land(2, 6, 0, 2, 8)]
        broken = [[(-6, -5), (6, -5)], [(-6, 5), (6, 5)]]
        broken += [[(x, y), (x, y * 0.9)] for x in (-6, 6) for y in (-5, 5)]
        case = drawn("SW3", "SW_Zed", lands, silk=broken)
        self.assertEqual((case["evidence"], box(case)), ("case-silk", (0, 0, 12, 10)))
        self.assertTrue(all(free(case, *at) for at in ((-5.4, 0), (5.4, 0))))
        # A strip of land past the end of the lines is no wall that anybody drew.
        self.assertIsNone(drawn("SW3", "SW_Zed", lands, silk=[*broken[:2], [(-6, 0), (-6, 0.1)], [(6, 0), (6, 0.1)]]))
        # Without lands in the gaps, the outline is open.
        self.assertIsNone(drawn("SW3", "SW_Zed", [land(1, -3, 0, 2, 2), land(2, 3, 0, 2, 2)], silk=broken))
        self.assertIsNone(drawn("SW3", "SW_Zed", lands, broken))

    def test_knob_alone_is_no_case(self):
        lands = [land(1, -2.5, 0, 1, 1), land(2, 2.5, 0, 1, 1)]
        drawing = [*rectangle(-4, -4, 4, 4)[:3], [(-4, 4), (-4, 1)], [(-4, -1), (-4, -4)], dot(0, 0, 1.8)]
        for reference, name in (("SW3", "SW_Zed"), ("ENC1", "Encoder_Zed")):
            for layer in ("fab", "silk"):
                case = drawn(reference, name, lands, **{layer: drawing})
                self.assertEqual(box(case), (0, 0, 8, 8), (name, layer))
                self.assertTrue(all(free(case, *p["at"]) for p in lands), (name, layer))
        # The body of a lying part holds the contacts, and its shaft is only a line.
        shaft = [[(-4, 3.3), (-4, 12)], [(4, 3.3), (4, 12)], [(-4, 12), (4, 12)]]
        lying = drawn("ENC1", "Encoder_Zed", [land(1, -2, 0, 2, 2, 1.2), land(2, 2, 0, 2, 2, 1.2)], [*rectangle(-4, -3, 4, 3), *shaft])
        self.assertEqual(box(lying), (0, 0, 8, 6))
        self.assertNotIn("openings", lying)
        # A closed outline that fills most of the drawing is the case.
        beside = [land(1, -4.6, 0, 0.6, 1), land(2, 4.6, 0, 0.6, 1)]
        marks = [[(-5, -5), (5, -5)], [(-5, 5), (5, 5)], [(-5, -5), (-5, 5)], [(5, -5), (5, 5)][:1] + [(5, 4.9)]]
        self.assertEqual(drawn("SW3", "SW_Zed", beside, [*rectangle(-4, -4, 4, 4), *marks])["width"], 8)
        # The pin of a socket is no knob.
        self.assertEqual(drawn("J4", "BNC_Zed", lands, drawing)["evidence"], "case-fab-round")

    def test_button_with_lead_tabs_leaves_its_lands_open(self):
        lands = [land(i + 1, x, y, 1, 0.75) for i, (x, y) in enumerate(((-3, -1.9), (3, -1.9), (-3, 1.9), (3, 1.9)))]
        eight = [(0.85, -1.85), (1.85, -0.85), (1.85, 0.85), (0.85, 1.85), (-0.85, 1.85), (-1.85, 0.85), (-1.85, -0.85), (-0.85, -1.85)]
        tabs = [line for x in (-3.25, 2.2) for y in (-2.1, 1.6) for line in rectangle(x, y, x + 1.05, y + 0.5)]
        sides = [[(-1.25, y), (1.25, y)] for y in (-2.55, 2.55)] + [[(x, -1.25), (x, 1.25)] for x in (-2.55, 2.55)]
        case = drawn("SW1", "SW_Push_Zed", lands, [*ringed(*eight), *tabs, *sides])
        for p in lands:
            for i in range(9):
                for j in range(9):
                    x, y = (at + (k - 4) / 9 * size for at, k, size in zip(p["at"], (i, j), p["size"]))
                    covered = case and abs(x) < case["width"] / 2 and abs(y) < case["height"] / 2 and not free(case, x, y)
                    self.assertFalse(covered, (p["number"], i, j))

    def test_frame_of_a_usb_port_hides_the_same_contacts_on_both_layers(self):
        lands = [land(1, -3, 0, 2, 2, 1), land(2, 1, 2, 2, 2, 1)]
        for layer in ("fab", "silk"):
            self.assertNotIn("openings", drawn("J4", "USB_B_Zed", lands, **{layer: FRAME}), layer)

    def test_target_under_a_case_stays_open(self):
        case = drawn("J4", "TerminalBlock_Zed", PINS, FRAME, targets=[MARK, land("", 20, 20, 1, 1)])
        self.assertEqual(len(case["openings"]), 1)
        self.assertTrue(free(case, 0, 3))
        # A frame on the silkscreen does not show that the part covers a mark.
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, silk=FRAME, targets=[MARK]))
        self.assertIsNotNone(drawn("J4", "TerminalBlock_Zed", PINS, silk=FRAME, targets=[land("", 20, 20, 1, 1)]))
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, user=TIGHT, targets=[MARK]))
        self.assertIsNone(drawn("J4", "TerminalBlock_Zed", PINS, court=TIGHT, targets=[MARK]))

    def test_target_without_copper_does_not_hide_the_others(self):
        part, (mark, empty) = placed("Lab:Zed", PINS, ref="J4"), placed("", [MARK, MARK])["pads"]
        empty["outline"] = []
        self.assertEqual(named_cases.touched(part, (-6, -5, 6, 5), [empty, mark]), [(0, 3, 1, 1)])

    def test_target_under_a_small_part_gives_no_case(self):
        outline, mark = rectangle(-1.7, -1.5, 1.7, 1.5), land("", 0, 0, 0.6, 0.6)
        for options in (dict(fab=outline), dict(silk=outline), dict(user=outline)):
            self.assertIsNotNone(drawn("U3", "SOT-223", WINGS, **options), options)
            self.assertIsNone(drawn("U3", "SOT-223", WINGS, targets=[mark], **options), options)
        self.assertIsNone(drawn("U3", "LQFP-32_7x7mm_P0.5mm", quad(4.6, 8, 0.5, 1.2, 0), targets=[mark]))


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
        # Another layer cannot settle that.
        for layer in ("fab", "silk"):
            options = {layer: both, "user": rectangle(-1.7, -1.5, 1.7, 1.5)}
            self.assertIsNone(drawn("U3", "SOT-223", WINGS, **options), layer)
        self.assertEqual(drawn("U3", "SOT-223", WINGS, silk=rectangle(-1.7, -1.5, 1.7, 1.5), user=rectangle(-1.8, -1.5, 1.8, 1.5))["evidence"], "case-silk")

    def test_courtyard_limits_a_small_case(self):
        outline = rectangle(-1.7, -1.5, 1.7, 1.5)
        self.assertIsNotNone(drawn("U3", "SOT-223", WINGS, outline, court=rectangle(-3, -1.5, 3, 1.5)))
        self.assertIsNone(drawn("U3", "SOT-223", WINGS, outline, court=rectangle(-3, -1.4, 3, 1.4)))

    def test_silkscreen_of_a_crystal_goes_before_its_user_layer(self):
        lands = [land(1, -3, 0, 2, 2), land(2, 3, 0, 2, 2)]
        broken = [[(-3, -2), (3, -2)], [(-3, 2), (3, 2)], *([(x, y), (x, y / 1.5)] for x in (-3, 3) for y in (-2, 2))]
        case = drawn("Y2", "Crystal_Zed", lands, silk=broken, user=rectangle(-3.5, -2, 3.5, 2))
        self.assertEqual((case["evidence"], case["width"]), ("case-silk", 6))
        self.assertEqual(drawn("Y2", "Crystal_Zed", lands, user=rectangle(-3.5, -2, 3.5, 2))["evidence"], "case-user")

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

    def test_standard_diode_lies_along_its_lands(self):
        for names, size, top, reach in (
            (("SMA", "DO-214AC"), (4.25, 2.67), 2.14, 2), (("SMB_Standard", "DO214AA"), (4.32, 3.62), 2.29, 2.15),
            (("SMC", "DO-214AB"), (6.86, 5.91), 2.34, 3.4), (("SOD-523",), (1.2, 0.8), 0.6, 0.7),
            (("SOD-123F", "SOD123FL"), (2.6, 1.6), 0.98, 1.5),
        ):  # fmt: skip
            length = size[0] / 3
            ends = [land(1, -reach, 0, length, size[1] * 0.7), land(2, reach, 0, length, size[1] * 0.7)]
            turned = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in ends]
            for name in names:
                case = drawn("D9", name, ends)
                self.assertEqual((box(case), case["depth"]), ((0, 0, *size), top), name)
                self.assertEqual(box(drawn("D9", name, turned)), (0, 0, *size[::-1]), name)
                self.assertIsNone(drawn("J9", name, ends), name)
                far = [dict(p, at=(2 * p["at"][0] + 3 * size[0], 0)) for p in ends]
                self.assertIsNone(drawn("D9", name, [ends[0], far[1]]), name)
        ends = [land(1, -2, 0, 2, 1.8), land(2, 2, 0, 2, 1.8)]
        for name in ("SMA-SMB_Universal", "SMAX", "SMA2", "SOD-128"):
            self.assertIsNone(drawn("D9", name, ends), name)

    def test_standard_transistor_lies_across_its_rows(self):
        three = [land(1, -1.1, -0.95, 1, 0.6), land(2, -1.1, 0.95, 1, 0.6), land(3, 1.1, 0, 1, 0.6)]
        five = [land(i, x, y, 1, 0.6) for i, (x, y) in enumerate([(-1.2, -0.95), (-1.2, 0), (-1.2, 0.95), (1.2, 0.95), (1.2, -0.95)], 1)]
        six = [*five, land(6, 1.2, 0, 1, 0.6)]
        small = [dict(p, at=(p["at"][0] * 0.8, p["at"][1] * 0.68), size=(0.6, 0.4)) for p in three]
        tab = [*(land(i, 1.85, 1.5 * (i - 2), 1.5, 1) for i in (1, 2, 3)), land(2, -1.1, 0, 3, 2), land(2, 0.75, 0, 0.75, 1.5)]
        for name, pads, size, top in (
            ("SOT-23", three, (1.3, 2.9), 1.02), ("SOT23-3", three, (1.3, 2.9), 1.02), ("TSOT-23", three, (1.6, 2.9), 0.92),
            ("SOT-23-5", five, (1.6, 2.9), 1.15),
            ("SOT-23_6", six, (1.6, 2.9), 1.15), ("TSOT-23-6", six, (1.6, 2.9), 0.92),
            ("sc70", small, (1.25, 2), 1), ("SOT-323_SC-70", small, (1.25, 2), 1), ("SOT89-3_Housing", tab, (2.5, 4.5), 1.5),
        ):  # fmt: skip
            for turned in (False, True):
                lands = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in pads] if turned else pads
                case = drawn("U3", name, lands)
                self.assertEqual((case["evidence"], case["depth"]), ("standard-size", top), name)
                self.assertEqual((case["width"], case["height"]), size[::-1] if turned else size, name)
        square = [land(i, x, y, 0.6, 0.4) for i, (x, y) in enumerate([(-0.9, -0.65), (-0.9, 0.65), (0.9, 0.65), (0.9, -0.65)], 1)]
        for name, pads in (("SOT-23-8", three), ("SOT-230", three), ("SOT-23W", three), ("SOT-23", tab), ("SOT-23", six), ("SOT-23-THIN", six), ("SOT-23", five), ("SC-70-4", [*square, land(5, 0, 0, 0.3, 0.3)])):
            self.assertIsNone(drawn("U3", name, pads), name)
        # The largest of three lands is a lead too, so it must run out past the case. A fourth land can be for heat.
        under, case = [*three[:2], land(3, 0.2, 0, 0.8, 1)], rectangle(-1.15, -1.45, 0.75, 1.45)
        self.assertIsNone(drawn("U3", "SOT-143", under, case))
        self.assertIsNotNone(drawn("U3", "SOT-143", [*under, land(4, 1.2, 0, 1, 0.6)], case))
        # SMB is also a bus.
        seated = [land(i, x, y, 1, 0.6) for i, (x, y) in enumerate([(-2.4, -1), (-2.4, 1), (2.4, 1), (2.4, -1)], 1)]
        self.assertIsNone(drawn("U3", "QFN-4_SMB", seated))

    def test_stated_size_takes_no_height_from_a_standard_name(self):
        ends = [land(1, -2, 0, 2, 1.8), land(2, 2, 0, 2, 1.8)]
        self.assertNotIn("depth", drawn("D9", "D_4.6x3.0mm_SMA", ends))

    def test_drawing_of_the_case_goes_before_its_standard_size(self):
        ends = [land(1, -2, 0, 2, 1.8), land(2, 2, 0, 2, 1.8)]
        larger = rectangle(-2.3, -1.5, 2.3, 1.5)
        self.assertEqual(drawn("D9", "SMA", ends, larger)["evidence"], "case-fab")
        self.assertEqual(drawn("D9", "SMA", ends, silk=larger)["evidence"], "standard-size")
        self.assertEqual(drawn("D9", "SMA_4.6x3.0mm", ends, larger)["evidence"], "stated-size")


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

    def test_courtyard_does_not_replace_a_guess(self):
        part = placed("Lab:FPC_Zed", PINS, ref="J4")
        part["layout"] = dict(role="unknown")
        said = family(texts("J4", "Lab:FPC_Zed", "", "", "", [], []))
        self.assertIsNotNone(named_case(part, said, [], [], points(TIGHT), lambda case: False))
        self.assertIs(redrawn(part, self.ROW, said, [], points(TIGHT), lambda case: False), self.ROW)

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
        # Other work on the machine does not count.
        start = process_time()
        for pads in (PINS, many):
            for lines in (nested, spiral, [[(1e6, -1e6), (-1e6, 1e6)]] * 9_000, [[(0, 0), (0, 0)]] * 9_000):
                drawn("J4", "USB_Zed", pads, lines, lines)
                drawn("J4", "USB_Zed", pads, court=lines, user=lines)
                drawn("U3", "QFN-8_9x9mm", pads, lines, lines)
        self.assertLess(process_time() - start, 20)
        self.assertEqual(steps["left"], shared)

    def test_openings_are_few(self):
        scattered = [land(i, i % 9 * 3 - 12, i // 9 * 3 - 12, 0.6, 0.6) for i in range(81)]
        self.assertIsNone(drawn("J4", "USB_Zed", scattered, rectangle(-14, -14, 14, 14)))


USER_LAYERS = """(17 "Dwgs.User" user) (19 "Cmts.User" user) (21 "Eco1.User" user) (23 "Eco2.User" user)
  (27 "Margin" user) (39 "User.1" user) (55 "User.9" user)"""


class KicadTest(unittest.TestCase):
    def test_import_gives_a_standard_package_its_size_on_both_faces(self):
        three = [land(1, -0.7, -0.95, 1, 0.6), land(2, -0.7, 0.95, 1, 0.6), land(3, 1.5, 0, 1, 0.6)]
        ends = [land(1, -1.75, 0, 2.4, 2.3), land(2, 2.55, 0, 2.4, 2.3)]
        parts, turns = [], [(angle, back) for angle in (0, 90, 37) for back in (False, True)]
        for i, (angle, back) in enumerate(turns):
            for letter, name, pads, y in (("Q", "TSOT-23", three, 12), ("D", "SMB_Zed", ends, 30)):
                parts.append(written(f"Lab:{name}", f"{letter}{i}", pads, [], [], (15 + 20 * i, y), angle, back))
        parts = imported(parts)
        for i, (_, back) in enumerate(turns):
            for letter, size in (("Q", (1.6, 2.9)), ("D", (4.32, 3.62))):
                part, rear = parts[f"{letter}{i}"]
                self.assertEqual((rear, part["fit"]["evidence"]), (back, "standard-size"), (letter, i))
                for actual, expected in zip(box(part["fit"]), (-0.4 if back else 0.4, 0, *size)):
                    self.assertAlmostEqual(actual, expected, delta=0.02, msg=(letter, i))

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
            self.assertTrue(leaves_open(parts[reference][0], [parts["R1"][0]]), reference)

    def test_import_draws_a_terminal_block_that_only_its_part_number_names(self):
        pins = [land(i + 1, 3.81 * i - 5.715, 0, 2.1, 2.1, 1.4) for i in range(4)]
        frame = rectangle(-8.2, -4.4, 8.2, 2.8)

        def block(reference, x, angle=0, back=False, number="691321300004", pads=pins, lines=frame):
            return written(f"Lab:{number}", reference, pads, lines, [], (x, 20), angle, back)

        near = written("Lab:R_0603", "R1", [land(1, 0, 0, 1, 1), land(2, 1.6, 0, 1, 1)], [], [], (45, 17), 0, False)
        short = [dict(p, at=(p["at"][0] * 3.5 / 3.81, 0)) for p in pins]
        parts = imported([
            block("J1", 12), block("J2", 27, 90), block("J3", 45), near, block("J4", 67, 30, True), block("J5", 89, 0, True),
            block("J6", 105, 90, number="691361300004"), block("J7", 120, 90, pads=short), block("J8", 135, 90, lines=[]),
        ])  # fmt: skip
        for reference in ("J1", "J2", "J4", "J5"):
            case = parts[reference][0]["fit"]
            self.assertEqual((case["kind"], case["type"], case["evidence"]), ("through", "socket", "drilled-fab"), reference)
            self.assertEqual((case["width"], case["height"]), (16.4, 7.2), reference)
            self.assertNotIn("openings", case, reference)
        for reference in ("J3", "J6", "J7", "J8"):
            self.assertTrue(leaves_open(parts[reference][0], [parts["R1"][0]]), reference)

    def test_import_reads_user_layers_targets_and_drawn_mask_openings(self):
        def block(reference, x, lines, layer, pads=PINS, back=False, extra=""):
            text = written(f"Lab:TerminalBlock_{reference}", reference, pads, lines, [], (x, 20), 90, back)
            return text.replace(f'"{"B" if back else "F"}.Fab"', f'"{layer}"')[:-1] + extra + ")"

        layers = ("Dwgs.User", "Cmts.User", "Eco1.User", "Eco2.User", "User.1", "User.9", "Margin")
        blocks = [block(f"J{i}", 10 + 16 * i, TIGHT, name, back=i % 2 == 1) for i, name in enumerate(layers)]
        crowd = "".join(f'(fp_line (start 0 0) (end 0.{i:03} 1) (stroke (width 0.1) (type solid)) (layer "Dwgs.User"))' for i in range(1, 250))
        blocks.append(block("J7", 122, TIGHT, "Dwgs.User", extra=crowd))
        parts = imported(blocks, USER_LAYERS)
        for i in range(6):
            part, back = parts[f"J{i}"]
            self.assertEqual((part["fit"]["evidence"], box(part["fit"]), back), ("drilled-user", (0, 0, 7, 10), i % 2 == 1), i)
        for reference in ("J6", "J7"):
            self.assertNotIn("fit", parts[reference][0], reference)

        def under(reference, x, number, net=""):
            other = written(f"Lab:Mark_{reference}", reference, [land(number, 0, 0, 1, 1)], [], [], (x, 20), 0, False)
            return other.replace("(layers", f"{net} (layers", 1)

        frame = rectangle(-6, -5, 6, 5)
        mask = '(fp_rect (start -3.4 -0.4) (end -2.6 0.4) (stroke (width 0) (type solid)) (fill solid) (layer "F.Mask"))'
        surface = [land(1, -3, 0, 2, 2), land(2, 3, 0, 2, 2)]
        bare = block("J3", 80, frame, "F.Fab", surface).replace('"F.Cu" "F.Mask" "F.Paste"', '"F.Cu"', 1)
        parts = imported([
            block("J1", 20, frame, "F.Fab"), under("FID1", 20, "~"), block("J2", 50, frame, "F.Fab"), under("TP1", 50, "1"),
            bare[:-1] + mask + ")", block("J4", 110, frame, "F.Fab"), under("FID2", 110, "", '(net 1 "GND")'),
            block("J5", 135, frame, "F.Fab"), under("FID3", 135, ""),
        ], USER_LAYERS)  # fmt: skip
        self.assertTrue(free(parts["J1"][0]["fit"], 0, 0))
        self.assertNotIn("fit", parts["J2"][0])
        self.assertNotIn("fit", parts["J4"][0])
        self.assertTrue(free(parts["J5"][0]["fit"], 0, 0))
        self.assertEqual(parts["J3"][0]["fit"]["evidence"], "case-fab")
        chip = written("Lab:SOT-223", "U3", WINGS, rectangle(-1.7, -1.5, 1.7, 1.5), [], (20, 20), 0, False)
        openings = "".join(
            f'(fp_rect (start {x - 0.4} {y - 0.2}) (end {x + 0.4} {y + 0.2}) (stroke (width 0) (type solid)) (fill solid) (layer "F.Mask"))'
            for x, y in (p["at"] for p in WINGS)
        )
        bare = chip.replace('"F.Cu" "F.Mask" "F.Paste"', '"F.Cu"')[:-1] + openings + ")"
        self.assertEqual(imported([bare])["U3"][0]["fit"]["kind"], "chip")
        # A land that the mask covers is no contact.
        covered = '(pad "9" smd rect (at 0 3) (size 2 2) (layers "F.Cu"))'
        case = imported([block("J1", 20, frame, "F.Fab", extra=covered)], USER_LAYERS)["J1"][0]
        self.assertEqual([p["number"] for p in case["copperOnly"]], ["9"])
        self.assertNotIn("openings", case["fit"])
        # Most of this neighbour's copper lies under the case, beside the position of its pad.
        beside = '(pad "1" smd custom (at 0 0) (size .5 .5) (layers "F.Cu" "F.Mask") (options (clearance outline) (anchor rect)) (primitives (gr_poly (pts (xy 0 -.5) (xy -3 -.5) (xy -3 .5) (xy 0 .5)) (width 0) (fill yes))))'
        # The pad of the second lies under the case, but the middle of its copper does not.
        for x, copper in ((25.5, beside), (24.8, beside.replace("-3", "3"))):
            near = written("Lab:Zed", "X1", [], [], [], (x, 20), 0, False)[:-1] + copper + ")"
            parts = imported([block("J1", 20, frame, "F.Fab"), near], USER_LAYERS)
            self.assertTrue(leaves_open(parts["J1"][0], [parts["X1"][0]]), x)
        # A plated hole and a pair of lands are parts of their own.
        pair = written("Lab:Zed", "X1", [land("", -0.8, 0, 1, 1), land("", 0.8, 0, 1, 1)], [], [], (50, 20), 0, False)
        hole = written("Lab:Zed", "X2", [land("", 0, 0, 1.6, 1.6, 0.8)], [], [], (20, 20), 0, False)
        parts = imported([block("J1", 20, frame, "F.Fab"), hole, block("J2", 50, frame, "F.Fab"), pair], USER_LAYERS)
        for reference, other in (("J1", "X2"), ("J2", "X1")):
            self.assertTrue(leaves_open(parts[reference][0], [parts[other][0]]), reference)


if __name__ == "__main__":
    unittest.main()
