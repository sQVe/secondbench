"""Check two-terminal bodies on invented chips: which sizes their lands accept, and which stay without a body."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_leadless import ANGLES, box, estimate, imported, land, rectangle, turn, written

LIBRARIES = ("", "Lab:", "Resistor_SMD:", "Package_DFN_QFN:")


def pair(center, length, width):
    return [land(1, -center, 0, length, width), land(2, center, 0, length, width)]


def upright(pads):
    return [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in pads]


# Lands from KiCad's own footprints, keyed by the metric code of the chip they hold.
LANDS = {
    "0402": pair(0.25, 0.4, 0.3),
    "0603": pair(0.32, 0.46, 0.4),
    "1005": pair(0.51, 0.54, 0.64),
    "1608": pair(0.825, 0.8, 0.95),
    "2012": pair(0.9125, 1.025, 1.4),
    "3216": pair(1.4625, 1.125, 1.75),
}


class PassiveTest(unittest.TestCase):
    def assertBody(self, fit, kind, width, height, evidence="size-code"):
        self.assertIsNotNone(fit)
        self.assertEqual((fit["kind"], fit["evidence"]), (kind, evidence))
        for actual, expected in zip(box(fit), (0, 0, width, height)):
            self.assertAlmostEqual(actual, expected, delta=0.011)

    def test_code_sizes_a_chip_on_lands_that_hold_it(self):
        for item, ref, kind in (
            ("R0603", "R7", "resistor"),
            ("C0603", "C7", "capacitor"),
            ("L0603", "L7", "inductor"),
            ("CAP_0603_HandSoldering", "C7", "capacitor"),
            ("FB_0603_1608Metric", "FB7", "inductor"),
            ("LED-0603", "D7", "led"),
            ("LED0603-RD", "BUSY1", "led"),
            ("0603", "F7", "resistor"),
            ("R_1608Metric", "R7", "resistor"),
            ("RESC1608X55N", "R7", "resistor"),
            ("RESC0603", "R7", "resistor"),
            ("CAPC0603", "C7", "capacitor"),
            ("0603R", "R7", "resistor"),
            ("0603FUSE", "F7", "resistor"),
            ("0603LED", "D7", "led"),
            ("ntc_0603", "TH7", "resistor"),
        ):
            for library in LIBRARIES:
                for angle in ANGLES:
                    with self.subTest(item=item, library=library, angle=angle):
                        fit = estimate(library + item, LANDS["1608"], ref=ref, angle=angle)
                        self.assertBody(fit, kind, 1.6, 0.8)

    def test_lands_choose_between_inch_and_metric(self):
        for code, inch, metric in (("0402", "1005", "0402"), ("0603", "1608", "0603")):
            for lands, size in ((inch, inch), (metric, metric)):
                width, height = (int(size[:2]) / 10, int(size[2:]) / 10)
                self.assertBody(estimate(f"Lab:C{code}", LANDS[lands], ref="C1"), "capacitor", width, height)
        self.assertIsNone(estimate("Lab:C0402_1005Metric", LANDS["0402"], ref="C1"))
        self.assertIsNone(estimate("Lab:C0201_0603Metric", LANDS["1608"], ref="C1"))

    def test_code_that_fits_both_ways_is_refused_until_a_drawing_decides(self):
        both = pair(0.56, 0.78, 0.685)
        self.assertIsNone(estimate("Lab:R0603", both, ref="R1"))
        self.assertBody(estimate("Lab:R_0201_0603Metric", both, ref="R1"), "resistor", 0.6, 0.3)
        self.assertBody(estimate("Lab:R_1608Metric", both, ref="R1"), "resistor", 1.6, 0.8)
        for width, height in ((1.6, 0.8), (0.6, 0.3)):
            drawn = rectangle(-width / 2, -height / 2, width / 2, height / 2)
            self.assertBody(estimate("Lab:R0603", both, drawn, ref="FB1"), "inductor", width, height, "fabrication")

    def test_code_goes_before_a_drawing_that_is_only_too_narrow(self):
        narrow = rectangle(-1, -0.45, 1, 0.45)
        for item, ref, kind in (("L_0805_2012Metric", "L2", "inductor"), ("R0805", "FB1", "inductor"), ("C0805", "C1", "capacitor")):
            for angle in ANGLES:
                self.assertBody(estimate(f"Lab:{item}", LANDS["2012"], narrow, ref=ref, angle=angle), kind, 2, 1.25)
        turned = [[(y, x) for x, y in line] for line in narrow]
        self.assertBody(estimate("Lab:L_0805_2012Metric", upright(LANDS["2012"]), turned, ref="L2"), "inductor", 1.25, 2)
        for reason, drawn in (
            ("too wide", rectangle(-1, -0.8, 1, 0.8)),
            ("too short", rectangle(-0.8, -0.45, 0.8, 0.45)),
            ("beside the lands", rectangle(-1, -0.25, 1, 0.65)),
        ):
            fit = estimate("Lab:L_0805_2012Metric", LANDS["2012"], drawn, ref="L2")
            self.assertNotEqual((fit or {}).get("evidence"), "size-code", reason)

    def test_lands_that_do_not_hold_the_code_leave_no_body(self):
        for code, lands in (("0402", "3216"), ("1206", "1608"), ("0805", "0603"), ("2512", "2012")):
            for library in LIBRARIES:
                for item in (f"R{code}", f"RES_{code}"):
                    for pads in (LANDS[lands], upright(LANDS[lands])):
                        self.assertIsNone(estimate(library + item, pads, ref="R1"), (library, item, lands))
        uneven = [land(1, -0.825, 0, 0.8, 0.95), land(2, 1.2, 0, 1.55, 0.95)]
        self.assertIsNone(estimate("Lab:R0603", uneven, ref="R1"))
        shifted = [land(1, -0.825, -0.2, 0.8, 0.95), land(2, 0.825, 0.2, 0.8, 0.95)]
        self.assertIsNone(estimate("Lab:R0603", shifted, ref="R1"))

    def test_code_of_the_next_size_does_not_hide_a_land(self):
        for code, lands in (("0805", "1608"), ("0603", "1005"), ("1005", "0603")):
            self.assertIsNone(estimate(f"Lab:C{code}", LANDS[lands], ref="C1"), (code, lands))
        level = pair(0.5, 0.6, 0.8)
        self.assertIsNone(estimate("Lab:R0603", level, ref="R1"))

    def test_lands_out_of_proportion_leave_no_body(self):
        touching, long, broad = pair(1.0, 1.9, 1.7), pair(2, 3.2, 0.95), pair(0.825, 0.8, 2.5)
        for item, lands in (("R1206", touching), ("R0603", long), ("R0603", broad)):
            self.assertIsNone(estimate(f"Lab:{item}", lands, ref="R1"), item)

    def test_chip_lies_along_its_lands(self):
        for angle in ANGLES:
            fit = estimate("Lab:C0603", upright(LANDS["1608"]), ref="C1", angle=angle)
            self.assertBody(fit, "capacitor", 0.8, 1.6)
            self.assertEqual(fit["axis"], 1)

    def test_half_a_millimetre_of_land_holds_a_long_chip(self):
        for angle in ANGLES:
            fit = estimate("Lab:R_2512_MM", pair(3.15, 1.2, 3.4), ref="R42", angle=angle)
            self.assertBody(fit, "resistor", 6.3, 3.2)
        # Exactly 0.5 mm here, which floating point turns into a little less.
        self.assertBody(estimate("Lab:R2512", pair(3.2, 1.1, 3.4), ref="R42"), "resistor", 6.3, 3.2)
        self.assertIsNone(estimate("Lab:R2512", pair(3.3, 1.2, 3.4), ref="R42"))
        self.assertIsNone(estimate("Lab:R1206", pair(1.95, 1.2, 1.75), ref="R1"))

    def test_moulded_capacitor_may_have_narrow_lands(self):
        lands = pair(3.1, 2.4, 2.4)
        self.assertBody(estimate("Lab:C2917", lands, ref="C1"), "capacitor", 7.3, 4.3)
        self.assertBody(estimate("Lab:CP_EIA-7343-31", lands, ref="C1"), "capacitor", 7.3, 4.3)
        self.assertIsNone(estimate("Lab:R2917", lands, ref="R1"))
        self.assertIsNone(estimate("Lab:C0805", pair(0.95, 1, 0.8), ref="C1"))

    def test_lands_narrower_than_the_code_keep_the_estimate_from_the_lands(self):
        narrow = pair(1.4625, 1.125, 2.0)
        for item, ref, kind, lands in (
            ("C1210", "C1", "capacitor", narrow),
            ("R1210", "R1", "resistor", narrow),
        ):
            for angle in ANGLES:
                for pads in (lands, upright(lands)):
                    fit = estimate(f"Capacitor_SMD:{item}", pads, ref=ref, angle=angle)
                    size = (2.925, 0.9 * lands[0]["size"][1])
                    self.assertBody(fit, kind, *(size if pads is lands else size[::-1]), "paired-pads")
        for breadth in (3.7, 3.84):
            for pads in (pair(1.4625, 1.125, breadth), upright(pair(1.4625, 1.125, breadth))):
                self.assertIsNone(estimate("Resistor_SMD:R1206", pads, ref="R1"), breadth)
        self.assertIsNone(estimate("Lab:C1210", narrow, ref="C1"))
        case = rectangle(-1, -0.6, 1, 0.6)
        self.assertIsNone(estimate("Capacitor_SMD:C1210", narrow, silk=case, ref="C1"))
        self.assertIsNone(estimate("Capacitor_SMD:C1812", narrow, ref="C1"))

    def test_size_stated_twice_counts_once(self):
        lands, case = pair(1.55, 1.3, 2.4), rectangle(-1.75, -1.4, 1.75, 1.4)
        for item in ("CAP-SMD_3.5x2.8mm_L3.5-W2.8", "CAP-SMD_2.8x3.5mm_L3.5-W2.8"):
            fit = estimate(f"Lab:{item}", lands, silk=case, ref="C1")
            self.assertBody(fit, "capacitor", 3.5, 2.8, "stated-size")
        self.assertIsNone(estimate("Lab:CAP-SMD_3.5x2.5mm_L3.5-W2.8", lands, silk=case, ref="C1"))

    def test_drawing_of_another_size_keeps_its_own_body(self):
        far = rectangle(-1.25, -1, 1.25, 1)
        fit = estimate("Lab:R0603", LANDS["1608"], far, ref="R1")
        self.assertBody(fit, "resistor", 2.5, 2, "fabrication")

    def test_two_codes_that_disagree_leave_no_body(self):
        for item in ("R0402_0603", "R0603_2012Metric", "C0603_0805"):
            self.assertIsNone(estimate(f"Lab:{item}", LANDS["1608"], ref=item[0] + "1"), item)

    def test_digits_inside_another_word_are_not_a_code(self):
        names = "0603X 0603RC RESX0603 SRN0603 Vendor_XC0603 ACL0603A R_Vendor_0603 C10603 SMR06030 PAD0603 XRESC1608X55N"
        for item in names.split():
            for ref in ("R1", "C1", "L1", "FB1"):
                self.assertIsNone(estimate(f"Lab:{item}", LANDS["1608"], ref=ref), (item, ref))
        self.assertIsNone(estimate("R0603:Custom", LANDS["1608"], ref="R1"))

    def test_other_part_types_are_not_chips(self):
        for item in ("R0603_Array", "C0603_Trimmer", "R0603_MELF", "R0603_Socket"):
            self.assertIsNone(estimate(f"Lab:{item}", LANDS["1608"], ref="R1"), item)
        for ref in ("J1", "SW1", "Q1", "U1", "TP1", "JP1", "D1"):
            self.assertIsNone(estimate("Lab:C0603", LANDS["1608"], ref=ref), ref)
        drilled = [dict(p, drill=0.4) for p in LANDS["1608"]]
        self.assertNotEqual((estimate("Lab:R0603", drilled, ref="R1") or {}).get("evidence"), "size-code")

    def test_silkscreen_case_can_only_contradict_a_code(self):
        around = rectangle(-1.5, -0.7, 1.5, 0.7)
        self.assertBody(estimate("Lab:R0603", LANDS["1608"], silk=around, ref="R1"), "resistor", 1.6, 0.8)
        near = rectangle(-0.85, -0.45, 0.85, 0.45)
        self.assertBody(estimate("Lab:R0603", LANDS["1608"], silk=near, ref="R1"), "resistor", 1.6, 0.8)
        smaller = rectangle(-0.5, -0.25, 0.5, 0.25)
        self.assertIsNone(estimate("Lab:R0603", LANDS["1608"], silk=smaller, ref="R1"))

    def test_drawing_that_agrees_with_the_code_names_the_part(self):
        case = rectangle(-0.8, -0.4, 0.8, 0.4)
        for item, ref, kind in (
            ("L_0603_1608Metric", "FB1", "inductor"),
            ("L_1.6x0.8mm", "L1", "inductor"),
            ("R_0603_1608Metric", "L1", "inductor"),
            ("Fuse_0603_1608Metric", "F1", "resistor"),
            ("LED_0603_1608Metric", "D1", "led"),
        ):
            for angle in ANGLES:
                fit = estimate(f"Lab:{item}", LANDS["1608"], case, ref=ref, angle=angle)
                self.assertBody(fit, kind, 1.6, 0.8, "fabrication")
        near = rectangle(-0.85, -0.45, 0.85, 0.45)
        self.assertBody(estimate("Lab:L_0603", LANDS["1608"], near, ref="FB1"), "inductor", 1.7, 0.9, "fabrication")
        for other in (rectangle(-1.25, -1, 1.25, 1), rectangle(-0.5, -0.4, 1.1, 0.4)):
            self.assertEqual(estimate("Lab:L_0603", LANDS["1608"], other, ref="FB1")["kind"], "neutral")
        self.assertEqual(estimate("Lab:LED-0603", LANDS["1608"], ref="R1")["kind"], "resistor")

    def test_name_that_the_viewer_sizes_gets_no_second_estimate(self):
        for item, ref in (("R_0603_1608Metric", "R1"), ("C_0603", "C1"), ("LED_0603", "D1")):
            for library in LIBRARIES:
                self.assertIsNone(estimate(library + item, LANDS["1608"], ref=ref), library + item)
            self.assertEqual(estimate(f"Lab:{item}", upright(LANDS["1608"]), ref=ref)["evidence"], "size-code")

    def test_tantalum_capacitor_takes_its_case_size_on_uneven_lands(self):
        uneven = [land(1, 3, 0, 2.55, 2.7), land(2, -3, 0, 2.55, 3.8)]
        frame = rectangle(-3.68, -2.16, 3.68, 2.16)
        for item, pads, width, height in (
            ("TantalC_SizeX_EIA-7343", uneven, 7.3, 4.3),
            ("c_tant_D", uneven, 7.3, 4.3),
            ("c_tant_C", pair(2.5, 2.55, 2.5), 6, 3.2),
            ("Tantalum_Case-B", pair(1.5, 1.9, 2.4), 3.5, 2.8),
            ("CP_Tantal_Size_A", pair(1.35, 1.55, 1.4), 3.2, 1.6),
        ):
            for angle in ANGLES:
                self.assertBody(estimate(f"Lab:{item}", pads, ref="C1", angle=angle), "capacitor", width, height)
            self.assertBody(estimate(f"Lab:{item}", upright(pads), ref="C1"), "capacitor", height, width)
        self.assertBody(estimate("Lab:c_tant_D", uneven, silk=frame, ref="C1"), "capacitor", 7.3, 4.3)
        for item, pads, ref in (
            ("c_tant_E", uneven, "C1"),
            ("c_tant_A", uneven, "C1"),
            ("c_tant_D", uneven, "D1"),
            ("C_important_D", uneven, "C1"),
            ("C_Tantal_D4.5mm", uneven, "C1"),
            ("c_tant_D", pair(3, 2.55, 3.8), "R1"),
            ("c_0603", [land(1, -0.825, 0, 0.8, 0.95), land(2, 0.825, 0, 0.8, 0.7)], "C1"),
            ("EIA-7343", [land(1, 3, 0, 2.55, 3.8), land(2, -2.6, 0, 1.75, 3.8)], "C1"),
        ):
            self.assertIsNone(estimate(f"Lab:{item}", pads, ref=ref), item)

    def test_name_that_the_viewer_does_not_read_gets_its_size_here(self):
        for item, ref, kind in (
            ("r_0603", "R1", "resistor"),
            ("c_0603", "C1", "capacitor"),
            ("Led_0603", "D1", "led"),
            ("r_0603_handsolder", "R1", "resistor"),
        ):
            for library in ("", "Lab:"):
                for angle in ANGLES:
                    self.assertBody(estimate(library + item, LANDS["1608"], ref=ref, angle=angle), kind, 1.6, 0.8)
            self.assertIsNone(estimate(f"Lab:{item}", LANDS["3216"], ref=ref), item)

    def test_courtyard_still_bounds_the_chip(self):
        tight = rectangle(-0.7, -0.5, 0.7, 0.5)
        self.assertIsNone(estimate("Lab:R0603", LANDS["1608"], court=tight, ref="R1"))

    def test_stated_size_needs_an_outline_of_that_size(self):
        inner = pair(1.185, 0.98, 3.7)
        case = rectangle(-2.05, -2.05, 2.05, 2.05)
        for item in ("WE-MAIA(4.1X4.1)", "IND_4.1x4.1mm", "IND-SMD_L4.1-W4.1"):
            for angle in ANGLES:
                fit = estimate(f"Lab:{item}", inner, silk=case, ref="L1", angle=angle)
                self.assertBody(fit, "inductor", 4.1, 4.1, "stated-size")
            self.assertIsNone(estimate(f"Lab:{item}", inner, ref="L1"), item)
            wrong = rectangle(-2.6, -2.6, 2.6, 2.6)
            self.assertIsNone(estimate(f"Lab:{item}", inner, silk=wrong, ref="L1"), item)

    def test_can_stands_on_a_base_a_little_wider_than_its_stated_diameter(self):
        lands = pair(2.7, 3.5, 1.6)
        holes = [land(1, -0.75, 1, 1.6, 1.6, 0.8), land(2, 0.75, -1, 1.6, 1.6, 0.8)]
        for item in ("C_Elec_6.3x5.4", "CP_Elec_6.3x7.7", "c_elec_6.3x7.7_HandSoldering"):
            for angle in ANGLES:
                for pads in (lands, [*lands, *holes]):
                    self.assertBody(estimate(f"Lab:{item}", pads, ref="C1", angle=angle), "capacitor", 6.6, 6.6, "stated-size")
        for item, pads, ref in (
            ("C_Elec_6.3x5.4", lands, "J1"),
            ("C_Elec_6.3x5.4", [*lands, land(3, 0, 3, 1, 1, 0.5)], "C1"),
            ("C_Elec_6.3x5.4", pair(6, 3.5, 1.6), "C1"),
            ("C_Elec_6.3x5.4", pair(2.7, 3.5, 7), "C1"),
            ("C_Elec_6.3x40", lands, "C1"),
            ("C_Elec_6.3", lands, "C1"),
        ):
            self.assertIsNone(estimate(f"Lab:{item}", pads, ref=ref), (item, ref))

    def test_a_drawing_gives_the_can_instead_of_its_name(self):
        drawn = rectangle(-3.5, -3.4, 3.5, 3.4)
        fit = estimate("Lab:C_Elec_6.3x5.4", pair(2.7, 3.5, 1.6), drawn, ref="C1")
        self.assertBody(fit, "capacitor", 7, 6.8, "fabrication")

    def test_outline_settles_which_way_round_a_stated_size_lies(self):
        lands = pair(1.55, 1.3, 2.4)
        for size, half in (("L3.5-W2.8", (1.75, 1.4)), ("L2.8-W3.5", (1.75, 1.4)), ("L3.5-W2.8", (1.4, 1.75))):
            for grow in (0, 0.08):
                u, v = half[0] + grow, half[1] + grow
                for silk in (rectangle(-u, -v, u, v), [[(-u, -v), (-u, v)], *corner_marks_of(u, v)]):
                    fit = estimate(f"Lab:CAP-SMD_{size}", lands, silk=silk, ref="C1")
                    self.assertBody(fit, "capacitor", 2 * half[0], 2 * half[1], "stated-size")
        self.assertIsNone(estimate("Lab:CAP-SMD_L3.5-W2.8", lands, ref="C1"))
        square = rectangle(-1.6, -1.6, 1.6, 1.6)
        self.assertIsNone(estimate("Lab:CAP-SMD_L3.3-W3.1", lands, silk=square, ref="C1"))


def corner_marks_of(u, v):
    lines = []
    for i, j in ((1, -1), (1, 1), (-1, 1)):
        lines.append([(i * u, j * v), (i * (u - 0.4), j * v)])
        lines.append([(i * u, j * v), (i * u, j * (v - 0.4))])
    return lines


class KicadTest(unittest.TestCase):
    def test_each_side_and_angle_keeps_the_chip_on_its_lands(self):
        moved = [dict(p, at=(p["at"][0] + 0.4, p["at"][1] - 0.3)) for p in LANDS["1608"]]
        footprints, expected = [], {}
        for column, (angle, back) in enumerate((a, b) for a in (*ANGLES, 37) for b in (False, True)):
            for row, (item, letter, kind) in enumerate(
                (
                    ("R0603", "R", "resistor"),
                    ("LED-0603", "D", "led"),
                    ("L0603", "FB", "inductor"),
                    ("r_0603", "F", "resistor"),
                    ("L_0603_1608Metric", "L", "inductor"),
                )
            ):
                ref = f"{letter}{column + 1}"
                at = (10.13 + 14 * column, 6.07 + 6.5 * row)
                narrow = rectangle(-0.4, -0.55, 1.2, -0.05) if letter == "L" else []
                footprints.append(written(f"Lab:{item}", ref, moved, narrow, [], at, angle, back))
                expected[ref] = back, kind, angle
        parts = imported(footprints)

        for ref, (back, kind, angle) in expected.items():
            with self.subTest(ref=ref, angle=angle, back=back):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["kind"], fit["evidence"]), (back, kind, "size-code"))
                self.assertAlmostEqual(fit["width"], 1.6, delta=0.011)
                self.assertAlmostEqual(fit["height"], 0.8, delta=0.011)
                x, y = turn(fit["offsetX"], fit["offset"], part["angle"])
                middle = [sum(p[key] for p in part["pads"]) / 2 for key in ("x", "y")]
                self.assertAlmostEqual(part["x"] + x, middle[0], delta=0.02)
                self.assertAlmostEqual(part["y"] + y, middle[1], delta=0.02)

    def test_unnamed_parts_get_a_chip_on_each_side(self):
        lands = [land(1, 0, 0, 0.8, 0.95), land(2, 1.65, 0, 0.8, 0.95)]
        cases = [(ref, angle, back) for back in (False, True) for ref, angle in (("R", 0), ("C", 90), ("FB", 37), ("L", 0))]
        placed = [written("", f"{ref}{n}", lands, [], [], (12 + 14 * n, 20), angle, back) for n, (ref, angle, back) in enumerate(cases)]
        parts = imported(placed)
        for n, (ref, _, back) in enumerate(cases):
            part, rear = parts[f"{ref}{n}"]
            self.assertEqual(rear, back)
            if ref == "L":
                self.assertNotIn("fit", part)
            else:
                self.assertEqual((part["fit"]["evidence"], part["fit"]["width"], part["fit"]["height"]), ("paired-pads", 1.6, 0.8))


class UnnamedTest(unittest.TestCase):
    """A part without any name, as KiCad imports it from some other programs."""

    def size(self, pads, ref="R1", name="", **drawn):
        fit = estimate(name, pads, ref=ref, **drawn)
        return fit and (fit["kind"], fit["evidence"], fit["width"], fit["height"])

    def test_usual_lands_give_a_common_size(self):
        for ref, kind in (("R1", "resistor"), ("C1", "capacitor"), ("FB1", "inductor")):
            for code, size in (("1005", (1.0, 0.5)), ("1608", (1.6, 0.8)), ("2012", (2.0, 1.25)), ("3216", (3.2, 1.6))):
                self.assertEqual(self.size(LANDS[code], ref), (kind, "paired-pads", *size))
                self.assertEqual(self.size(upright(LANDS[code]), ref), (kind, "paired-pads", *size[::-1]))

    def test_lands_for_a_tantalum_capacitor_or_a_broad_chip_give_none(self):
        # KiCad's lands for 3528 with and without room for hand soldering, then for 3225 and for the metric 0603.
        for pads in (pair(1.5375, 1.325, 2.35), pair(1.625, 1.5, 2.35), pair(1.475, 1.15, 2.65), pair(1.475, 1.15, 2.05), pair(0.32, 0.3, 0.35)):
            for ref in ("C1", "R1"):
                self.assertIsNone(self.size(pads, ref), pads)

    def test_the_letters_and_the_empty_name_must_both_agree(self):
        for ref in ("L1", "F1", "D1", "LED1", "J1", "TP1", "RN1", "L_IN", "TP_R1", ""):
            self.assertIsNone(self.size(LANDS["1608"], ref), ref)
        self.assertIsNone(self.size(LANDS["1608"], name="Lab:Zed"))

    def test_lands_between_or_beyond_the_common_sizes_give_none(self):
        # The middles 1.65 mm apart are usual for 1608 and 2012. Only the breadth tells which.
        for breadth, size in ((0.67, None), (0.69, (1.6, 0.8)), (0.97, (1.6, 0.8)), (1.0, None), (1.15, None), (1.18, (2.0, 1.25)), (1.68, (2.0, 1.25)), (1.7, None)):
            pads = pair(0.875, 0.85, breadth)
            self.assertEqual(self.size(pads), size and ("resistor", "paired-pads", *size), breadth)
        for code in ("0402", "0603"):
            self.assertIsNone(self.size(LANDS[code]), code)
        for pads in (pair(2.2, 1.3, 3.4), pair(2.95, 1.2, 3.35)):
            self.assertIsNone(self.size(pads))

    def test_the_length_the_gap_and_the_reach_must_all_be_usual(self):
        for middle, length, fits in (
            # One line for each limit: the distance, the gap and the reach, first the least and then the most.
            (1.38, 1.2, True), (1.34, 1.2, False), (1.9, 1.6, True), (1.94, 1.6, False),
            (1.45, 1.75, True), (1.45, 1.85, False), (1.7, 1.1, True), (1.7, 1.05, False),
            (1.45, 0.96, True), (1.45, 0.9, False), (1.9, 2.4, True), (1.9, 2.5, False),
        ):  # fmt: skip
            self.assertEqual(self.size(pair(middle, length, 1.75)) is not None, fits, (middle, length))

    def test_lands_must_match_and_an_outline_must_agree(self):
        a, b = LANDS["1608"]
        self.assertIsNone(self.size([a, dict(b, size=[0.8, 1.2])]))
        self.assertIsNone(self.size([a, dict(b, at=[b["at"][0], 0.2])]))
        self.assertIsNotNone(self.size(LANDS["3216"], silk=rectangle(-2.4, -1.2, 2.4, 1.2)))
        self.assertIsNone(self.size(LANDS["3216"], silk=rectangle(-1.4, -1.25, 1.4, 1.25)))
        fab = rectangle(-1.4, -1.25, 1.4, 1.25)
        self.assertEqual(self.size(LANDS["3216"], fab=fab), ("resistor", "fabrication", 2.8, 2.5))


if __name__ == "__main__":
    unittest.main()
