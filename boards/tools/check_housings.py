"""Check housings of wire connectors on invented footprints: what they hide and leave open."""

from pathlib import Path
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from cases import steps
from check_leadless import (
    leaves_open,
    ANGLES,
    box,
    dot,
    estimate,
    imported,
    land,
    placed,
    points,
    rectangle,
    toes,
    turn,
    written,
)
from housings import housing
from leadless_sweep import crooked, rounded
from reconstruct import crowded, pad_geometry, reconstruct

TURNS = (*ANGLES, 37)
UPRIGHT = "Lab:Molex_Zed_12-34_1x04_P2.50mm_Vertical"
SIDEWAYS = "Lab:JST_ZED_S4B-ZED_1x04_P2.50mm_Horizontal"
TWO_WIRE = "Lab:Molex_Zed_12-34_1x02-1MP_P1.25mm_Horizontal"
CASE = (-2.2, -2.5, 9.7, 3.2)
SIDE_CASE = (-2.2, 1.4, 9.7, 8.5)
WIRE_CASE = (-3, -2, 3, 2.2)


def pins(count=4, pitch=2.5, size=(1.6, 1.9), drill=1.0):
    return [land(i + 1, i * pitch, 0, *size, drill) for i in range(count)]


def shifted(lines, dx, dy):
    return [[(x + dx, y + dy) for x, y in line] for line in lines]


def path(*corners):
    return [list(edge) for edge in zip(corners, corners[1:])]


def notched(left=-2.2, right=9.7, rear=-1.6, floor=1.4, front=8.5, arm=0.8):
    """Draw a case that lies in front of its pins and holds them between two arms."""
    inner = (left + arm, right - arm)
    return path(
        (left, rear), (inner[0], rear), (inner[0], floor), (inner[1], floor), (inner[1], rear), (right, rear),
        (right, front), (left, front), (left, rear),
    )  # fmt: skip


def two_wires():
    """Lay out two contacts behind a case and an anchor that runs out past each end."""
    signals = [land(1, -0.625, -2.3, 0.6, 1.6), land(2, 0.625, -2.3, 0.6, 1.6)]
    return [*signals, land("MP", -3, 1, 1.6, 2), land("MP", 3, 1, 1.6, 2)]


def housed(name, pads, fab=(), silk=(), court=(), contacts=(), role="unknown", mounted=True, angle=0, slot=False):
    """Fit a footprint by the rules for housings. The contacts of other parts are given in its own frame."""
    part = placed(name, pads, angle, "J1")
    part.update(layout=dict(role=role), mounted=mounted)
    if slot:
        part["pads"][0]["slot"] = True
    spots = []
    for x, y in contacts:
        u, v = turn(x, y, part["angle"])
        spots.append((part["x"] + u, part["y"] + v, 1))
    own = [(p["x"], p["y"], 0) for p in part["pads"]]
    drawings = points(fab), points(court), points(silk)
    contacts = sorted([*spots, *own])
    return housing(part, pad_geometry(part), *drawings, lambda case: crowded(part, case, contacts, 0))


def wired(pads, fab):
    """Fit a side-entry housing by the older rules, which know its name."""
    return estimate(SIDEWAYS, pads, fab, ref="J1")


FAMILIES = (
    (UPRIGHT, pins(), rectangle(*CASE), CASE, "top-entry", []),
    (SIDEWAYS, pins(), notched(), SIDE_CASE, "side-entry", ["1", "2", "3", "4"]),
    (TWO_WIRE, two_wires(), rectangle(*WIRE_CASE), WIRE_CASE, "anchored-row", ["1", "2", "MP", "MP"]),
)


class HousingTest(unittest.TestCase):
    def setUp(self):
        steps["left"] = 2_000_000

    def assertCase(self, fit, case, evidence=None, delta=0.021):
        self.assertIsNotNone(fit)
        if evidence:
            self.assertEqual(fit["evidence"], evidence)
        left, top, right, bottom = case
        expected = ((left + right) / 2, (top + bottom) / 2, right - left, bottom - top)
        for actual, value in zip(box(fit), expected):
            self.assertAlmostEqual(actual, value, delta=delta)

    def test_each_family_covers_its_case_and_leaves_its_open_metal_in_reach(self):
        for name, pads, fab, case, evidence, open_lands in FAMILIES:
            for angle in TURNS:
                with self.subTest(name=name, angle=angle):
                    fit = housed(name, pads, fab, angle=angle)
                    self.assertCase(fit, case, evidence)
                    self.assertEqual(toes(pads, fit), open_lands)

    def test_case_is_found_wherever_it_lies_around_the_anchor(self):
        dx, dy = -6.1, 4.3
        for name, pads, fab, case, evidence, _ in FAMILIES:
            away = [dict(p, at=(p["at"][0] + dx, p["at"][1] + dy)) for p in pads]
            fit = housed(name, away, shifted(fab, dx, dy))
            self.assertCase(fit, (case[0] + dx, case[1] + dy, case[2] + dx, case[3] + dy), evidence)

    def test_order_and_direction_of_lines_and_lands_do_not_matter(self):
        for name, pads, fab, *_ in FAMILIES:
            turned = [line[::-1] for line in fab[::-1]]
            fits = [housed(name, p, lines) for p in (pads, pads[::-1]) for lines in (fab, turned)]
            self.assertTrue(all(fit and fit == fits[0] for fit in fits), name)

    def test_library_name_neither_adds_nor_removes_a_case(self):
        for name, pads, fab, case, *_ in FAMILIES:
            item = name.partition(":")[2]
            self.assertIsNone(housed(f"{item}:AB12", pads, fab), name)
            self.assertCase(housed(f"Module_Tactile_Socket:{item}", pads, fab), case)

    def test_only_whole_words_of_the_footprint_name_count(self):
        for name in (
            "Lab:Molexa_Zed_1x04_P2.50mm_Vertical", "Lab:Like_Molex_Zed_1x04_P2.50mm_Vertical",
            "Lab:Molex_Zed_1x04_P2.50mm_Verticality", "Lab:Molex_Zed_1x04_P2.50mm", "Lab:Molex_Zed_1x04_Vertical",
            "Lab:Zed_1x04_P2.50mm_Vertical", "Lab:AB4B-EH", "Lab:B4B-EHX", "Lab:B4B",
        ):  # fmt: skip
            self.assertIsNone(housed(name, pins(), rectangle(*CASE)), name)
        for name in (
            "Lab:Molex_Zed_1x02_P1.25mm", "Lab:Zed_1x02-1MP_P1.25mm", "Lab:Like_Molex_Zed_1x02-1MP_P1.25mm",
            "Lab:B2B-PH", "Lab:XSM02B-GHS-TB1",
        ):  # fmt: skip
            self.assertIsNone(housed(name, two_wires(), rectangle(*WIRE_CASE)), name)

    def test_older_names_and_maker_codes_name_the_same_case(self):
        for name in (
            "Lab:Stocko_AB_1x04_P2.50mm_Vertical", "Lab:Molex_Zed_04x2.50mm_Straight", "Lab:B4B-EH-A",
            "Lab:X_B4B-XASK-1",
        ):  # fmt: skip
            self.assertCase(housed(name, pins(), rectangle(*CASE)), CASE, "top-entry")
        for name in ("Lab:SM02B-GHS-TB(LF)(SN)", "Lab:JST_S2B-PH-SM4-TB"):
            self.assertCase(housed(name, two_wires(), rectangle(*WIRE_CASE)), WIRE_CASE, "anchored-row")

    def test_pins_must_match_the_promised_count_and_pitch(self):
        fab = rectangle(*CASE)
        for pads in (pins(3), pins(5, 1.8), pins(pitch=2.4), [*pins()[:3], land(4, 7.9, 0, 1.6, 1.9, 1)]):
            self.assertIsNone(housed(UPRIGHT, pads, fab))
        ragged = [land(i + 1, i * 2.5, y, 1.6, 1.9, 1) for i, y in enumerate((0, 0.5, 1, 1.5))]
        self.assertIsNone(housed(UPRIGHT, ragged, fab))
        places = [(i * 2.5 + (row and i == 2) * 0.4, row * 2) for row in (0, 1) for i in range(4)]
        offset = [land(i + 1, x, y, 1.6, 1.6, 1) for i, (x, y) in enumerate(places)]
        self.assertIsNone(housed("Lab:Molex_Zed_2x04_P2.50mm_Vertical", offset, rectangle(-2.2, -2.5, 10, 5)))
        self.assertIsNone(housed(UPRIGHT, [dict(p, number="1") for p in pins()], fab))
        self.assertIsNone(housed("Lab:B4B-PH-K", pins(), fab))
        self.assertIsNone(housed(UPRIGHT, pins(drill=0), fab))
        for pads in (pins(3), pins(pitch=2.4)):
            self.assertIsNone(housed(SIDEWAYS, pads, notched()))
        for name in (SIDEWAYS.replace("P2.50", "P2.00"), f"{SIDEWAYS}ly"):
            self.assertIsNone(housed(name, pins(), notched()), name)

    def test_two_rows_and_staggered_pins_get_one_case(self):
        fab = rectangle(-2.2, -2.5, 9.7, 5)
        double = [land(4 * row + i + 1, i * 2.5, row * 2.5, 1.6, 1.6, 1) for row in range(2) for i in range(4)]
        fit = housed("Lab:Molex_Zed_2x04_P2.50mm_Vertical", double, fab)
        self.assertCase(fit, (-2.2, -2.5, 9.7, 5), "top-entry")
        stagger = [land(i + 1, i * 2.5, i % 2 * 2, 1.6, 1.6, 1) for i in range(4)]
        self.assertCase(housed(UPRIGHT, stagger, fab), (-2.2, -2.5, 9.7, 5), "top-entry")

    def test_outline_that_leaves_a_hole_open_is_no_upright_case(self):
        self.assertIsNone(housed(UPRIGHT, pins(), rectangle(-2.2, 0.2, 9.7, 5)))
        self.assertIsNone(housed(UPRIGHT, pins(), rectangle(-0.3, -2.5, 9.7, 3.2)))

    def test_outlines_that_disagree_about_the_metal_draw_no_case(self):
        tall = pins(size=(1.6, 4))
        near, far = rectangle(-2.2, -1.5, 9.7, 3.2), rectangle(-2.2, -1.9, 9.7, 3.2)
        self.assertCase(housed(UPRIGHT, tall, near), (-2.2, -1.5, 9.7, 3.2))
        self.assertIsNone(housed(UPRIGHT, tall, [*near, *far]))
        nearly = rectangle(-2.2, -1.55, 9.7, 3.2)
        self.assertCase(housed(UPRIGHT, tall, [*near, *nearly]), (-2.2, -1.55, 9.7, 3.2))
        self.assertCase(housed(UPRIGHT, pins(), [*near, *far]), (-2.2, -1.9, 9.7, 3.2))

    def test_open_outline_draws_no_case(self):
        for name, pads, fab, *_ in FAMILIES:
            self.assertIsNone(housed(name, pads), name)
            for i in range(4 if name != SIDEWAYS else 0):
                self.assertIsNone(housed(name, pads, fab[:i] + fab[i + 1 :]), (name, i))

    def test_short_marks_do_not_replace_a_wall(self):
        lines = rectangle(*WIRE_CASE)
        self.assertIsNone(housed(TWO_WIRE, two_wires(), [*lines[1:], [(-0.5, -2), (0.5, -2)]]))
        third = [(-2.2, -2.5), (2, -2.5)]
        self.assertIsNone(housed(UPRIGHT, pins(), [*rectangle(*CASE)[1:], third]))
        top, right, bottom, left = rectangle(*CASE)
        for sides, x in (((top, right, bottom), -2.2), ((top, bottom, left), 9.7)):
            self.assertIsNone(housed(UPRIGHT, pins(), [*sides, [(x, -2.5), (x, -0.6)]]), x)

    def test_pin_marks_beside_the_case_do_not_widen_it(self):
        mark = dot(CASE[0] - 1, CASE[1] - 1)
        self.assertCase(housed(UPRIGHT, pins(), [*rectangle(*CASE), mark]), CASE, "top-entry")

    def test_rounded_or_crooked_outline_keeps_the_case(self):
        for name, pads, _, case, evidence, open_lands in (FAMILIES[0], FAMILIES[2]):
            for shape in (rounded, crooked):
                lines = shape(case[2] - case[0], case[3] - case[1])
                lines = shifted(lines, (case[0] + case[2]) / 2, (case[1] + case[3]) / 2)
                fit = housed(name, pads, lines)
                self.assertCase(fit, case, evidence, delta=0.03)
                self.assertEqual(toes(pads, fit), open_lands)

    def test_case_stays_within_the_courtyard(self):
        for name, pads, fab, case, *_ in FAMILIES:
            roomy = rectangle(case[0] - 0.5, case[1] - 0.5, case[2] + 0.5, case[3] + 0.5)
            tight = rectangle(case[0] + 0.1, case[1] - 0.5, case[2] + 0.5, case[3] + 0.5)
            self.assertCase(housed(name, pads, fab, court=roomy), case)
            self.assertIsNone(housed(name, pads, fab, court=tight), name)

    def test_silkscreen_shows_a_case_only_for_an_upright_housing_without_a_drawing(self):
        for name, pads, lines, case, *_ in FAMILIES:
            fit = housed(name, pads, silk=lines)
            if name == UPRIGHT:
                self.assertCase(fit, case, "top-entry")
            else:
                self.assertIsNone(fit, name)
        self.assertIsNone(housed(UPRIGHT, pins(), fab=[dot(-3, -3)], silk=rectangle(*CASE)))

    def test_pins_behind_a_side_entry_case_stay_open_between_its_arms(self):
        for front, opening, case in ((8.5, 1, SIDE_CASE), (-8.5, -1, (-2.2, -8.5, 9.7, -1.4))):
            sign = 1 if front > 0 else -1
            lines = notched(rear=-1.6 * sign, floor=1.4 * sign, front=front)
            for fit in (housed(SIDEWAYS, pins(), lines), wired(pins(), lines)):
                self.assertCase(fit, case, "side-entry")
                self.assertEqual((fit["axis"], fit["opening"], fit["pitch"]), (1, opening, 2.5))

    def test_side_entry_case_without_a_clear_notch_keeps_the_older_body(self):
        closed = rectangle(-2.2, -1.6, 9.7, 8.5)
        inner = [[(-1.4, 1.4), (8.9, 1.4)]]
        arms = [[(-1.4, -1.6), (-1.4, 1.4)], [(8.9, -1.6), (8.9, 1.4)]]
        partial = [[(0, 1.4), (5, 1.4)]]
        stubs = [[(-1.4, 0.4), (-1.4, 1.4)], [(8.9, 0.4), (8.9, 1.4)]]
        for extra in ([], inner, [*inner, *arms], [*inner, *stubs], partial):
            self.assertIsNone(housed(SIDEWAYS, pins(), [*closed, *extra]))
            fit = wired(pins(), [*closed, *extra])
            self.assertCase(fit, (-2.2, -1.6, 9.7, 8.5), "side-entry")
            self.assertEqual(toes(pins(), fit), [])
        one_arm = notched()
        del one_arm[1]
        self.assertIsNone(housed(SIDEWAYS, pins(), one_arm))
        fit = wired(pins(), one_arm)
        self.assertCase(fit, (-2.2, -1.6, 9.7, 8.5), "side-entry")

        short_arms = notched()
        short_arms[1] = short_arms[3] = [(-1.4, 0.4), (-1.4, 1.4)]
        short_arms.append([(8.9, 0.4), (8.9, 1.4)])
        for lines in (short_arms, notched(arm=3)):
            self.assertIsNone(housed(SIDEWAYS, pins(), lines))
            self.assertCase(wired(pins(), lines), (-2.2, -1.6, 9.7, 8.5), "side-entry")

    def test_notch_needs_a_drawn_front_but_its_floor_may_lie_over_the_pins(self):
        open_front = [line for line in notched() if any(y != 8.5 for _, y in line)]
        self.assertIsNone(housed(SIDEWAYS, pins(), open_front))
        self.assertIsNone(wired(pins(), open_front))
        cut = path(
            (-2.2, -1.6), (-1.4, -1.6), (-1.4, 1.4), (8.9, 1.4), (8.9, -1.6), (9.7, -1.6),
            (9.7, 8.2), (9.4, 8.5), (-1.9, 8.5), (-2.2, 8.2), (-2.2, -1.6),
        )  # fmt: skip
        self.assertCase(wired(pins(), cut), (-2.2, 1.4, 9.7, 8.5), "side-entry")
        for floor in (-0.5, 0.25):
            self.assertCase(wired(pins(), notched(floor=floor)), (-2.2, floor, 9.7, 8.5), "side-entry")

    def test_lopsided_side_entry_case_stops_at_its_notch(self):
        lines = notched(left=-3.4)
        fit = housed(SIDEWAYS, pins(), lines)
        self.assertCase(fit, (-3.4, 1.4, 9.7, 8.5), "side-entry")
        self.assertEqual(toes(pins(), fit), ["1", "2", "3", "4"])
        self.assertIsNone(housed(SIDEWAYS, pins(), lines, court=rectangle(-3, -3, 11, 9)))

    def test_two_wire_case_needs_contacts_behind_it_and_an_anchor_past_each_end(self):
        lines, pads = rectangle(*WIRE_CASE), two_wires()
        covered = [dict(p, at=(p["at"][0], -1.1)) if p["number"] == "1" else p for p in pads]
        opposed = [dict(p, at=(p["at"][0], 2.5)) if p["number"] == "1" else p for p in pads]
        corner = [dict(p, at=(-2.9, -2.3)) if p["number"] == "1" else p for p in pads]
        renamed = [dict(p, number="3") if p["number"] == "2" else p for p in pads]
        inside = [dict(p, at=(2, 1)) if p["at"] == (3, 1) else p for p in pads]
        together = [dict(p, at=(3, 0)) if p["at"] == (-3, 1) else p for p in pads]
        drilled = [dict(p, drill=0.3) if p["number"] == "2" else p for p in pads]
        extra = [*pads, land("MP", 3, -1, 1.6, 1)]
        repeated = [dict(p, number="1") if p["number"] == "2" else p for p in pads]
        beside = [dict(p, at=(p["at"][0] * 4 / 3, 1)) if p["number"] == "MP" else p for p in pads]
        ahead = [dict(p, at=(p["at"][0], 4)) if p["number"] == "MP" else p for p in pads]
        wrongs = (covered, opposed, corner, renamed, inside, together, drilled, pads[:3], extra, repeated, beside, ahead)
        for wrong in wrongs:
            self.assertIsNone(housed(TWO_WIRE, wrong, lines))
        fit = housed(TWO_WIRE, pads, lines)
        self.assertEqual((fit["axis"], fit["pitch"]), (1, 1.25))
        turned = [dict(p, at=(p["at"][0], -p["at"][1])) for p in pads]
        self.assertEqual(housed(TWO_WIRE, turned, rectangle(-3, -2.2, 3, 2))["opening"], -fit["opening"])

    def test_case_never_hides_a_contact_of_another_part(self):
        for name, pads, fab, case, *_ in FAMILIES:
            left, top, right, bottom = case
            for angle in TURNS:
                middle = (left + right) / 2
                for x, y in ((left + 0.1, bottom - 0.1), (right - 0.1, top + 0.1), (middle, bottom - 0.1)):
                    self.assertIsNone(housed(name, pads, fab, contacts=[(x, y)], angle=angle), (name, angle, x, y))
                clear = [(left - 0.1, top), (right + 0.1, bottom), (left, bottom + 0.1), (right, top - 0.1)]
                self.assertCase(housed(name, pads, fab, contacts=clear, angle=angle), case)

    def test_part_that_is_absent_or_has_a_known_role_gets_no_case(self):
        for name, pads, fab, *_ in FAMILIES:
            self.assertIsNone(housed(name, pads, fab, mounted=False), name)
            self.assertIsNone(housed(name, pads, fab, role="test-point"), name)

    def test_new_cases_leave_most_of_the_work_for_a_board_to_the_other_rules(self):
        near = [(-2.3, y / 10) for y in range(50)]
        steps["left"] -= 199_960
        self.assertCase(housed(UPRIGHT, pins(), rectangle(*CASE), contacts=near), CASE)
        left = steps["left"]
        self.assertIsNone(housed(UPRIGHT, pins(), rectangle(*CASE), contacts=near))
        self.assertEqual(steps["left"], left)

    def test_only_a_part_that_the_other_rules_leave_bare_needs_a_new_case(self):
        lines = points(rectangle(*CASE))
        for name, ref, kind in (("Lab:B4B-EH-A", "U1", "through"), ("Lab:B4B-EH-A", "J1", None), (UPRIGHT, "U1", None)):
            first = reconstruct(placed(name, pins(), 0, ref), lines, [], [])
            self.assertEqual((first or {}).get("kind"), kind, (name, ref))
            self.assertCase(housed(name, pins(), rectangle(*CASE)), CASE, "top-entry")

    def test_flat_or_empty_drawings_draw_no_case(self):
        dashes = [[(-2, -2), (-1, -2)], [(1, -2), (2, -2)]]
        flat = [dashes, [[(-2, -2), (2, -2)]] * 2, [[(0, -2), (0, 2)]] * 2, [[(1, 1), (1, 1)]] * 2]
        flat += [[], [[]], [[]] * 4, [[(1, 1)]], [[(1, 1)]] * 4, rectangle(-3, -2, 3, -1.1), rectangle(0, -2, 0.9, 2)]
        for name in (UPRIGHT, SIDEWAYS, TWO_WIRE, "Lab:SM02B-GHS-TB", "Lab:B4B-EH-A"):
            for pads in (pins(), two_wires()):
                for lines in flat:
                    with self.subTest(name=name, pads=len(pads), lines=lines):
                        self.assertIsNone(housed(name, pads, lines))
                        self.assertIsNone(housed(name, pads, silk=lines))
        for lines in flat:
            for name, pads, fab, *_ in FAMILIES:
                housed(name, pads, fab, court=lines)
            wired(pins(), lines)

    def test_case_is_at_least_one_millimetre_deep(self):
        for half, fitted in ((0.45, False), (0.55, True)):
            fit = housed(UPRIGHT, pins(drill=0.4), rectangle(-2.2, -half, 9.7, half))
            self.assertEqual(fit is not None, fitted, half)

    def test_lands_without_size_do_not_stop_the_import(self):
        for name, pads, fab, *_ in FAMILIES:
            for size in ((0, 0), (0, 1), (1, 0)):
                for lines in (fab, [], [[(0, 0), (0, 0)]]):
                    housed(name, [dict(p, size=size) for p in pads], lines)
            housed(name, [dict(p, at=(0, 0)) for p in pads], fab)

    def test_contacts_without_a_pitch_draw_no_case(self):
        stacked = [dict(p, at=(0, 0)) for p in pins()]
        for width in (0.2, 0.1, 4):
            lines = notched(left=-width / 2 - 0.5, right=width / 2 + 0.5, arm=0.5)
            self.assertIsNone(housed(SIDEWAYS.replace("P2.50", "P0.00"), stacked, lines), width)
        self.assertIsNone(housed(UPRIGHT.replace("P2.50", "P0.0"), stacked, rectangle(*CASE)))
        together = [dict(p, at=(0, -2.3)) if p["number"] in "12" else p for p in two_wires()]
        upended = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in together]
        for pads, case in ((together, WIRE_CASE), (upended, (-2, -3, 2.2, 3))):
            self.assertIsNone(housed(TWO_WIRE, pads, rectangle(*case)))

    def test_hostile_drawings_stay_cheap(self):
        lattice = [
            line
            for i in range(120)
            for line in ([(i / 8 - 7, -12), (i / 8 - 7, 12)], [(-12, i / 8 - 7), (12, i / 8 - 7)])
        ]
        dashes = [[(x, i / 40), (x, (i + 0.5) / 40)] for x in (-1, 1) for i in range(3000)]
        wide = [[(-9, i / 10), (99, i / 10)] for i in range(4000)]
        wide += [[(i / 10, -9), (i / 10, 499)] for i in range(4000)]
        many = [land(i, i % 20, i // 20, 0.5, 0.5, 0.3) for i in range(400)]
        for name, pads, *_ in FAMILIES:
            for lines in (lattice, dashes, [*lattice, *dashes], wide):
                for lands in (pads, many):
                    start = perf_counter()
                    housed(name, lands, lines)
                    self.assertLess(perf_counter() - start, 1, name)
        start = perf_counter()
        housed("Lab:" + "molex_1x04_p2" * 20_000, pins(), rectangle(*CASE))
        self.assertLess(perf_counter() - start, 1)


class KicadTest(unittest.TestCase):
    def test_each_side_and_angle_keeps_the_case_on_its_own_lands(self):
        footprints, expected = [], {}
        for row, (name, pads, fab, case, evidence, _) in enumerate(FAMILIES):
            for column, (angle, back) in enumerate((a, b) for a in (0, 90, 37) for b in (False, True)):
                ref = f"J{row}{column}"
                at = (14 + 22 * column, 8 + 14 * row)
                footprints.append(written(name, ref, pads, fab, [], at, angle, back))
                expected[ref] = (back, case, evidence)
        parts, reverse = imported(footprints), imported(footprints[::-1])
        for ref, (back, case, evidence) in expected.items():
            with self.subTest(ref=ref):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["evidence"]), (back, evidence))
                self.assertAlmostEqual(fit["width"], case[2] - case[0], delta=0.02)
                self.assertAlmostEqual(fit["height"], case[3] - case[1], delta=0.02)
                self.assertEqual(fit, reverse[ref][0]["fit"])

    def test_board_with_a_flat_drawing_still_imports(self):
        dashes = [[(-2, -2), (-1, -2)], [(1, -2), (2, -2)]]
        twice = [[(-2, -2), (2, -2)]] * 2
        footprints = [
            written("Lab:SM02B-GHS-TB", f"J{i}", two_wires(), lines, [], (20 + 20 * i, 20), 0, i % 2 == 1)
            for i, lines in enumerate((dashes, dashes, twice, twice))
        ]
        parts = imported(footprints)
        self.assertEqual(sorted(parts), ["J0", "J1", "J2", "J3"])
        self.assertFalse(any("fit" in part for part, _ in parts.values()))

    def test_only_a_fitted_neighbour_with_a_contact_on_this_face_blocks_a_new_case(self):
        fab = rectangle(*CASE)
        chip = [land(1, 0, 0, 0.6, 0.6), land(2, 1.2, 0, 0.6, 0.6)]
        inside, outside = (2, 2.4), (2, 6)
        cases = {
            "J1": (inside, False, "smd", False),
            "J2": (outside, False, "smd", True),
            "J3": (inside, True, "smd", True),
            "J4": (inside, False, "smd dnp", True),
        }
        footprints = []
        for i, (ref, (spot, back, flags, _)) in enumerate(cases.items()):
            at = (12 + 28 * i, 20)
            footprints.append(written(UPRIGHT, ref, pins(), fab, [], at, 0, False))
            near = written("Lab:Chip", f"X{i}", chip, [], [], (at[0] + spot[0], at[1] + spot[1]), 0, back)
            footprints.append(near.replace("(property", f"(attr {flags}) (property", 1))
        older = written(SIDEWAYS, "J6", pins(), notched(), [], (12, 45), 0, False)
        footprints += [older, written("Lab:Chip", "X9", chip, [], [], (14, 50), 0, False)]
        absent = written(UPRIGHT, "J5", pins(), fab, [], (124, 20), 0, False)
        footprints.append(absent.replace("(property", "(attr through_hole dnp) (property", 1))
        for order in (footprints, footprints[::-1]):
            parts = imported(order)
            self.assertNotIn("J5", parts)
            self.assertIn("fit", parts["J6"][0])
            for ref, (*_, fitted) in cases.items():
                part, near = parts[ref][0], parts.get(ref.replace("J", "X").translate(str.maketrans("1234", "0123")), [None])[0]
                self.assertEqual("fit" in part and "openings" not in part["fit"], fitted, ref)
                self.assertTrue(fitted or leaves_open(part, [near]), ref)


if __name__ == "__main__":
    unittest.main()
