"""Check the Mini-Fit Jr headers of Molex, whose drawing gives their size."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_housings import housed
from check_leadless import edges, land, rectangle, spun, turn, turned
from check_other_side import on_each_face


class MiniFitTest(unittest.TestCase):
    def pins(self, count=3, pitch=4.2, rows=5.5, way=1, drill=1.4):
        return [land(n + 1, n % count * pitch * way, n // count * rows, 2.7, 3.3, drill) for n in range(2 * count)]

    UPRIGHT, LYING = "Molex_Mini-Fit_Jr_5566-06A_2x03_P4.20mm_Vertical", "Molex_Mini-Fit_Jr_5569-06A2_2x03_P4.20mm_Horizontal"
    UPRIGHT_CASE, LYING_CASE = (-2.7, -2.25, 11.1, 7.35), (-2.7, -13.9, 11.1, -1.1)

    def assertRefused(self, case, message=None):
        """The older rule for upright housings of this maker can still fit a plain drawing, at a height that it estimates."""
        self.assertNotEqual((case or {}).get("depth"), 12.8, message)

    def test_both_types_get_the_size_of_the_maker(self):
        upright = housed(self.UPRIGHT, self.pins(), rectangle(*self.UPRIGHT_CASE))
        self.assertEqual((upright["kind"], upright["evidence"], upright["depth"]), ("socket", "top-entry", 12.8))
        self.assertEqual((edges(upright), upright["pitch"], upright["axis"]), (self.UPRIGHT_CASE, 4.2, 1))
        lying = housed(self.LYING, self.pins(), rectangle(*self.LYING_CASE))
        self.assertEqual((lying["evidence"], lying["depth"], lying["opening"], edges(lying)), ("side-entry", 9.6, -1, self.LYING_CASE))
        for name, count, case in (
            ("Molex_MiniFit-JR-5569-04A2_2x02x4.20mm_Angled", 2, (-2.7, -13.9, 6.9, -1.1)),
            ("Molex_MiniFit-JR-5566-04A_2x02x4.20mm_Straight", 2, (-2.7, -2.25, 6.9, 7.35)),
            ("Molex_Mini-Fit_Jr_5566-02A_2x01_P4.20mm_Vertical", 1, (-2.7, -2.25, 2.7, 7.35)),
        ):
            self.assertEqual(edges(housed(name, self.pins(count), rectangle(*case))), case, name)

    def test_the_first_row_sets_the_direction(self):
        for angle in (0, 90, 180, 270):
            for name, case in ((self.UPRIGHT, self.UPRIGHT_CASE), (self.LYING, self.LYING_CASE)):
                x, y, u, v = case
                pads, lines = spun(self.pins(), angle), turned(rectangle(*case), angle)
                found = housed(name, pads, lines)
                ends = turned([[(x, y), (u, v)]], angle)[0]
                self.assertEqual(edges(found), tuple(round(f(p[i] for p in ends), 3) for f, i in ((min, 0), (min, 1), (max, 0), (max, 1))))
                if name == self.LYING:
                    mouth = turn(0, -1, angle)
                    self.assertEqual(found["opening"], round(mouth[found["axis"]]), angle)
                # The outline on the other side of the pins is not that of this part.
                self.assertIsNone(housed(name, spun(self.pins(), angle + 180), lines), (name, angle))
        # The other face mirrors the numbers.
        self.assertIsNotNone(housed(self.LYING, self.pins(way=-1), rectangle(-11.1, -13.9, 2.7, -1.1)))

    def test_other_types_pins_or_outlines_give_no_case(self):
        lines = rectangle(*self.UPRIGHT_CASE)
        for name in (
            "Molex_Mini-Fit_Jr_5566-06A2_2x03_P4.20mm_Vertical", "Molex_Mini-Fit_Jr_5566-08A_2x03_P4.20mm_Vertical",
            "Molex_Mini-Fit_Jr_5566-06A_2x03_P4.20mm_Horizontal", "Molex_Mini-Fit_Sr_5566-06A_2x03_P4.20mm_Vertical",
            "Molex_Mini-Fit_Jr_5566-06A_2x03_P4.20mm_Vertical_Plug", "Micro-Fit_5566-06A_2x03_P4.20mm_Vertical",
        ):  # fmt: skip
            self.assertRefused(housed(name, self.pins(), lines), name)
        lying = rectangle(*self.LYING_CASE)
        for name in ("Molex_Mini-Fit_Jr_5569-06A1_2x03_P4.20mm_Horizontal", "Molex_Mini-Fit_Jr_5569-06A2_2x03_P4.20mm_Vertical"):
            self.assertIsNone(housed(name, self.pins(), lying), name)
        self.assertIsNone(housed("Molex_Mini-Fit_Jr_5566-06A_2x03_P4.20mm_Horizontal", self.pins(), lying))
        good = self.pins()
        for pads in (
            self.pins(pitch=4.23), self.pins(rows=5.56), self.pins(drill=0), good[:-1], [*good[:-1], dict(good[-1], number="5")],
            [*good[:-1], dict(good[-1], number="")], [*good, land(7, 4, 2, 1, 1, 1)], [*good, good[0]],
        ):  # fmt: skip
            self.assertRefused(housed(self.UPRIGHT, pads, lines))
        swapped = [dict(p, number={"1": "2", "2": "1"}.get(p["number"], p["number"])) for p in good]
        self.assertIsNone(housed(self.LYING, swapped, lying))
        self.assertRefused(housed(self.UPRIGHT, good, lines, slot=True))
        for shift, fits in ((0.28, True), (0.32, False), (-0.28, True), (-0.32, False)):
            for i in range(4):
                case = [v + shift * (i == n) for n, v in enumerate(self.UPRIGHT_CASE)]
                found = housed(self.UPRIGHT, good, rectangle(*case))
                self.assertEqual(found is not None and found["depth"] == 12.8, fits, (i, shift))
        self.assertIsNone(housed(self.UPRIGHT, good, []))
        self.assertIsNone(housed(self.UPRIGHT, good, lines, contacts=[(4, 5)]))
        self.assertIsNone(housed(self.UPRIGHT, good, lines, court=rectangle(-2.7, -2.25, 11.1, 7.0)))


class ImportTest(unittest.TestCase):
    def test_the_case_lies_on_its_own_pins_on_each_face(self):
        lines = rectangle(*MiniFitTest.LYING_CASE)
        for part, where in on_each_face("Lab:" + MiniFitTest.LYING, MiniFitTest().pins(), lines):
            fit = part["fit"]
            self.assertEqual((round(fit["width"], 2), round(fit["height"], 2)), (13.8, 12.8), where)
            # Pins 4 to 6 lie behind pins 1 to 3, and the mouth points the other way.
            place = {p["number"]: (p["x"], p["y"]) for p in part["pads"]}
            way = [(place["1"][k] - place["4"][k]) / 5.5 for k in (0, 1)]
            direction = (fit["opening"], 0) if fit["axis"] == 0 else (0, fit["opening"])
            for a, b in zip(turn(*direction, part["angle"]), way):
                self.assertAlmostEqual(a, b, delta=0.01, msg=where)


if __name__ == "__main__":
    unittest.main()
