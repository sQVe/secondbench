"""Check bodies of castellated modules on invented footprints: which lands they hide and which ends stay in reach."""

from pathlib import Path
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from check_leadless import (
    ANGLES,
    box,
    estimate,
    imported,
    land,
    moved,
    placed,
    points,
    quad,
    rectangle,
    toes,
    turn,
    written,
)
from leadless_sweep import crooked, rounded
from modules import names_module
from reconstruct import reconstruct

NAME = "Lab:Radio_WROOM"
WIDTH, HEIGHT = 16, 24


def contacts(count=8, pitch=1.5, out=0.8, inside=0.7, below=5, drill=0):
    """Lay out lands that run out past the left, right and lower edges of a board around the origin."""
    size = out + inside
    pads = []
    for sign in (-1, 1):
        for i in range(count):
            x = sign * (WIDTH / 2 + (out - inside) / 2)
            pads.append(land(len(pads) + 1, x, HEIGHT / 2 - 2 - i * pitch, size, 0.9, drill))
    for i in range(below):
        pads.append(land(len(pads) + 1, (i - (below - 1) / 2) * pitch, HEIGHT / 2 + (out - inside) / 2, 0.9, size))
    return pads


def outline(grow=0.0):
    return rectangle(-WIDTH / 2 - grow, -HEIGHT / 2 - grow, WIDTH / 2 + grow, HEIGHT / 2 + grow)


def level(y, half=WIDTH / 2):
    return [(-half, y), (half, y)]


def overhung():
    """Draw a board whose connector sticks out over the middle of its upper edge."""
    corners = [(-8, -12), (-4, -12), (-4, -13.2), (4, -13.2), (4, -12), (8, -12), (8, 12), (-8, 12), (-8, -12)]
    return [list(edge) for edge in zip(corners, corners[1:])]


def ink(gap=0.3):
    """Draw silkscreen that breaks at every land."""
    left = [[(-8, -12), (-8, -0.95 - gap)], [(-8, 10.45 + gap), (-8, 12)]]
    right = [[(-x, y) for x, y in line] for line in left]
    lower = [[(-8, 12), (-3.45 - gap, 12)], [(3.45 + gap, 12), (8, 12)]]
    return [level(-12), *left, *right, *lower]


def shared(names="WROOM_WROVER", value="", rows=5, first=17, **options):
    """Estimate a footprint that holds the lower row of a shorter module under the drawn board."""
    second = [land(first + i, (i - 2) * 1.5, 6, 0.9, 1.5) for i in range(rows)]
    part = placed(f"Lab:{names}", [*contacts(), *second], **options)
    return reconstruct(dict(part, value=value), points(outline()), [], [])


def module(pads, fab=(), name=NAME, **options):
    fit = estimate(name, pads, fab, **options)
    return fit if fit and fit["kind"] == "module" else None


class ModuleTest(unittest.TestCase):
    def assertBoard(self, fit, x=0, y=0, width=WIDTH, height=HEIGHT, delta=0.021):
        self.assertIsNotNone(fit)
        self.assertEqual(fit["kind"], "module")
        for actual, expected in zip(box(fit), (x, y, width, height)):
            self.assertAlmostEqual(actual, expected, delta=delta)

    def test_board_hides_its_lands_but_leaves_each_edge_contact_in_reach(self):
        inner = [land("EP", 1, 2, 5, 5), land("T1", -3, -6, 1.2, 1.2)]
        pads = [*contacts(), *inner]
        for angle in (*ANGLES, 37):
            fit = module(pads, outline(), angle=angle)
            self.assertBoard(fit)
            self.assertEqual(toes(pads, fit), [p["number"] for p in contacts()])
            self.assertEqual(sorted(map(int, fit["solderIds"])), list(range(len(pads))))

    def test_board_is_found_wherever_it_lies_around_the_anchor(self):
        dx, dy = 9.3, -4.1
        fab = [[(x + dx, y + dy) for x, y in line] for line in outline()]
        self.assertBoard(module(moved(contacts(), dx, dy), fab), dx, dy)

    def test_only_whole_words_of_the_own_name_call_for_a_module(self):
        for name in (
            "Lab:ESP32-S9-WROOM", "Lab:esp32-wrover_b", "Lab:ESP32C3_Mini", "RaspberryPi_Pico_SMD", "Lab:XIAO-X1",
            "Lab:Board_Castellated", "Lab:MCU_castellations", "Lab:XBee_SMT", "Connector:Radio-Module",
        ):  # fmt: skip
            self.assertTrue(names_module(name), name)
        for name in (
            "Module:Carrier", "RF_Module:AB12", "ESP32-S2-WROOM:Regulator", "Lab:Submodule", "Lab:PicoBlade_2x07",
            "Lab:ESP32XYZ", "Lab:Modular", "Lab:Broomstick", "Lab:XIAOMI", "Lab:Module_Socket", "Lab:WROOM_Sockets",
            "Lab:Molex_Pico-Lock", "Lab:LCD-Module", "Lab:Relay_Module", "Lab:Pico_Pin_Headers", "Lab:Card_Module",
        ):  # fmt: skip
            self.assertFalse(names_module(name), name)

    def test_library_name_neither_adds_nor_removes_the_body(self):
        pads = contacts(below=0)[:-1]
        self.assertIsNone(module(pads, outline(), name="WROOM_Castellated:AB12"))
        self.assertBoard(module(pads, outline(), name="Connector_Socket:AB12_WROOM"))

    def test_outline_that_hides_or_misses_every_contact_is_no_board(self):
        for grow in (-0.8, 0.8, 2):
            self.assertIsNone(module(contacts(), outline(grow)), grow)

    def test_nested_frames_that_disagree_about_the_contacts_draw_no_body(self):
        for grow in (-0.4, 0.4):
            self.assertIsNone(module(contacts(), [*outline(), *outline(grow)]), grow)

    def test_frame_around_every_land_counts_only_within_the_courtyard(self):
        lines = [*outline(), *outline(1.2)]
        self.assertIsNone(module(contacts(), lines))
        self.assertBoard(module(contacts(), lines, court=outline(1)))

    def test_inner_frame_does_not_replace_the_board(self):
        self.assertBoard(module(contacts(), [*outline(), *outline(-3)]))

    def test_body_stays_within_the_courtyard(self):
        self.assertBoard(module(contacts(), outline(), court=outline(1)))
        self.assertIsNone(module(contacts(), outline(), court=outline(-0.1)))
        short = module(contacts(), outline(), court=rectangle(-9, -13, 9, 11.87))
        self.assertBoard(short, 0, -0.065, height=23.87)
        self.assertIsNone(module(contacts(), outline(), court=rectangle(-9, -13, 9, 11.8)))
        keepout = rectangle(-8, -17, 8, -12)
        court = [*rectangle(-9, -12.5, 9, 13)]
        self.assertBoard(module(contacts(), [*outline(), *keepout], court=court))

    def test_land_that_stands_clear_draws_no_body(self):
        for x, y in ((-12, 0), (0, 15), (-8.2, -12.2)):
            self.assertIsNone(module([*contacts(), land("X", x, y, 1, 1)], outline()), (x, y))

    def test_land_level_with_the_edge_is_no_contact(self):
        self.assertIsNone(module(contacts(out=0.05), outline()))

    def test_second_line_over_one_row_of_contacts_draws_no_body(self):
        for x in (-9.2, -8.4, 7.6):
            self.assertIsNone(module(contacts(), [*outline(), [(x, -12), (x, 12)], level(-12, 10), level(12, 10)]), x)

    def test_contacts_on_one_edge_or_too_few_contacts_draw_no_body(self):
        lower = [land(i + 1, (i - 6) * 1.1, 12, 0.6, 1.5) for i in range(13)]
        self.assertIsNone(module(lower, outline()))
        self.assertIsNone(module(contacts(count=4, below=3), outline()))

    def test_partial_outline_draws_no_body(self):
        lines = outline()
        for i in range(4):
            self.assertIsNone(module(contacts(), lines[:i] + lines[i + 1 :]), i)
        self.assertIsNone(module(contacts()))

    def test_overhanging_connector_does_not_hide_the_edge_of_the_board(self):
        self.assertBoard(module(contacts(), overhung()))

    def test_rounded_bevelled_or_crooked_outline_keeps_the_board(self):
        for shape in (rounded, crooked):
            lines = [line for line in shape(WIDTH, HEIGHT)]
            self.assertBoard(module(contacts(), lines), delta=0.03)
        corners = [(-8, -10), (-8, 12), (8, 12), (8, -12), (-6, -12), (-8, -10)]
        bevel = [list(edge) for edge in zip(corners, corners[1:])]
        self.assertBoard(module(contacts(), bevel))

    def test_line_between_antenna_and_contacts_leaves_the_can_off_the_antenna(self):
        fit = module(contacts(), [*outline(), level(-6)])
        self.assertBoard(fit)
        self.assertEqual([fit[k] for k in ("axis", "opening", "antenna", "depth")], [1, 1, 6, 3])
        self.assertIsNone(module(contacts(), [*outline(), level(-6), level(-8)]))

    def test_board_without_a_can_shows_only_its_laminate(self):
        fit = module(contacts(), outline())
        self.assertEqual((fit["antenna"], fit["depth"], fit["pitch"]), (0, 0.8, 1.5))
        self.assertEqual(module(contacts(), [*outline(), level(0)])["depth"], 0.8)

    def test_silkscreen_counts_only_where_it_breaks_at_the_lands(self):
        fit = module(contacts(), silk=ink())
        self.assertBoard(fit)
        self.assertEqual(fit["evidence"], "castellated-ink")
        self.assertIsNone(module(contacts(), silk=ink(gap=1.5)))
        bare = [p for p in contacts() if p["at"][0] > -8]
        self.assertIsNone(module([*bare, *contacts()[:3]], silk=ink()))

    def test_module_that_may_stand_on_pins_gets_no_flat_board(self):
        self.assertIsNone(module(contacts(drill=1), outline()))
        holes = [land(p["number"], p["at"][0] * 0.9, p["at"][1], 1.1, 1.1, 0.65) for p in contacts()[:16]]
        self.assertIsNone(module([*contacts(inside=1), *holes], outline()))

    def test_vias_and_separate_holes_lie_under_the_board(self):
        vias = [land(p["number"], p["at"][0], p["at"][1], 0.6, 0.6, 0.3) for p in contacts()[:16]]
        fit = module([*contacts(), *vias], outline())
        self.assertBoard(fit)
        self.assertEqual(sorted(map(int, fit["solderIds"])), list(range(len(contacts()))))
        debug = [land(f"D{i}", i * 2.54, 3, 1.7, 1.7, 1) for i in range(3)]
        self.assertBoard(module([*contacts(), *debug], outline()))

    def test_second_row_of_edge_contacts_keeps_the_body_of_the_older_rules(self):
        older = shared("AB12")
        for value in (
            "", "ESP-WROOM-32", " \\t\\nESP32-WROOM-32E-N4", "ESP32", "WROVER_and_WROOM", "WROVERS", "1k",
            "ESP32-WROVER/WROOM32", "WROOMS WROVER", "ESP32WROOM/WROVER",
        ):  # fmt: skip
            for angle in ANGLES:
                self.assertEqual(shared(value=value, angle=angle), shared("AB12", angle=angle), value)
        self.assertNotEqual((older or {}).get("kind"), "module")

    def test_value_that_names_only_the_longer_module_keeps_its_board(self):
        for value in ("ESP32-WROVER-E", '"esp32-wrover"'):
            self.assertBoard(shared(value=value))
        self.assertEqual(shared("WROOM", value="ESP32-WROVER-E"), shared("AB12"))

    def test_a_ground_contact_repeated_under_the_board_is_no_second_row(self):
        for count in (1, 2):
            self.assertBoard(shared(rows=count))
        ground = [land(1, x, y, 1.5, 1.5) for x in (-2, 0, 2) for y in (-2, 0, 2)]
        blank = [land("", x, 5, 1, 1) for x in (-2, 0, 2)]
        drilled = [land(i, i - 4, 7, 0.6, 0.6, 0.3) for i in range(2, 6)]
        self.assertBoard(module([*contacts(), *ground, *blank, *drilled], outline()))

    def test_second_row_with_its_own_numbers_keeps_the_body_of_the_older_rules(self):
        for angle in (*ANGLES, 37):
            self.assertEqual(shared(first=115, angle=angle), shared("AB12", first=115, angle=angle))
        self.assertBoard(shared(first=115, value="ESP32-WROVER-E"))
        self.assertBoard(shared(first=115, rows=2))

    def test_lands_that_do_not_copy_the_edge_contacts_are_no_second_row(self):
        def under(y=6, size=(0.9, 1.5), pitch=1.5, drill=0, number="B{}"):
            return [land(number.format(i), (i - 2) * pitch, y, *size, drill) for i in range(5)]

        self.assertIsNone(module([*contacts(below=0), *under()], outline()))
        for reason, second in (
            ("contacts level with the edge", under(y=11.25)),
            ("test points", under(size=(1.2, 1.2))),
            ("lands across the row", under(size=(1.5, 0.9), pitch=1.7)),
            ("another pitch", under(pitch=2)),
            ("holes", under(drill=0.3)),
            ("one ground land in parts", under(number="GND")),
        ):
            with self.subTest(reason):
                self.assertBoard(module([*contacts(below=0), *second], outline()))

    def test_fine_pitch_chip_with_the_name_of_a_module_family_is_no_module(self):
        chip = quad(reach=5.3, count=26, pitch=0.35, thermal=6)
        self.assertIsNone(module(chip, rectangle(-5, -5, 5, 5), name="Lab:ESP32-P4"))

    def test_refused_outline_keeps_the_body_of_the_older_rules(self):
        holes = [land(p["number"], *p["at"], 1.5, 0.9, 0.8) for p in contacts(inside=0.75, out=0.75, below=0)]
        fits = [estimate(name, holes, outline()) for name in (NAME, "Lab:AB12")]
        self.assertEqual(fits[0], fits[1])
        self.assertEqual(fits[0]["kind"], "through")

    def test_order_of_lands_and_lines_does_not_matter(self):
        pads, lines = contacts(), [*outline(), level(-6), *outline(-3)]
        turned = [line[::-1] for line in lines[::-1]]
        fits = [module(p, fab) for p in (pads, pads[::-1]) for fab in (lines, turned)]
        shapes = [{k: v for k, v in fit.items() if k != "solderIds"} for fit in fits]
        self.assertTrue(all(shape == shapes[0] for shape in shapes))

    def test_hostile_drawings_stay_cheap(self):
        pads = [land(i, i % 20 - 10, i // 20 - 10, 0.5, 0.5) for i in range(400)]
        lattice = [line for i in range(80) for line in (level(i / 4 - 10, 12), [(i / 4 - 10, -12), (i / 4 - 10, 12)])]
        for options in (dict(fab=lattice), dict(silk=lattice)):
            start = perf_counter()
            module(pads, **options)
            self.assertLess(perf_counter() - start, 1)

    def test_drawing_or_footprint_beyond_the_limits_draws_no_body(self):
        inner = [land("GND", i % 20 / 2 - 5, i // 20 / 2 - 5, 0.3, 0.3) for i in range(400)]
        self.assertBoard(module([*contacts(), *inner[:300]], outline()))
        self.assertIsNone(module([*contacts(), *inner], outline()))

        def dashed(count):
            step = HEIGHT / count
            return [[(x, i * step - 12), (x, (i + 0.8) * step - 12)] for x in (-8, 8) for i in range(count)]

        for count, seen in ((40, True), (100, False)):
            fit = module(contacts(), [*dashed(count), level(-12), level(12)])
            self.assertEqual(fit is not None, seen, count)


class KicadTest(unittest.TestCase):
    def test_each_side_and_angle_keeps_the_board_on_its_own_lands(self):
        dx, dy = 1.3, -0.7
        pads = moved([*contacts(), land("EP", 0, 0, 5, 5)], dx, dy)
        fab = [[(x + dx, y + dy) for x, y in line] for line in overhung()]
        footprints, expected = [], {}
        for i, (angle, back) in enumerate((a, b) for a in (0, 90, 37) for b in (False, True)):
            ref = f"U{i + 1}"
            footprints.append(written(NAME, ref, pads, fab, [], (14 + 24 * i, 20), angle, back))
            expected[ref] = back
        absent = written(NAME, "U9", pads, fab, [], (130, 45), 0, False)
        footprints.append(absent.replace("(property", "(attr smd dnp) (property", 1))
        near = [land(1, -1, 0, 1, 1), land(2, 1, 0, 1, 1)]
        footprints.append(written("Lab:Chip", "R1", near, rectangle(-1.5, -0.8, 1.5, 0.8), [], (14, 20), 0, False))
        parts = imported(footprints)
        reverse = imported(footprints[::-1])

        self.assertNotIn("U9", parts)
        for ref, back in expected.items():
            with self.subTest(ref=ref):
                part, rear = parts[ref]
                fit = part["fit"]
                self.assertEqual((rear, fit["kind"], fit["width"], fit["height"]), (back, "module", 16, 24))
                x, y = turn(fit["offsetX"], fit["offset"], part["angle"])
                thermal = next(p for p in part["pads"] if p["number"] == "EP")
                self.assertAlmostEqual(part["x"] + x, thermal["x"], delta=0.02)
                self.assertAlmostEqual(part["y"] + y, thermal["y"], delta=0.02)
                other = reverse[ref][0]["fit"]
                self.assertEqual(*({k: v for k, v in f.items() if k != "solderIds"} for f in (fit, other)))


if __name__ == "__main__":
    unittest.main()
