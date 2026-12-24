"""Check leadless bodies on invented packages: which lands they hide and which toes stay in reach."""

import json
from math import cos, pi, radians, sin
from pathlib import Path
import subprocess
import sys
import tempfile
from time import perf_counter
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from leadless_sweep import crooked, excuse, harm, joined, lands, rounded, sweep
from placement import local
from reconstruct import reconstruct

ANGLES = (0, 90, 180, 270)


def turn(x, y, angle):
    c, s = cos(radians(angle)), sin(radians(angle))
    return c * x + s * y, -s * x + c * y


def turned(lines, angle):
    return [[tuple(round(v, 5) for v in turn(*p, angle)) for p in line] for line in lines]


def land(number, x, y, width, height, drill=0):
    return dict(number=str(number), at=(x, y), size=(width, height), drill=drill)


def moved(pads, dx, dy):
    return [dict(p, at=(p["at"][0] + dx, p["at"][1] + dy)) for p in pads]


def spun(pads, angle):
    """Turn a footprint within its own frame, by quarter turns."""
    return [dict(p, at=turned([[p["at"]]], angle)[0][0], size=p["size"] if angle % 180 == 0 else p["size"][::-1]) for p in pads]


def rectangle(left, top, right, bottom):
    corners = [(left, top), (right, top), (right, bottom), (left, bottom), (left, top)]
    return [list(edge) for edge in zip(corners, corners[1:])]


def chamfered(half, x=0, y=0):
    corners = [(-half + 1, -half), (half, -half), (half, half), (-half, half), (-half, -half + 1)]
    corners = [(a + x, b + y) for a, b in [*corners, corners[0]]]
    return [list(edge) for edge in zip(corners, corners[1:])]


def corner_marks(half, corners=((1, -1), (1, 1), (-1, 1))):
    lines = []
    for i, j in corners:
        lines.append([(i * half, j * half), (i * (half - 0.4), j * half)])
        lines.append([(i * half, j * half), (i * half, j * (half - 0.4))])
    return lines


def dot(x, y, radius=0.15):
    return [(x + radius * cos(radians(a)), y + radius * sin(radians(a))) for a in range(0, 361, 15)]


def ring(x, y, radius, width=0.127, steps=16):
    """Outline an open circle as KiCad does: the outer rim, a bridge, the inner rim and the bridge back."""
    rims = []
    for r in (radius + width / 2, max(radius - width / 2, 0.01)):
        turns = [(step + 0.5) * 2 * pi / steps for step in range(steps)]
        rims.append([(x + r * cos(a), y + r * sin(a)) for a in turns])
    outer, inner = rims
    start = max(range(steps), key=lambda i: (round(outer[i][0], 6), outer[i][1]))
    outer = outer[start:] + outer[:start]
    # The bridge runs level from the hole into the flat right side of the outer rim.
    hole = max(range(steps), key=lambda i: (round(inner[i][0], 6), inner[i][1]))
    inner = [inner[(hole - i) % steps] for i in range(steps)]
    landing = (outer[0][0], inner[0][1])
    return [landing, *outer, landing, *inner, inner[0], landing]


def quad(reach=2.4, count=4, pitch=0.5, length=0.8, thermal=2.0):
    """Lay out four rows of lands around a thermal land. Each toe ends at `reach`."""
    pads = []
    for side in range(4):
        for i in range(count):
            along = (i - (count - 1) / 2) * pitch
            x, y = turn(reach - length / 2, along, 90 * side)
            size = (length, 0.25) if side % 2 == 0 else (0.25, length)
            pads.append(land(len(pads) + 1, x, y, *size))
    return [*pads, land("EP", 0, 0, thermal, thermal)] if thermal else pads


def dual(reach=1.9, count=5, pitch=0.5, thermal=(1.6, 2.4)):
    pads = []
    for sign in (-1, 1):
        for i in range(count):
            y = (i - (count - 1) / 2) * pitch
            pads.append(land(len(pads) + 1, sign * (reach - 0.4), y, 0.8, 0.25))
    return [*pads, land("EP", 0, 0, *thermal)] if thermal else pads


def grid(count=6, pitch=0.8, ball=0.4):
    places = [(i - (count - 1) / 2) * pitch for i in range(count)]
    return [land(f"{row}{column}", x, y, ball, ball) for row, y in enumerate(places) for column, x in enumerate(places)]


def placed(name, pads, angle=0, ref="U3"):
    lands = []
    for i, p in enumerate(pads):
        (x, y), (w, h) = p["at"], p["size"]
        corners = [turn(x + a * w / 2, y + b * h / 2, angle) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        ring = [dict(x=30 + u, y=40 + v) for u, v in corners]
        u, v = turn(x, y, angle)
        lands.append(dict(id=str(i), number=p["number"], x=30 + u, y=40 + v, drill=p["drill"], outline=[ring]))
    return dict(reference=ref, package=name, value="", mounted=True, angle=angle, x=30, y=40, pads=lands)


def points(lines):
    return [[dict(x=round(x, 5), y=round(y, 5)) for x, y in line] for line in lines]


def estimate(name, pads, fab=(), silk=(), court=(), **placement):
    part = placed(name, pads, **placement)
    return reconstruct(part, points(fab), points(court), points(silk))


def kind(*arguments, **options):
    return (estimate(*arguments, **options) or {}).get("kind")


def box(fit):
    return tuple(fit[key] for key in ("offsetX", "offset", "width", "height"))


def edges(fit):
    x, y, width, height = box(fit)
    return tuple(round(v, 3) for v in (x - width / 2, y - height / 2, x + width / 2, y + height / 2))


def toes(pads, fit):
    """List the lands that leave metal beside the body, where a probe can still reach."""
    x, y, width, height = box(fit)
    return [
        p["number"]
        for p in pads
        if abs(p["at"][0] - x) + p["size"][0] / 2 > width / 2 + 0.01
        or abs(p["at"][1] - y) + p["size"][1] / 2 > height / 2 + 0.01
    ]


SYMBOL = [(-0.3, -0.3), (0.3, 0.3)]
SOT23 = [land(1, 1.1, 0.95, 1.4, 1), land(2, 1.1, -0.95, 1.4, 1), land(3, -1.1, 0, 1.4, 1)]
# The drawing shows the case and its leads inside a wider frame, with loose strokes for the text.
FRAMED_SOT23 = [
    *rectangle(-1.98, -1.97, 1.98, 1.97),
    *rectangle(-0.66, -1.42, 0.66, 1.42),
    *rectangle(0.77, 0.65, 1.23, 1.23),
    *rectangle(0.77, -1.23, 1.23, -0.65),
    *rectangle(-1.23, -0.29, -0.77, 0.29),
    [(-0.76, 0.05), (-1.12, 0.05)],
]
SOT563 = [land(3 * i + j, x, 0.5 * (j - 1), 0.7, 0.25) for i, x in enumerate((-0.75, 0.75)) for j in range(3)]
OPEN_SOT563 = [
    [(-0.85, 0.85), (0.85, -0.85)],
    [(-0.85, -0.85), (0.85, 0.85)],
    *rectangle(-0.65, -0.85, 0.65, 0.85),
    [(0.85, 0.85), (-0.85, 0.85), (-0.85, -0.85), (0.85, -0.85), (0.85, 0.85)],
]


class LeadlessTest(unittest.TestCase):
    def assertBody(self, fit, x, y, width, height, evidence="fabrication"):
        self.assertIsNotNone(fit)
        self.assertEqual((fit["kind"], fit["evidence"]), ("leadless", evidence))
        for actual, expected in zip(box(fit), (x, y, width, height)):
            self.assertAlmostEqual(actual, expected, delta=0.011)

    def test_marks_outside_the_case_do_not_widen_the_body(self):
        pads = moved(quad(), 0.7, -0.35)
        fab = [*chamfered(2, 0.7, -0.35), dot(-2, -2.7), [(-1.9, -2.5), (-1.7, -2.3)]]
        for angle in ANGLES:
            with self.subTest(angle=angle):
                fit = estimate("Lab:QFN-16-1EP", pads, fab, angle=angle)
                self.assertBody(fit, 0.7, -0.35, 4, 4)
                self.assertEqual(toes(pads, fit), [str(i) for i in range(1, 17)])

    def test_open_pin_one_corner_and_inner_drawings_keep_the_case(self):
        corners = rectangle(-2, -2, 2, 2)
        cut = [[(-1.2, -2), (2, -2)], *corners[1:3], [(-2, 2), (-2, -1.2)], dot(-2.6, -2.6)]
        for extra in ([], rectangle(-1, -1, 1, 1), [[(-1.2, -2), (-2, -2.9)]]):
            self.assertBody(estimate("Lab:VQFN-16", quad(), [*cut, *extra]), 0, 0, 4, 4)
        self.assertBody(estimate("Lab:VQFN-16", quad(), [*corners, *rectangle(-1, -1, 1, 1)]), 0, 0, 4, 4)

    def test_nested_outlines_use_the_one_that_holds_the_lands_closest(self):
        body, lid = rectangle(-2.5, -2.5, 2.5, 2.5), rectangle(-1.9, -1.9, 1.9, 1.9)
        self.assertBody(estimate("Lab:FCBGA-36", grid(), [*body, *lid]), 0, 0, 5, 5)
        clearance = rectangle(-2.8, -2.8, 2.8, 2.8)
        fit = estimate("Lab:QFN-16", quad(), [*rectangle(-2, -2, 2, 2), *clearance])
        self.assertBody(fit, 0, 0, 4, 4)
        self.assertEqual(len(toes(quad(), fit)), 16)

    def test_prefixed_families_match_whole_tokens(self):
        fab = rectangle(-2, -2, 2, 2)
        for name in ("UFQFPN-16", "UFDFPN-16", "HVQFN16", "WFQFN-16", "28-MLF", "TDFN-16", "X2SON-16", "MLPQ-16"):
            self.assertBody(estimate(f"Lab:{name}", quad(thermal=0), fab), 0, 0, 4, 4)
        balls = rectangle(-2.5, -2.5, 2.5, 2.5)
        for name in ("UFBGA-36", "TFBGA36", "TLGA-36"):
            self.assertBody(estimate(f"Lab:{name}", grid(), balls), 0, 0, 5, 5)
        for name in ("Jason-16", "Samsung_16", "Person_4"):
            self.assertNotEqual(kind(f"Lab:{name}", quad(thermal=0), fab), "leadless")

    def test_stated_size_needs_lands_that_suit_it(self):
        for angle in ANGLES:
            fit = estimate("Lab:QFN-16-1EP_4x4mm_P0.5mm_EP2x2mm", moved(quad(), -1.1, 0.4), angle=angle)
            self.assertBody(fit, -1.1, 0.4, 4, 4, "stated-size")
        self.assertBody(estimate("Lab:BGA-36_5.0x5.0mm_P0.8mm", grid()), 0, 0, 5, 5, "stated-size")
        for size in ("6x6mm", "2.5x2.5mm", "4x4mm_5x5mm", "4x4", "EP4x4mm"):
            self.assertIsNone(estimate(f"Lab:QFN-16_{size}", quad()), size)
        lopsided = [dict(p, size=(1.6, 0.25)) if p["number"] == "1" else p for p in quad()]
        self.assertIsNone(estimate("Lab:QFN-16_4x4mm", lopsided))
        self.assertIsNone(estimate("Lab:QFN-16_4x4mm", quad(), court=rectangle(-1.9, -1.9, 1.9, 1.9)))

    def test_stated_size_frees_the_toes_of_a_two_row_package(self):
        pads = dual()
        fit = estimate("Lab:DFN-10-1EP_3x3mm", pads)
        self.assertBody(fit, 0, 0, 3, 3, "stated-size")
        self.assertEqual(len(toes(pads, fit)), 10)
        inset, bare = dual(reach=1.4, thermal=None), dual(thermal=None)
        self.assertBody(estimate("Lab:DFN-10-1EP_3x3mm", inset), 0, 0, 2.8, 2.25, "pad-envelope")
        for family in ("DFN", "TDFN", "UDFN", "USON", "XSON"):
            self.assertIsNone(estimate(f"Lab:{family}-10", bare), family)
        self.assertBody(estimate("Lab:LGA-10", bare), 0, 0, 3.8, 2.25, "pad-envelope")
        self.assertIsNone(estimate("Lab:LGA-10-1EP", pads))
        self.assertIsNone(estimate("Lab:DFN-10-1EP", pads))

    def test_name_and_lands_outvote_a_distant_outline(self):
        far = rectangle(-3.5, -3.5, 3.5, 3.5)
        self.assertBody(estimate("Lab:QFN-16_4x4mm", quad(), far), 0, 0, 4, 4, "stated-size")
        self.assertEqual(kind("Lab:QFN-16", quad(), rectangle(-8, -8, 8, 8)), "neutral")

    def test_stated_size_outvotes_a_drawing_around_the_toes(self):
        for angle in ANGLES:
            for half in (2.56, 2.74, 2.76):
                fit = estimate("Lab:QFN-16_4x4mm", quad(), rectangle(-half, -half, half, half), angle=angle)
                self.assertBody(fit, 0, 0, 4, 4, "stated-size")
                self.assertEqual(len(toes(quad(), fit)), 16)
        nested = [*rectangle(-2, -2, 2, 2), *rectangle(-2.8, -2.8, 2.8, 2.8)]
        fit = estimate("Lab:QFN-16_4x4mm", quad(2.6), nested)
        self.assertEqual((*box(fit), len(toes(quad(2.6), fit))), (0, 0, 4, 4, 16))
        # Pads that reach the walls of a drawing prove it, whatever the name says.
        self.assertBody(estimate("Lab:QFN-16_4x4mm", quad(), rectangle(-2.54, -2.54, 2.54, 2.54)), 0, 0, 5.08, 5.08)
        long = quad(length=1.0, thermal=1.6)
        self.assertBody(estimate("Lab:QFN-16_3x3mm", long, rectangle(-2, -2, 2, 2)), 0, 0, 4, 4)
        self.assertBody(estimate("Lab:QFN-16_4x4mm", quad(), rectangle(-2.05, -2.05, 2.05, 2.05)), 0, 0, 4.1, 4.1)

    def test_silkscreen_needs_three_corners_that_the_lands_cross(self):
        for angle in ANGLES:
            fit = estimate("Lab:QFN-16", quad(), silk=[*corner_marks(2.1), dot(-2.7, -2.7)], angle=angle)
            self.assertBody(fit, 0, 0, 4.2, 4.2, "silkscreen")
            self.assertEqual(len(toes(quad(), fit)), 16)
        self.assertIsNone(estimate("Lab:QFN-16", quad(), silk=corner_marks(2.1, ((1, -1), (-1, 1)))))
        self.assertIsNone(estimate("Lab:QFN-16", quad(), silk=rectangle(-2.6, -2.6, 2.6, 2.6)))
        self.assertIsNone(estimate("Lab:QFN-16", quad(), silk=corner_marks(4)))
        self.assertIsNone(estimate("Lab:QFN-16", quad()))

    def test_silkscreen_level_with_the_toes_is_not_a_case(self):
        for reach in (2.1, 2.11, 2.2):
            for marks in (corner_marks(reach), corner_marks(reach - 0.04), [*corner_marks(reach), dot(-2.7, -2.7)]):
                self.assertIsNone(estimate("Lab:QFN-16", quad(reach), silk=marks), reach)
        fit = estimate("Lab:QFN-16", quad(2.16), silk=corner_marks(2.1))
        self.assertEqual(len(toes(quad(2.16), fit)), 16)
        self.assertBody(estimate("Lab:BGA-36", grid(), silk=corner_marks(2.6)), 0, 0, 5.2, 5.2, "silkscreen")

    def test_open_pin_one_circle_is_not_a_corner(self):
        for radius in (0.05, 0.127, 0.3):
            for at in (-2.794, -3.2):
                mark = ring(at, at, radius)
                for angle in ANGLES:
                    fit = estimate("Lab:QFN20", quad(), silk=[*corner_marks(2.1), mark], angle=angle)
                    self.assertBody(fit, 0, 0, 4.2, 4.2, "silkscreen")
                    fit = estimate("Lab:QFN20", quad(), [*corner_marks(2), mark], angle=angle)
                    self.assertBody(fit, 0, 0, 4, 4)
        self.assertIsNone(estimate("Lab:QFN20", quad(), silk=[ring(0, 0, 2.1)]))
        bevelled = [(-1, -2.1), (2.1, -2.1), (2.1, 2.1), (-2.1, 2.1), (-2.1, -1), (-1.6, -1.6)]
        self.assertBody(estimate("Lab:QFN20", quad(), silk=[bevelled]), 0, 0, 4.2, 4.2, "silkscreen")

    def test_common_maker_forms_state_the_size(self):
        pads = lands("oblong", 0.8, 0.25)
        for item in ("LGA-20_L4.0-W3.0-P0.50-TL", "QFN20_L3-W4", "QFN20-4.0x3.0x0.9mm", "QFN50P400X300X60-21N"):
            for library in ("Lab:", ""):
                for angle in ANGLES:
                    fit = estimate(library + item, pads, angle=angle)
                    self.assertBody(fit, 0, 0, 3, 4, "stated-size")
        unread = "QFN20_L4.0-W3.0_5x5mm QFN20-HL4.0-W3.0 QFN20_L4.0-W3.0X QFN20_L9.0-W3.0 QFN50P900X300X60-21N"
        for item in unread.split():
            self.assertIsNone(estimate(f"Lab:{item}", pads), item)

    def test_numbers_without_a_unit_need_an_outline_of_that_size(self):
        pads, case = quad(2.04), rectangle(-2, -2, 2, 2)
        for item in ("QFN20_4X4", "DFN-16_4x4", "QFN16-4.0x4.0"):
            self.assertBody(estimate(f"Lab:{item}", pads, silk=case), 0, 0, 4, 4, "stated-size")
            for silk in ((), rectangle(-2.2, -2.2, 2.2, 2.2)):
                self.assertNotEqual((estimate(f"Lab:{item}", pads, silk=silk) or {}).get("evidence"), "stated-size")
        self.assertEqual(estimate("Lab:BGA-36_6x6", grid())["evidence"], "pad-envelope")

    def test_plastic_prefix_of_a_small_outline_is_leadless(self):
        fab = rectangle(-2, -2, 2, 2)
        for name in ("PSON-16", "S-PVSON-N16", "R-PX2SON-N16", "S-PWSON_16"):
            self.assertBody(estimate(f"Lab:{name}", quad(thermal=0), fab), 0, 0, 4, 4)
        for name in ("Epson_16", "Simpson-16", "Hopson16"):
            self.assertNotEqual(kind(f"Lab:{name}", quad(thermal=0), fab), "leadless")

    def test_unnamed_chip_keeps_a_drawn_case_that_its_lands_run_under(self):
        case, pin_one = rectangle(-2, -2, 2, 2), [(-2.6, -1.4), (-2.6, -1.0)]
        for item in ("XR7731", "TPS7731DSGR", "Vendor:XR7731"):
            for angle in ANGLES:
                for pads in (quad(), dual(reach=2.4, thermal=None)):
                    for fab, silk in (([*case, pin_one], []), ([], corner_marks(2)), ([], case)):
                        fit = estimate(item, pads, fab, silk, angle=angle)
                        self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 4, 4))
                        self.assertEqual(fit["evidence"], "fabrication" if fab else "silkscreen")

    def test_unnamed_chip_can_have_several_lands_for_heat(self):
        heat = [land("A", -0.75, 0.8, 1.2, 1.2), land("B", 0.75, 0.8, 1.2, 1.2), land("C", 0, -0.8, 2.6, 1.2)]
        leads = quad(thermal=0)
        for angle in ANGLES:
            fit = estimate("Lab:XR7731", [*leads, *heat], rectangle(-2, -2, 2, 2), angle=angle)
            self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 4, 4))
        stray = [*leads, *heat, land("D", 1.2, -0.8, 0.3, 0.3)]
        self.assertNotEqual(kind("Lab:XR7731", stray, silk=rectangle(-2, -2, 2, 2)), "neutral")

    def test_square_lands_across_a_wall_show_no_case_unless_they_are_for_heat(self):
        ink = rectangle(-1.6, -1.5, 1.6, 1.5)
        rows = [land(3 * i + j, s * 1.6, j * 0.5 - 1.2, 0.8, 0.25) for i, s in enumerate((-1, 1)) for j in range(3)]
        for side, shown in ((1, True), (0.4, False)):
            fit = estimate("Lab:XR7731", [*rows, land("EP", 0, 1.6 - side * 0.4, side, side)], silk=ink) or {}
            self.assertEqual(fit.get("evidence") == "silkscreen", shown, side)

    def test_unnamed_chip_with_unclear_marks_gets_no_case_from_them(self):
        def body(*arguments, **options):
            fit = estimate(*arguments, **options) or {}
            return fit.get("evidence") if fit.get("kind") == "neutral" else None

        leads = quad(reach=2.9, length=1.2, thermal=0)
        for pads, half in ((leads, 2), (quad(), 2.4), (quad(), 2.6), (quad(), 1.5), (quad(), 3.5)):
            self.assertIsNone(body("Lab:XR7731", pads, silk=corner_marks(half)), half)
        for name in ("Lab:LQFP-16", "Lab:SOIC-16", "Lab:Socket_16", "Lab:Module_XR", "Lab:FPC_XR7731", "JST_XR7731"):
            self.assertIsNone(body(name, quad(), silk=corner_marks(2)), name)
        nested = [*rectangle(-2, -2, 2, 2), *rectangle(-2.15, -2.15, 2.15, 2.15)]
        self.assertIsNone(body("Lab:XR7731", quad(), silk=nested))
        self.assertIsNone(body("Lab:XR7731", quad(thermal=4.3), silk=corner_marks(2)))
        tab = [land(i, -2, y, 0.8, 0.25) for i, y in enumerate((-0.6, 0, 0.6))] + [land(4, 2, 0, 0.8, 0.5)]
        self.assertIsNone(body("Lab:XR7731", tab, silk=corner_marks(2)))
        for ref in ("J1", "SW1", "RN1", "Q1"):
            self.assertIsNone(body("Lab:XR7731", quad(), silk=corner_marks(2), ref=ref), ref)

    def test_case_drawn_as_one_line_keeps_its_square_corners(self):
        turns = [radians(180 + 10 * i) for i in range(10)]
        round_corner = [(-1.1 + cos(a), -1.1 + sin(a)) for a in turns]
        notch = [(0.3 * cos(radians(a)), -2.1 + 0.3 * sin(radians(a))) for a in range(180, -1, -20)]
        corners = [(2.1, -2.1), (2.1, 2.1), (-2.1, 2.1)]
        for case in ([*round_corner, *corners], [(-2.1, -2.1), *notch, *corners]):
            case = [*case, case[0]]
            for name in ("Lab:QFN20", "Lab:XR7731"):
                for angle in ANGLES:
                    fit = estimate(name, quad(), silk=[case], angle=angle)
                    self.assertIsNotNone(fit)
                    self.assertEqual(fit["evidence"], "silkscreen")
                    for actual, wanted in zip(box(fit), (0, 0, 4.2, 4.2)):
                        self.assertAlmostEqual(actual, wanted, delta=0.01)
        halves = [[(-1, -2.1), (2.1, -2.1), (2.1, 0)], [(2.1, 0), (2.1, 2.1), (-2.1, 2.1), (-2.1, -1), (-1.6, -1.6)]]
        self.assertBody(estimate("Lab:QFN20", quad(), silk=halves), 0, 0, 4.2, 4.2, "silkscreen")
        two = [(-1.1, -2.1), *corners[1:], *round_corner]
        self.assertIsNone(estimate("Lab:QFN20", quad(), silk=[two]))

    def test_size_stated_twice_counts_once(self):
        pads = lands("oblong", 0.8, 0.25)
        for item in ("QFN-20_3x4mm_L3.0-W4.0", "QFN-20_3x4mm_L4.0-W3.0", "QFN50P300X400X60-21N_4.0x3.0mm"):
            for library in ("Lab:", ""):
                for angle in ANGLES:
                    fit = estimate(library + item, pads, angle=angle)
                    self.assertBody(fit, 0, 0, 3, 4, "stated-size")
        self.assertBody(estimate("Lab:QFN-16_4x4mm_L4.0-W4.0", quad()), 0, 0, 4, 4, "stated-size")
        case = rectangle(-2, -2, 2, 2)
        self.assertBody(estimate("Lab:QFN20_4x4_4.0x4.0", quad(2.04), silk=case), 0, 0, 4, 4, "stated-size")
        self.assertIsNone(estimate("Lab:QFN-20_3x4mm_L3.0-W4.5", pads))

    def test_unnamed_chip_needs_wider_ends_beside_ink(self):
        for half, ink, drawn in ((2.36, False, False), (2.35, False, True), (2.34, False, True), (2.31, False, True), (2.3, True, True)):
            for angle in ANGLES:
                case = rectangle(-half, -half, half, half)
                for fab, silk, wanted in (([*case, [(-3, -3), (-3, -2.8)]], [], drawn), ([], case, ink), ([], corner_marks(half), ink)):
                    fit = estimate("Lab:XR7731", quad(length=1.05), fab, silk, angle=angle)
                    seen = (fit or {}).get("kind") == "neutral" and bool(toes(quad(length=1.05), fit))
                    self.assertEqual(seen, wanted, (half, angle, fit))

    def test_ink_that_leaves_too_little_metal_starts_no_leaded_guess(self):
        pads, stray = dual(reach=1.6, count=3, pitch=0.9, thermal=None), [(-3, -3), (-3, -2.8)]
        for name in ("Lab:XR7731", "XR7731"):
            for angle in ANGLES:
                for half, wanted in ((1.4, "neutral"), (1.52, None), (1.54, None), (1.57, "chip")):
                    open_side = [(half, 1.5), (half, -1.5), (-half, -1.5), (-half, 1.5), (0, 1.5)]
                    for silk in (rectangle(-half, -1.5, half, 1.5), [open_side]):
                        self.assertEqual(kind(name, pads, silk=silk, angle=angle), wanted, half)
                thin = rectangle(-1.52, -1.5, 1.52, 1.5)
                self.assertIsNone(estimate(name, pads, [stray], thin, angle=angle))
                whole = [*rectangle(-1.7, -1.5, 1.7, 1.5), [(-1.7, -0.5), (-0.7, -1.5)]]
                drawn = estimate(name, pads, whole, thin, angle=angle)
                self.assertEqual((drawn["kind"], drawn["evidence"], drawn["width"]), ("neutral", "fabrication", 3.4))
        self.assertEqual(kind("Lab:SOIC-6", pads, silk=rectangle(-1.52, -1.5, 1.52, 1.5)), "chip")

    def test_leadless_library_keeps_the_case_that_thin_ink_shows(self):
        pads = dual(reach=1.6, count=3, pitch=0.9, thermal=None)
        for angle in ANGLES:
            for library, half, wanted in (
                ("Package_DFN_QFN:", 1.52, ("neutral", "silkscreen", 3.04)),
                ("Lab_QFN:", 1.54, ("neutral", "silkscreen", 3.08)),
                ("Package_DFN_QFN:", 1.57, ("chip", "opposing-rows", None)),
                ("Lab:", 1.52, None),
                ("Package_SO:", 1.52, None),
                ("Qfnlab:", 1.52, None),
            ):
                fit = estimate(f"{library}XR7731", pads, silk=rectangle(-half, -1.5, half, 1.5), angle=angle)
                seen = fit and (fit["kind"], fit["evidence"], round(fit["width"], 3) if wanted and wanted[2] else None)
                self.assertEqual(seen, wanted, (library, half, angle))
        self.assertEqual(kind("QFN_XR:XR_Socket", pads, silk=rectangle(-1.52, -1.5, 1.52, 1.5)), "socket")

    def test_one_case_drawn_at_two_precisions_is_not_two_cases(self):
        fine = rectangle(-2.00004, -2.00004, 2.00004, 2.00004)
        for angle in ANGLES:
            for lines in (fine, [*fine, *corner_marks(2.00004)]):
                part = placed("Lab:XR7731", quad(), angle=angle)
                raw = [[dict(x=x, y=y) for x, y in line] for line in lines]
                fit = reconstruct(part, [], [], raw)
                self.assertIsNotNone(fit)
                self.assertEqual((fit["kind"], fit["evidence"], *box(fit)), ("neutral", "silkscreen", 0, 0, 4, 4))

    def test_pin_one_bevel_inside_the_outline_does_not_open_the_drawing(self):
        case, bevel = rectangle(-2.4, -2.4, 2.4, 2.4), [(-2.4, -1.4), (-1.4, -2.4)]
        for name in ("Lab:XR7731-QF60B", "XR7731"):
            for angle in ANGLES:
                for fab in (case, [*case, bevel]):
                    fit = estimate(name, quad(2.4, length=0.5), fab, corner_marks(2.55), angle=angle)
                    self.assertEqual((fit["kind"], fit["evidence"], *box(fit)), ("neutral", "fabrication", 0, 0, 4.8, 4.8))
        for fab in ([*case[:3], bevel], [*case, [(-2.7, -1.4), (-1.4, -2.7)]]):
            self.assertIsNone(estimate("Lab:XR7731", quad(2.4, length=0.5), fab))
        self.assertIsNone(estimate("Lab:XR7731", quad(2.4, length=0.5), [*case, bevel], ref="J1"))
        self.assertIsNone(estimate("Lab:Socket_XR", quad(2.4, length=0.5), [*case, bevel], ref="CN1"))

    def test_frame_around_bent_leads_is_not_their_case(self):
        for angle in ANGLES:
            for name in ("Lab:SOT23-3", "Lab:BAT54C", "BAT54C"):
                for ref in ("D2", "U9"):
                    self.assertIsNone(estimate(name, SOT23, FRAMED_SOT23, ref=ref, angle=angle), (name, ref))
            fit = estimate("Lab:D_SOT-23_ANK", SOT23, [*rectangle(-0.7, -1.52, 0.7, 1.52), SYMBOL], ref="D1", angle=angle)
            self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 1.4, 3.04))
            six = [land(i, x, y, 2, 1.1) for i, (x, y) in enumerate((x, y) for x in (-2.4, 2.4) for y in (-1.7, 0, 1.7))]
            fit = estimate("Lab:RGB_5050-6", six, [*rectangle(-2.5, -2.5, 2.5, 2.5), SYMBOL], ref="D2", angle=angle)
            self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 5, 5))

    def test_leadless_part_with_a_leaded_name_keeps_its_case(self):
        flat = [land(i + 1, -2.76, 1.27 * i - 1.905, 1, 0.75) for i in range(4)]
        flat += [land(5, -0.42, y, 0.905, 0.595) for y in (-2.53, 2.53)]
        flat += [land(5, 0.73, 0, 4.055, 4.56), *(land(5, 2.995, y, 0.675, 0.75) for y in (-1.905, 1.905))]
        wide = [land(i, x, y, 0.25, 0.825) for i, (x, y) in enumerate((x, y) for x in (-0.25, 0.25) for y in (-1.6875, 1.6875))]
        wide += [land(4 + i, x, 0.5 * i - 1.25, 0.825, 0.25) for x in (-1.1875, 1.1875) for i in range(6)]
        wide += [land("EP", 0, 0, 1, 2)]
        corners = [(-1.25, -1.125), (-0.625, -1.75), (1.25, -1.75), (1.25, 1.75), (-1.25, 1.75), (-1.25, -1.125)]
        bevelled = [list(edge) for edge in zip(corners, corners[1:])]
        for name, pads, fab, wanted in (
            ("SO-8FL", flat, rectangle(-2.833, -2.45, 3.067, 2.45), (0.117, 0, 5.9, 4.9)),
            ("SOT763-1", wide, bevelled, (0, 0, 2.5, 3.5)),
        ):
            for ref in ("U1", "Q1", "D1"):
                for angle in ANGLES:
                    with self.subTest(name=name, ref=ref, angle=angle):
                        fit = estimate(f"Lab:{name}", pads, fab, ref=ref, angle=angle)
                        self.assertEqual((fit["kind"], fit["evidence"]), ("neutral", "fabrication"))
                        for actual, expected in zip(box(fit), wanted):
                            self.assertAlmostEqual(actual, expected, places=3)

    def test_small_outline_inside_a_case_does_not_make_it_a_frame(self):
        corners = [(x, y) for x in (-0.45, 0.45) for y in (-0.35, 0.35)]
        lands = [land(i, x, y, 0.3, 0.3) for i, (x, y) in enumerate(corners)]
        case, wide = rectangle(-0.6, -0.5, 0.6, 0.5), rectangle(-1.6, -1.25, 1.6, 1.25)
        fit = estimate("Lab:XTAL", lands, [*case, *rectangle(-0.22, -0.22, 0.22, 0.22)], ref="Y1")
        self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 1.2, 1))
        rows = [land(i, x, 0, 1.2, 1.8) for i, x in enumerate((-1.1, 1.1))]
        fit = estimate("Lab:XTAL", rows, [*wide, *rectangle(-0.9, -0.95, 0.9, 0.95)], ref="Y1")
        self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 3.2, 2.5))

    def test_flat_power_package_keeps_the_case_over_its_lands(self):
        pads = [land(1, -0.95, 2.35, 1.1, 2), land(2, 0.95, 2.35, 1.1, 2), land(3, 0, -1.2, 3.4, 4)]
        fit = estimate("Lab:TO-277A", pads, rectangle(-2.15, -3.05, 2.15, 3.05), ref="D1")
        self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 4.3, 6.1))

    def test_leaded_name_keeps_its_leads_beside_an_open_drawing(self):
        for angle in ANGLES:
            for name in ("Lab:SOT-563-6", "SOT563"):
                fit = estimate(name, SOT563, OPEN_SOT563, angle=angle)
                self.assertEqual((fit["kind"], fit["evidence"], fit["width"]), ("chip", "opposing-rows", 1.3))
            for name in ("Lab:XR7731", "Lab:SOT763-1", "Lab:SOT886", "Lab:SOT902-1", "Lab:SOT-1334-1"):
                fit = estimate(name, SOT563, OPEN_SOT563, angle=angle)
                self.assertEqual((fit["kind"], fit["evidence"], *box(fit)), ("neutral", "fabrication", 0, 0, 1.7, 1.7))

    def test_square_lands_too_close_for_a_leaded_case_lie_under_the_outline(self):
        balls, case = grid(2, 0.4, 0.23), rectangle(-0.4, -0.4, 0.4, 0.4)
        for name in ("Lab:DSBGD_4", "DSBGD_4", "Lab:XR7731"):
            for angle in ANGLES:
                for fab, silk in (([], [*case, ring(-0.51, -0.51, 0.1)]), ([*case, [(-0.6, -0.6), (-0.6, -0.5)]], [])):
                    fit = estimate(name, balls, fab, silk, angle=angle)
                    self.assertEqual((fit["kind"], *box(fit)), ("neutral", 0, 0, 0.8, 0.8))
                    self.assertEqual(fit["evidence"], "fabrication" if fab else "silkscreen")
        far = [land(i, x, y, 0.4, 0.4) for i, (x, y) in enumerate(((-0.95, -0.95), (0.95, -0.95), (-0.95, 0.95), (0.95, 0.95)))]
        row = [land(i, 0.4 * i - 0.6, 0, 0.23, 0.23) for i in range(4)]
        mixed = [*balls[:3], land(4, 0.2, 0.2, 0.3, 0.3)]
        for pads, u, v in ((balls, 0.3, 0.3), (balls, 0.7, 0.7), (far, 1.2, 1.2), (row, 0.8, 0.2), (mixed, 0.4, 0.4)):
            fit = estimate("Lab:XR7731", pads, silk=rectangle(-u, -v, u, v)) or {}
            self.assertNotEqual(fit.get("kind"), "neutral", (pads, u, v))

    def test_thermal_drills_use_the_case_instead_of_every_mark(self):
        pads = [*quad(), *(land("EP", x, y, 0.5, 0.5, 0.2) for x in (-0.6, 0.6) for y in (-0.6, 0.6))]
        marked = [*rectangle(-2, -2, 2, 2), dot(-6.5, -6.5)]
        self.assertBody(estimate("Lab:QFN-16-1EP", pads, marked), 0, 0, 4, 4)
        self.assertBody(estimate("Lab:QFN-16-1EP_4x4mm", pads), 0, 0, 4, 4, "stated-size")
        self.assertBody(estimate("Lab:DFN-16", pads, marked, ref="Q3"), 0, 0, 4, 4)
        stray = land("EP", 1.3, 1.3, 0.5, 0.5, 0.2)
        self.assertIsNone(estimate("Lab:QFN-16-1EP", [*pads, stray], marked))

    def test_touching_pads_with_a_via_each_are_one_heat_land(self):
        def tiled(side=1, drill=0.4, step=1, x=0, across=None):
            tiles = [(u * (across or step), v * step) for u in (-0.5, 0.5) for v in (-0.5, 0.5)]
            return [*quad(thermal=0), *(land("EP", x + u, v, side, side, drill) for u, v in tiles)]

        for angle in ANGLES:
            self.assertEqual(edges(estimate("Lab:XR7731", tiled(), silk=corner_marks(2), angle=angle)), (-2, -2, 2, 2))
            self.assertBody(estimate("Lab:QFN-16-1EP_4x4mm", tiled(), angle=angle), 0, 0, 4, 4, "stated-size")
        # Pads apart, pads on one spot, a gap made up for by an overlap, wide holes, and a block beside the terminals.
        for pads in (tiled(step=1.05), tiled(step=0), tiled(step=1.12, across=0.91), tiled(drill=0.7), tiled(x=4)):
            self.assertIsNone(estimate("Lab:XR7731", pads, silk=corner_marks(2)))
        # A wide and a narrow tile that overlap, in either order.
        wide, narrow = ([land("EP", x, y, w, 1, 0.4) for y in (-0.56, 0.56)] for x, w in ((-0.35, 1.2), (0.55, 0.8)))
        for tiles in (wide + narrow, narrow + wide):
            self.assertIsNone(estimate("Lab:XR7731", [*quad(thermal=0), *tiles], silk=corner_marks(2)))
        # Round and tilted pads touch in one point at most, though the boxes around them fill the block.
        for shape in (dot(0, 0, 0.5)[:-1], [(0.5, 0), (0, 0.5), (-0.5, 0), (0, -0.5)]):
            part = placed("Lab:XR7731", tiled())
            for pad in part["pads"][-4:]:
                pad["outline"] = [[dict(x=pad["x"] + x, y=pad["y"] + y) for x, y in shape]]
            self.assertIsNone(reconstruct(part, [], [], points(corner_marks(2))))

    def test_unnamed_package_is_never_called_leadless(self):
        fab = rectangle(-2, -2, 2, 2)
        self.assertEqual(kind("Vendor:XR7731", quad(), fab), "neutral")
        self.assertEqual(kind("Vendor:XR7731", dual(), rectangle(-1.6, -1.5, 1.6, 1.5)), "chip")

    def test_short_rows_keep_the_drawn_way_round(self):
        def short(count, pitch):
            rows = [
                land(f"{sign}{i}", sign * 0.95, (i - (count - 1) / 2) * pitch, 0.6, 0.2)
                for sign in (-1, 1)
                for i in range(count)
            ]
            return [*rows, land("EP", 0, 0, 0.9, 1.2)]

        for pads in (short(3, 0.5), short(4, 0.4)):
            for size in ("2x3mm", "3x2mm"):
                for fab, evidence in ((rectangle(-1, -1.5, 1, 1.5), "fabrication"), ((), "stated-size")):
                    fit = estimate(f"Lab:DFN-6-1EP_{size}_P0.5mm", pads, fab)
                    self.assertBody(fit, 0, 0, 2, 3, evidence)
                    self.assertEqual(len(toes(pads, fit)), len(pads) - 1)

    def test_lands_that_leave_the_wrong_walls_settle_the_way_round(self):
        def rows(count):
            places = [(i - (count - 1) / 2) * 0.5 for i in range(count)]
            return [land(f"{x}{y}", x, y, 0.8, 0.25) for x in (-1, 1) for y in places]

        long_thermal = [*rows(3), land("EP", 0, 0, 0.8, 2.4)]
        for name, pads in (("Lab:DFN-6-1EP_2x3mm", long_thermal), ("Lab:DFN-10_2x3mm", rows(5))):
            self.assertBody(estimate(name, pads), 0, 0, 2, 3, "stated-size")

    def test_smaller_name_that_frees_no_end_keeps_the_drawing(self):
        fit = estimate("Lab:QFN-16_4.5x4.5mm", quad(2.2), rectangle(-2.5, -2.5, 2.5, 2.5))
        self.assertBody(fit, 0, 0, 5, 5)

    def test_lid_or_inner_frame_never_bares_a_covered_land(self):
        nested = [*rectangle(-2.5, -2.5, 2.5, 2.5), *rectangle(-2.1, -2.1, 2.1, 2.1)]
        inner = [*rectangle(-2, -2, 2, 2), *rectangle(-1.7, -1.7, 1.7, 1.7)]
        for size in ("", "_5x5mm", "_4.2x4.2mm"):
            self.assertBody(estimate(f"Lab:BGA-36{size}", grid(), nested), 0, 0, 5, 5)
        for size in ("", "_4x4mm"):
            self.assertBody(estimate(f"Lab:QFN-16{size}", quad(2.1, length=1.0), inner), 0, 0, 4, 4)

    def test_case_that_is_no_plain_outline_still_beats_its_lid(self):
        lid, inner = rectangle(-2.1, -2.1, 2.1, 2.1), rectangle(-1.7, -1.7, 1.7, 1.7)
        for angle in ANGLES:
            for shape in (rounded, joined, crooked):
                for size in ("", "_5x5mm"):
                    fit = estimate(f"Lab:BGA-36{size}", grid(), [*shape(5, 5), *lid], angle=angle)
                    self.assertEqual(toes(grid(), fit), [], (shape, size))
                    self.assertAlmostEqual(fit["width"], 5, delta=0.03)
                for size in ("", "_4x4mm"):
                    fit = estimate(f"Lab:QFN-16{size}", quad(2.1, length=1.0), [*shape(4, 4), *inner], angle=angle)
                    self.assertAlmostEqual(fit["height"], 4, delta=0.03)

    def test_extent_needs_strokes_along_half_of_each_wall(self):
        case = rectangle(-2, -2, 2, 2)

        def ticks(length, out=2.6):
            ends = ((-length / 2, length / 2),)
            lines = [[(a, s * out), (b, s * out)] for a, b in ends for s in (-1, 1)]
            return lines + [[(y, x) for x, y in line] for line in lines]

        stray = [dot(-3, -3)], [[(-3, -2.6), (-2.4, -2.6)], [(-2.7, -3), (-2.7, -2.2)]], ticks(2.5)
        for extra in stray:
            self.assertBody(estimate("Lab:QFN-16", quad(), [*case, *extra]), 0, 0, 4, 4)
        for length, width in ((2.4, 4), (2.6, 5)):
            fit = estimate("Lab:QFN-16", quad(), [*case, *ticks(length, 2.5)])
            self.assertBody(fit, 0, 0, width, width)
        inner = rectangle(-1.7, -1.7, 1.7, 1.7)
        for slip, width in ((0.079, 4.079), (0.081, 3.4)):
            fit = estimate("Lab:QFN-16", quad(2.1, length=1.0), [*crooked(4, 4, slip), *inner])
            self.assertAlmostEqual(fit["width"], width, delta=0.002)

    def test_strokes_that_overlap_count_once_along_a_wall(self):
        def walls(*spans):
            lines = [[(a, s * 2.5), (b, s * 2.5)] for a, b in spans for s in (-1, 1)]
            return [*rectangle(-2, -2, 2, 2), *lines, *([(y, x) for x, y in line] for line in lines)]

        for spans, width in ((((-0.8, 0.6), (-0.6, 0.8)), 4), (((-1.4, 0), (0, 1.4)), 5)):
            self.assertBody(estimate("Lab:QFN-16", quad(), walls(*spans)), 0, 0, width, width)

    def test_drawing_of_only_the_lid_never_bares_the_balls_beside_it(self):
        lid = rectangle(-1.9, -1.9, 1.9, 1.9)
        self.assertBody(estimate("Lab:BGA-36", grid(), lid), 0, 0, 4.4, 4.4, "pad-envelope")
        self.assertBody(estimate("Lab:BGA-36_5x5mm", grid(), lid), 0, 0, 5, 5, "stated-size")

    def test_grid_with_larger_corner_balls_keeps_its_drawn_case(self):
        pads = [dict(p, size=(0.5, 0.5)) if p["number"] in ("00", "05", "50", "55") else p for p in grid()]
        self.assertBody(estimate("Lab:BGA-36", pads, rectangle(-2.5, -2.5, 2.5, 2.5)), 0, 0, 5, 5)

    def test_flat_lands_may_stick_out_past_a_drawn_grid_case(self):
        case = rectangle(-1.5, -1.5, 1.5, 1.5)
        for reach in (1.4, 1.5):
            edge = [(s * reach, t) for s in (-1, 1) for t in (-0.8, 0, 0.8)]
            spots = [*edge, *((y, x) for x, y in edge), (0, 0)]
            pads = [land(i, x, y, 0.4, 0.4) for i, (x, y) in enumerate(spots, 1)]
            self.assertBody(estimate("Lab:LGA-13_3x3mm", pads, case), 0, 0, 3, 3)

    def test_frames_far_outside_the_lands_do_not_crowd_out_the_case(self):
        frames = [line for i in range(16) for line in rectangle(-30 - i, -30 - i, 30 + i, 30 + i)]
        fit = estimate("Lab:BGA-36", grid(), [*frames, *rectangle(-2.5, -2.5, 2.5, 2.5)])
        self.assertBody(fit, 0, 0, 5, 5)

    def test_outline_that_equals_the_stated_size_needs_no_seat(self):
        pads = quad(1.7, length=0.6, thermal=1.4)
        for half, width in ((1.6, 4), (1.7, 4)):
            fab = [*rectangle(-2, -2, 2, 2), *rectangle(-half, -half, half, half)]
            self.assertBody(estimate("Lab:QFN-16_4x4mm", pads, fab), 0, 0, width, width)
        for wrong, width in (("4.1x4.1mm", 4), ("4.12x4.12mm", 3.2)):
            fab = [*rectangle(-2.03, -2.03, 2.03, 2.03), *rectangle(-1.6, -1.6, 1.6, 1.6)]
            fit = estimate(f"Lab:QFN-16_{wrong}", pads, fab)
            self.assertAlmostEqual(fit["width"], 4.06 if width == 4 else width, delta=0.011)

    def test_drawing_that_matches_the_name_is_never_turned(self):
        rows = [land(f"{x}{y}", x, y, 0.8, 0.25) for x in (-0.7, 0.7) for y in (-0.5, 0, 0.5)]
        for size in ("2x3mm", "3x2mm"):
            fit = estimate(f"Lab:DFN-6_{size}", rows, rectangle(-1.5, -1, 1.5, 1))
            self.assertBody(fit, 0, 0, 3, 2)

    def test_outline_near_the_stated_size_wins(self):
        for half, width in ((2.1, 4.2), (2.15, 4.7)):
            fab = [*rectangle(-half, -half, half, half), *rectangle(-2.35, -2.35, 2.35, 2.35)]
            self.assertBody(estimate("Lab:QFN-16_4x4mm", quad(), fab), 0, 0, width, width)

    def test_silkscreen_level_with_square_lands_is_not_a_case(self):
        square = [land(f"{i}{j}", i, j * 0.65, 0.6, 0.5) for i in (-1, 1) for j in (-1, 1)]
        for pads in (square, [*square, land("EP", 0, 0, 0.6, 1)]):
            self.assertIsNone(estimate("Lab:DFN-4-1EP", pads, silk=corner_marks(1.3)))

    def test_silkscreen_that_frees_the_ends_contradicts_a_larger_name(self):
        for name, pads in (("QFN-16_5x5mm", quad()), ("QFN-16_4.9x4.9mm", quad(thermal=0))):
            self.assertIsNone(estimate(f"Lab:{name}", pads, silk=corner_marks(2.1)))
            self.assertEqual(estimate(f"Lab:{name}", pads)["evidence"], "pad-envelope")

    def test_every_known_case_is_free_of_harm_or_has_a_reason(self):
        seen = 0
        for key, name, pads, fab, silk, case in sweep():
            seen += 1
            fit = estimate(name, pads, fab, silk)
            hidden, bared = harm(pads, case, fit)
            if excuse(key):
                continue
            if hidden or (bared or 0) > 0.011 or not fit and key["fab"] != "none":
                self.fail(f"{key} {name}: {fit} hides {hidden} ends and bares {bared} mm")
        self.assertGreater(seen, 13000)

    def test_name_cannot_turn_bent_leads_into_a_leadless_body(self):
        pads, body = quad(reach=3.6, length=1.5), rectangle(-2, -2, 2, 2)
        for name in ("Lab:QFN-16", "Package_DFN_QFN:Custom", "Lab:LQFP-16"):
            fit = estimate(name, pads, body)
            self.assertEqual((fit["kind"], fit["evidence"]), ("chip", "perimeter-rows"))
        self.assertIsNone(estimate("Lab:QFN-16_4x4mm", pads))

    def test_long_lands_beside_a_drawn_case_outvote_a_leadless_name(self):
        quads, case = quad(reach=4.8, count=8, length=1.5, thermal=0), rectangle(-3.5, -3.5, 3.5, 3.5)
        self.assertEqual(estimate("Lab:QFN-32", quads, case)["evidence"], "perimeter-rows")
        self.assertIsNone(estimate("Lab:QFN-32_7x7mm", quads))
        rows = [land(i, x, y, 1.6, 0.6) for x in (-2.7, 2.7) for i, y in enumerate((-1.9, -0.6, 0.6, 1.9))]
        for angle in ANGLES:
            for name in ("Lab:QFN-8", "Lab:QFN-8_5x5mm"):
                fit = estimate(name, rows, rectangle(-1.95, -2.45, 1.95, 2.45), angle=angle)
                self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("chip", 3.9, 4.9), name)

    def test_name_that_fits_no_land_keeps_the_drawn_cover(self):
        tab = [land(1, 5, -2.5, 2, 1), land(3, 5, 2.5, 2, 1), land(2, -1, 0, 6, 6)]
        fit = estimate("Lab:DFN-3", tab, rectangle(-4, -3.3, 2.2, 3.3))
        self.assertEqual((fit["kind"], *box(fit)), ("neutral", -0.9, 0, 6.2, 6.6))
        self.assertEqual(toes(tab, fit), ["1", "3"])

    def test_size_that_fits_both_ways_round_is_not_guessed(self):
        for angle in ANGLES:
            for size in ("3x4mm", "4x3mm"):
                self.assertIsNone(estimate(f"Lab:DFN-10-1EP_{size}", dual(), angle=angle), size)
        long = dual(count=7)
        self.assertBody(estimate("Lab:DFN-14-1EP_3x4mm", long, rectangle(-1.5, -2, 1.5, 2)), 0, 0, 3, 4)

    def test_lands_stacked_under_the_middle_set_no_wall(self):
        stacked = [land(i, 0, 0, size, size) for i, size in enumerate((1.6, 1.2, 0.8, 0.4))]
        self.assertBody(estimate("Lab:LGA-4_2x2mm", stacked, rectangle(-1, -1, 1, 1)), 0, 0, 2, 2)
        self.assertIsNone(estimate("Lab:LGA-4_2x2mm", stacked))

    def test_many_outlines_and_lands_stay_cheap(self):
        balls = grid(50)
        half = 21
        case = rectangle(-half, -half, half, half)
        rings = [rectangle(-w, -w, w, w) for w in (half + 5 + i / 1000 for i in range(3000))]
        marks = [rectangle(x, y, x + 0.4, y + 0.4) for x, y in ((p["at"][0] - 0.2, p["at"][1] - 0.2) for p in balls)]
        start = perf_counter()
        self.assertEqual(kind("Lab:BGA-2500", balls, [line for ring in rings for line in ring]), "leadless")
        self.assertBody(estimate("Lab:BGA-2500", balls, [*case, *(line for m in marks for line in m)]), 0, 0, 42, 42)
        self.assertLess(perf_counter() - start, 5)

    def test_leaded_name_keeps_its_leads_beside_a_thermal_land(self):
        rows = [
            land(10 * side + i, x, (i - 4.5) * 0.65, 1.5, 0.4)
            for side, x in enumerate((-2.85, 2.85))
            for i in range(10)
        ]
        pads, fab = [*rows, land("EP", 0, 0, 3, 4.2)], rectangle(-3.2, -3.25, 3.2, 3.25)
        names = "HTSSOP-20-1EP_4.4x6.5mm Vendor_HTSSOP-20 PWP0020A PowerSSO-20 PowerSO-20 PG-TSDSO-20 SO-20-1EP TSSOPEP-20"
        self.assertEqual(kind("Package_DFN_QFN:HTSSOP-20", pads, fab), "chip")
        for name in (*names.split(), "TI HTSSOP-20"):
            for library in ("Package_SO:", "Lab:", ""):
                self.assertEqual(kind(library + name, pads, fab), "chip", library + name)

    def test_connector_named_like_a_leadless_part_stays_a_socket(self):
        pads, fab = dual(), rectangle(-1.6, -1.5, 1.6, 1.5)
        self.assertEqual(kind("Vendor:DFN-10", pads, fab), "leadless")
        for name in ("Vendor:FPC_DFN-10", "Connector_FFC-FPC:DFN-10", "Vendor:JST_DFN-10"):
            self.assertEqual(kind(name, pads, fab), "socket", name)

    def test_library_name_alone_is_not_a_package(self):
        for library in ("Package_DFN_QFN", "Package_BGA"):
            self.assertIsNone(estimate(f"{library}:XR7731", quad()))
        self.assertBody(
            estimate("Package_BGA:XR7731", grid(), rectangle(-2.5, -2.5, 2.5, 2.5)), 0, 0, 5, 5
        )
        soic = [land(i, x, y, 1.9, 0.6) for x in (-2.5, 2.5) for i, y in enumerate((-1.9, -0.6, 0.6, 1.9))]
        fit = estimate("Package_DFN_QFN:SOIC-8", soic, rectangle(-1.95, -2.45, 1.95, 2.45))
        self.assertEqual(fit["kind"], "chip")

    def test_sockets_adapters_modules_and_scribbles_are_not_leadless(self):
        fab = rectangle(-2, -2, 2, 2)
        for name in ("Socket:QFN-16_Socket", "Lab:QFN-16_Adapter", "RF_Module:LGA-16", "Lab:Conn_BGA-16", "Radio:XR7731"):
            self.assertNotEqual(kind(name, quad(), fab), "leadless", name)
        cross = [[(-0.5, 0), (0.5, 0)], [(0, -0.5), (0, 0.5)]]
        self.assertIsNone(estimate("Lab:QFN-16", quad(), cross))
        self.assertIsNone(estimate("Lab:QFN-16", quad(), rectangle(-2, -2, -1.6, -1.6)))
        self.assertIsNone(estimate("Lab:XR7731", grid()))


def written(name, ref, pads, fab, silk, at, angle, back):
    """Write a footprint as KiCad stores it. A rear footprint holds mirrored Y coordinates."""
    side, flip = ("B", -1) if back else ("F", 1)
    x, y = at
    lines = [
        f'(footprint "{name}" (layer "{side}.Cu") (at {x} {y} {angle})',
        f'(property "Reference" "{ref}" (at 0 0 {angle}) (layer "{side}.SilkS"))',
    ]
    for layer, strokes in ((f"{side}.Fab", fab), (f"{side}.SilkS", silk)):
        for line in strokes:
            if isinstance(line, dict):
                x, y = line["center"]
                ends = f"(center {x:.4f} {flip * y:.4f}) (end {x + line['radius']:.4f} {flip * y:.4f})"
                lines.append(f'(fp_circle {ends} (stroke (width 0.127) (type solid)) (fill no) (layer "{layer}"))')
                continue
            if len(line) == 3:
                points = " ".join(f"({key} {x:.4f} {flip * y:.4f})" for key, (x, y) in zip(("start", "mid", "end"), line))
                lines.append(f'(fp_arc {points} (stroke (width 0.1) (type solid)) (layer "{layer}"))')
                continue
            for (a, b), (c, d) in zip(line, line[1:]):
                ends = f"(start {a:.4f} {flip * b:.4f}) (end {c:.4f} {flip * d:.4f})"
                lines.append(f'(fp_line {ends} (stroke (width 0.1) (type solid)) (layer "{layer}"))')
    for p in pads:
        (a, b), (w, h) = p["at"], p["size"]
        form = "thru_hole circle" if p["drill"] else "smd rect"
        layers = '"*.Cu" "*.Mask"' if p["drill"] else f'"{side}.Cu" "{side}.Mask" "{side}.Paste"'
        drill = f'(drill {p["drill"]})' if p["drill"] else ""
        place = f"(at {a:.4f} {flip * b:.4f} {angle}) (size {w} {h})"
        lines.append(f'(pad "{p["number"]}" {form} {place} {drill} (layers {layers}))')
    return "\n".join(lines) + ")"


def arc_corners(width, height):
    """Keep the ends and the middle of each corner, which KiCad stores as one true arc."""
    return [line if len(line) == 2 else [line[0], line[3], line[6]] for line in rounded(width, height)]


def imported(footprints, more="", corner=(0, 0)):
    edge = f'(gr_rect (start {corner[0]} {corner[1]}) (end 150 60) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts"))'
    layers = '(0 "F.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (5 "F.SilkS" user)'
    layers += ' (7 "B.SilkS" user) (13 "F.Paste" user) (15 "B.Paste" user) (25 "Edge.Cuts" user)'
    layers += ' (35 "F.Fab" user) (33 "B.Fab" user)' + more
    head = f'(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (layers {layers})'
    with tempfile.TemporaryDirectory() as folder:
        (Path(folder) / "board.kicad_pcb").write_text("\n".join([head, *footprints, edge, ")\n"]))
        command = ["sh", tools / "import.sh", folder, "standalone"]
        board = json.loads(subprocess.run(command, check=True, capture_output=True).stdout)["board"]
    faces = ((False, board), (True, board["back"]))
    return {p["reference"]: (p, back) for back, face in faces for p in face["parts"] if p["mounted"]}


def leaves_open(part, others=()):
    """Tell whether the case of an imported part has an opening over all copper of its lands and those of other parts."""
    case = part.get("fit")
    rings = [ring for owner in (part, *others) for pad in owner["pads"] for ring in pad["outline"] if case]
    # Copper can cross the whole case, so every part of its rim counts.
    rim = [
        (p["x"] + (q["x"] - p["x"]) * i / 200, p["y"] + (q["y"] - p["y"]) * i / 200)
        for ring in rings for p, q in zip(ring, ring[1:] + ring[:1]) for i in range(200)
    ]  # fmt: skip
    for u, v in rim:
        spot = local(u - part["x"], v - part["y"], part["angle"])
        x, y = spot["x"], spot["y"]
        under = abs(x - case["offsetX"]) < case["width"] / 2 and abs(y - case["offset"]) < case["height"] / 2
        if under and not any(o["x"] < x < o["x"] + o["width"] and o["y"] < y < o["y"] + o["height"] for o in case.get("openings", ())):
            return False
    return True


class KicadTest(unittest.TestCase):
    def test_each_side_and_angle_centers_the_body_on_its_own_lands(self):
        dx, dy = 0.9, -0.55
        marks = [*chamfered(2, dx, dy), dot(dx - 2.7, dy - 2.7)]

        def moved_lines(lines):
            return [[(x + dx, y + dy) for x, y in line] for line in lines]

        ink, inner = moved_lines(corner_marks(2.1)), rectangle(-1.6, -1.6, 1.6, 1.6)
        pads = moved(quad(), dx, dy)
        variants = [
            ("Lab:QFN-16-1EP", pads, marks, [], "fabrication", 4),
            ("Lab:QFN-16_4x4mm", pads, [], [], "stated-size", 4),
            ("Lab:QFN-16", pads, [], ink, "silkscreen", 4.2),
            *(
                ("Lab:QFN-16_4x4mm", pads, [*moved_lines(shape(4, 4)), *moved_lines(inner)], [], "fabrication", 4)
                for shape in (rounded, joined, crooked)
            ),
            # The import keeps the ink of an arc, so half a pen width adds to each side.
            *(
                (name, pads, [*moved_lines(arc_corners(4, 4)), *moved_lines(inner)], [], "fabrication", 4.1)
                for name in ("Lab:QFN-16_4x4mm", "Lab:QFN-16")
            ),
        ]
        footprints, expected = [], {}
        for column, (angle, back) in enumerate((a, b) for a in (*ANGLES, 37) for b in (False, True)):
            for row, (name, lands, fab, silk, evidence, size) in enumerate(variants):
                ref = f"U{column * len(variants) + row + 1}"
                at = (10.13 + 14 * column, 6.07 + 6.5 * row)
                footprints.append(written(name, ref, lands, fab, silk, at, angle, back))
                expected[ref] = (back, evidence, size, angle)
        parts = imported(footprints)

        for ref, (back, evidence, size, angle) in expected.items():
            with self.subTest(ref=ref, angle=angle, back=back, evidence=evidence):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["kind"], fit["evidence"]), (back, "leadless", evidence))
                self.assertAlmostEqual(fit["width"], size, delta=0.02)
                self.assertAlmostEqual(fit["height"], size, delta=0.02)
                x, y = turn(fit["offsetX"], fit["offset"], part["angle"])
                thermal = next(p for p in part["pads"] if p["number"] == "EP")
                self.assertAlmostEqual(part["x"] + x, thermal["x"], delta=0.02)
                self.assertAlmostEqual(part["y"] + y, thermal["y"], delta=0.02)
                self.assertEqual(len(part["pads"]), 17)

    def test_open_pin_one_circle_leaves_the_corner_marks_in_charge(self):
        footprints, expected = [], {}
        for column, (angle, back) in enumerate((a, b) for a in (*ANGLES, 37) for b in (False, True)):
            for row, radius in enumerate((0.05, 0.127, 0.25, 0.6)):
                ref = f"U{column * 4 + row + 1}"
                ink = [*corner_marks(2.1), dict(center=(-3.2, -3.2), radius=radius)]
                at = (10.13 + 14 * column, 6.07 + 8 * row)
                footprints.append(written("Lab:QFN20", ref, quad(), [], ink, at, angle, back))
                expected[ref] = back, angle, radius
        parts = imported(footprints)

        for ref, (back, angle, radius) in expected.items():
            with self.subTest(angle=angle, back=back, radius=radius):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["kind"], fit["evidence"]), (back, "leadless", "silkscreen"))
                for actual, wanted in zip(box(fit), (0, 0, 4.2, 4.2)):
                    self.assertAlmostEqual(actual, wanted, delta=0.02)

    def test_silkscreen_gives_the_case_when_the_drawing_only_shows_leads(self):
        pads = [land(1, -2.54, 0, 2.5, 2.5, 1), land(2, 2.54, 0, 2.5, 2.5, 1)]
        stubs = [[(-1.65, 0), (-1.14, 0)], [(1.14, 0), (1.65, 0)]]
        can = dict(center=(0, 0), radius=5.08)
        places = [(20 + 25 * i, 20, angle, back) for i, (angle, back) in enumerate(((0, False), (90, True), (37, False), (270, True)))]
        parts = imported(
            [written("Lab:E5-10", f"C{i}", pads, stubs, [can], (x, y), a, b) for i, (x, y, a, b) in enumerate(places)]
        )
        for i, (*_, back) in enumerate(places):
            part, rear = parts[f"C{i}"]
            self.assertEqual((rear, part["fit"]["evidence"]), (back, "radial-can"))
            self.assertAlmostEqual(part["fit"]["width"], 10.16, delta=0.1)

    def test_unnamed_cases_survive_the_import_on_both_faces(self):
        case, small = rectangle(-2.4, -2.4, 2.4, 2.4), rectangle(-0.4, -0.4, 0.4, 0.4)
        variants = [
            (quad(2.4, length=0.5), [*case, [(-2.4, -1.4), (-1.4, -2.4)]], [], "fabrication", 4.8),
            (grid(2, 0.4, 0.23), [], [*small, dict(center=(-0.51, -0.51), radius=0.1)], "silkscreen", 0.8),
        ]
        footprints, expected = [], {}
        for column, (angle, back) in enumerate((a, b) for a in (*ANGLES, 37) for b in (False, True)):
            for row, (pads, fab, silk, evidence, size) in enumerate(variants):
                ref = f"U{column * len(variants) + row + 1}"
                at = (10.13 + 14 * column, 6.07 + 8 * row)
                footprints.append(written("Lab:XR7731", ref, pads, fab, silk, at, angle, back))
                expected[ref] = back, angle, evidence, size
        parts = imported(footprints)

        for ref, (back, angle, evidence, size) in expected.items():
            with self.subTest(angle=angle, back=back, evidence=evidence):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["kind"], fit["evidence"]), (back, "neutral", evidence))
                for actual, wanted in zip(box(fit), (0, 0, size, size)):
                    self.assertAlmostEqual(actual, wanted, delta=0.02)

    def test_leads_beside_a_case_stay_open_after_the_import(self):
        long = [land(1, -3.15, 0, 1.2, 3.4), land(2, 3.15, 0, 1.2, 3.4)]
        variants = [
            ("Lab:SOT23-3", "D", SOT23, FRAMED_SOT23, ("neutral", 1.3, 2.9)),
            ("Lab:SOT-563-6", "U", SOT563, OPEN_SOT563, ("chip", 1.3, 1.7)),
            ("Lab:R_2512_MM", "R", long, [], ("resistor", 6.3, 3.2)),
        ]
        footprints, expected = [], {}
        for column, (angle, back) in enumerate((a, b) for a in (*ANGLES, 37) for b in (False, True)):
            for row, (name, letter, pads, fab, wanted) in enumerate(variants):
                ref = f"{letter}{column + 1}"
                at = (10.13 + 14 * column, 6.07 + 9 * row)
                footprints.append(written(name, ref, pads, fab, [], at, angle, back))
                expected[ref] = back, wanted
        parts = imported(footprints)

        for ref, (back, wanted) in expected.items():
            with self.subTest(ref=ref, back=back):
                part, rear = parts[ref]
                fit = part.get("fit")
                self.assertEqual(rear, back)
                self.assertEqual(fit and (fit["kind"], round(fit["width"], 2), round(fit["height"], 2)), wanted)


if __name__ == "__main__":
    unittest.main()
