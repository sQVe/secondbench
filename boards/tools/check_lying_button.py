"""Check tactile switches at a right angle, which stand on two tabs behind their contacts."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_housings import housed
from check_leadless import edges, land, rectangle, spun, turned
from check_other_side import on_each_face

# The case and the button of a tactile switch at a right angle, with the two contacts and the two tabs.
BODY = [(-1.5, -2.6), (6, -2.6), (6, 4.1), (5.4, 4.1), (5.4, 1.4), (-0.9, 1.4), (-0.9, 4.1), (-1.5, 4.1), (-1.5, -2.6)]
PRESS = [[(0.5, -2.6), (0.5, -5.9)], [(0.5, -5.9), (4, -5.9)], [(4, -5.9), (4, -2.6)]]
SIDE = [list(ends) for ends in zip(BODY, BODY[1:])] + PRESS
LEGS = [land(1, 0, 0, 1.75, 1.75, 1), land(2, 4.5, 0, 1.75, 1.75, 1), land("", -1.25, 2.5, 2.1, 2.1, 1.3), land("", 5.76, 2.5, 2.1, 2.1, 1.3)]


class ButtonTest(unittest.TestCase):
    NAME = "SW_Tactile_SPST_Angled_Zed"

    def button(self, name=NAME, pads=LEGS, lines=SIDE, **options):
        return housed(name, pads, lines, **options)

    def test_the_case_covers_the_contacts_and_leaves_the_area_between_the_legs(self):
        for angle in (0, 90, 180, 270):
            case = self.button(pads=spun(LEGS, angle), lines=turned(SIDE, angle))
            self.assertEqual((case["kind"], case["type"], case["depth"]), ("neutral", "switch", 7.0))
            (free,) = case["openings"]
            for found, wanted in (
                (edges(case), ((-1.5, -2.6), (6, 4.1))),
                ((free["x"], free["y"], free["x"] + free["width"], free["y"] + free["height"]), ((-0.9, 1.4), (5.4, 4.1))),
            ):
                ends = turned([wanted], angle)[0]
                wanted = [f(p[i] for p in ends) for f, i in ((min, 0), (min, 1), (max, 0), (max, 1))]
                for a, b in zip(found, wanted):
                    self.assertAlmostEqual(a, b, delta=0.001, msg=angle)

    def test_the_name_must_state_a_button_on_its_side(self):
        for name in ("SW_Push_Right_Angle", "Tact_Switch_Angled", "SW_SPST_B3F_Horizontal", "Button_RightAngle"):
            self.assertIsNotNone(self.button(name), name)
        for name in ("SW_Tactile_SPST", "SW_Slide_SPDT_Angled", "Jack_Angled", "SW_SPDT_Angled", "LED_Angled"):
            self.assertIsNone(self.button(name), name)

    def test_pins_and_tabs_must_have_their_places(self):
        one, two, left, right = LEGS
        for pads in (
            [one, two, left], [*LEGS, land(3, 2, 0, 1, 1, 1)], [*LEGS, land("", 2, 3, 1, 1, 1)], [one, dict(two, number="1"), left, right], [one, two, dict(left, number="3"), right],
            [one, dict(two, at=(4.5, 1.5)), left, right], [dict(one, at=(0, -2.7)), two, left, right], [one, dict(two, at=(6.1, 0)), left, right],
            [one, two, dict(left, at=(-0.7, 2.5)), right], [one, two, left, dict(right, at=(6.2, 2.5))], [one, two, left, dict(right, at=(5.7, 1.3))],
            [one, two, left, dict(right, at=(5.7, 4.2))], [dict(p, drill=0) for p in LEGS],
        ):  # fmt: skip
            self.assertIsNone(self.button(pads=pads), pads)
        self.assertIsNone(self.button(slot=True))
        for x, fits in ((-0.81, True), (-0.79, False), (-1.59, True), (-1.61, False)):
            self.assertEqual(self.button(pads=[one, two, dict(left, at=(x, 2.5)), right]) is not None, fits, x)

    def test_the_drawing_must_show_case_legs_and_button(self):
        body, press = SIDE[:8], SIDE[8:]
        wide = [[(x, y) for x, y in line] for line in ([(-1, -2.6), (-1, -5.9)], [(-1, -5.9), (5.5, -5.9)], [(5.5, -5.9), (5.5, -2.6)])]
        short = [[(0.5, -2.6), (0.5, -3)], [(0.5, -3), (4, -3)], [(4, -3), (4, -2.6)]]
        plain = [*rectangle(-1.5, -2.6, 6, 4.1), *press]
        for lines in (body, [*body, *wide], [*body, *short], plain, *[[*body[:i], *body[i + 1 :], *press] for i in range(8)], []):
            self.assertIsNone(self.button(lines=lines), lines)
        for scale, fits in ((7.05, True), (7.95, True), (6.95, False), (8.05, False)):
            grown = [[(x * scale / 7.5, y) for x, y in line] for line in SIDE]
            pads = [dict(p, at=(p["at"][0] * scale / 7.5, p["at"][1])) for p in LEGS]
            self.assertEqual(self.button(pads=pads, lines=grown) is not None, fits, scale)
        for count, fits in ((29, True), (30, False)):
            marks = [[(1, i / 20 - 1), (2, i / 20 - 1)] for i in range(count)]
            self.assertEqual(self.button(lines=SIDE + marks) is not None, fits, count)

    def test_only_what_the_case_covers_must_be_free_of_other_contacts(self):
        for spot in ((2.2, 2.5), (-0.8, 3.9), (2.2, -5)):
            self.assertIsNotNone(self.button(contacts=[spot]), spot)
        for spot in ((2.2, 0), (-1.2, 3), (5.7, 3), (2.2, 1.3), (5.9, -2.5)):
            self.assertIsNone(self.button(contacts=[spot]), spot)
        self.assertIsNone(self.button(court=rectangle(-1.4, -6, 6.1, 4.2)))

    def test_a_leg_as_thin_as_its_metal_still_hides_a_contact(self):
        for leg in (0.05, 0.12, 0.19):
            low, high = -1.5 + leg, 6 - leg
            body = [(-1.5, -2.6), (6, -2.6), (6, 4.1), (high, 4.1), (high, 1.4), (low, 1.4), (low, 4.1), (-1.5, 4.1), (-1.5, -2.6)]
            lines = [list(ends) for ends in zip(body, body[1:])] + PRESS
            pads = [*LEGS[:2], dict(LEGS[2], at=(-1.5, 2.5)), dict(LEGS[3], at=(6, 2.5))]
            self.assertEqual(edges(self.button(pads=pads, lines=lines)), (-1.5, -2.6, 6, 4.1), leg)
            for x, open_ in ((-1.5 + leg / 2, False), (6 - leg / 2, False), (low + 0.01, True), (high - 0.01, True)):
                fit = self.button(pads=pads, lines=lines, contacts=[(x, 3.8)])
                self.assertEqual(fit is not None, open_, (leg, x))


class ImportTest(unittest.TestCase):
    def test_the_case_lies_on_its_own_pins_on_each_face(self):
        for part, where in on_each_face("Lab:" + ButtonTest.NAME, LEGS, SIDE):
            self.assertEqual((round(part["fit"]["width"], 2), round(part["fit"]["height"], 2)), (7.5, 6.7), where)


if __name__ == "__main__":
    unittest.main()
