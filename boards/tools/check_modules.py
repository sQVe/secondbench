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
from modules import known_board, names_module, names_raised, states_board, valued_board
from reconstruct import pad_geometry, reconstruct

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
        pads = contacts(count=5)
        self.assertEqual(module(pads, outline())["axis"], module(pads[::-1], outline())["axis"])

    def test_pitch_comes_from_an_edge_with_contacts_in_different_places(self):
        stacked = [land(100 + i, 0, 12.05, 0.9, 1.5) for i in range(20)]
        fit = module([*contacts(below=0), *stacked], outline())
        self.assertBoard(fit)
        self.assertEqual((fit["axis"], fit["pitch"]), (1, 1.5))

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


KIT = "Lab:Radio_DevKit"
# Two rows of ten pins, each 1.27 inside a long wall of the drawn board.
KIT_BOX = (-10.16, -15, 10.16, 17)


def pins(count=10, across=8.89, drill=1.0, pitch=2.54):
    """Lay out one row of pins on each side of the origin, or a single row when they coincide."""
    sides = (-1, 1) if across else (0,)
    places = [(side * across, (i - (count - 1) / 2) * pitch) for side in sides for i in range(count)]
    return [land(i + 1, x, y, 1.7, 1.7, drill) for i, (x, y) in enumerate(places)]


class RaisedTest(unittest.TestCase):
    def assertRaised(self, fit, box_=KIT_BOX):
        self.assertIsNotNone(fit)
        self.assertEqual((fit["kind"], fit["evidence"]), ("module", "raised-board"))
        x, y, u, v = box_
        for actual, expected in zip(box(fit), ((x + u) / 2, (y + v) / 2, u - x, v - y)):
            self.assertAlmostEqual(actual, expected, delta=0.021)

    def test_board_on_two_rows_of_pins_stands_above_the_main_board(self):
        for angle in (*ANGLES, 37):
            for drawing in ("fab", "silk"):
                fit = estimate(KIT, pins(), angle=angle, **{drawing: rectangle(*KIT_BOX)})
                self.assertRaised(fit)
                self.assertEqual((fit["rise"], fit["depth"], fit["pitch"]), (11.04, 0.8, 2.54))
                self.assertNotIn("solderIds", fit)

    def test_wide_plated_land_between_the_rows_does_not_lay_the_board_flat(self):
        lands = [*pins(), land("EP", 0, 0, 3, 3, 1)]
        self.assertRaised(estimate("Lab:Module_AB12", lands, silk=rectangle(*KIT_BOX)))

    def test_board_on_one_row_of_pins_reaches_out_to_one_side(self):
        for inset in (1.27, 2.54):
            frame = (-inset, -14, 20, 14)
            self.assertRaised(estimate(KIT, pins(across=0), rectangle(*frame)), frame)
        for frame in ((-10, -14, 10, 14), (-1.27, -14, 20, 20), (-1.27, -14, 5, 14)):
            self.assertIsNone(estimate(KIT, pins(across=0), rectangle(*frame)), frame)

    def test_only_a_name_of_a_module_or_a_development_board_raises_it(self):
        for name in (
            "MODULE_AB12", "Lab:ESP32-DEVKITX", "Lab:Arduino_Mini", "Lab:ArduinoMini", "Lab:XR7_Dev_Board",
            "Lab:XR7-development-board", "Lab:Pico_THT", "Lab:NodeMCU_V9",
            "Lab:Pico_pin_or_castellation",
        ):  # fmt: skip
            self.assertTrue(names_raised(name), name)
        for name in (
            "Lab:AB12", "Module:AB12", "Arduino:AB12", "Lab:Submodule", "Lab:Arduino_Shield", "Lab:Pico_HAT",
            "Lab:Module_Socket", "Lab:Pico_Pin_Header", "Lab:Relay_Module", "Lab:LCD_Module", "Lab:Power_Module",
            "Lab:DIP-20_Module", "Lab:DIP20_Module", "Lab:SIP9_Module", "Lab:ArduinoNanoShield", "Lab:Feather_Wing",
            "Lab:Pico_Carrier", "Lab:Pico_FeatherWing", "Lab:7segment_Module", "Lab:2x7SEG_Module",
            "Lab:LCD20x4_Module", "Lab:Board_Castellated", "Lab:Device_Board", "Lab:PinHeader_1x20_P2.54mm_Vertical",
        ):  # fmt: skip
            self.assertFalse(names_raised(name), name)

    def test_plain_pair_of_headers_stays_plain(self):
        for name in ("Lab:AB12", "Lab:PinHeader_2x10", "Connector_PinHeader_2.54mm:PinHeader_1x10_P2.54mm_Vertical"):
            for ref in ("U3", "J3"):
                fit = estimate(name, pins(), rectangle(*KIT_BOX), ref=ref) or {}
                self.assertNotEqual(fit.get("evidence"), "raised-board", (name, ref))
                self.assertNotIn("rise", fit)

    def test_header_named_after_a_board_stays_a_header(self):
        def row(count, x=0.0, first=0):
            return [land(first + i + 1, x, i * 2.54, 1.7, 1.7, 1) for i in range(count)]

        slim = rectangle(-1.27, -1.27, 1.27, 36.83)
        wide = rectangle(-1.27, -1.27, 3.81, 49.53)
        lying = rectangle(1.5, -1.27, 4.04, 36.83)
        for board in ("ESP32", "Pico", "devkit_V1", "Castellated"):
            for name, pads, fab, kind, evidence in (
                ("PinHeader_1x15_P2.54mm_Vertical", row(15), slim, "header", "vertical-grid"),
                ("PinHeader_2x20_P2.54mm_Vertical", [*row(20), *row(20, 2.54, 20)], wide, "header", "vertical-grid"),
                ("PinSocket_1x15_P2.54mm_Vertical", row(15), slim, "socket", "vertical-grid"),
                ("PinHeader_1x15_P2.54mm_Horizontal", row(15), lying, "header", "bent-rows"),
                ("PinSocket_1x15_P2.54mm_Horizontal", row(15), lying, "socket", "bent-rows"),
            ):
                for ref in ("J1", "U1"):
                    fit = estimate(f"Lab:{name}_{board}", pads, fab, ref=ref)
                    self.assertIsNotNone(fit, (name, board))
                    self.assertEqual((fit["kind"], fit["evidence"]), (kind, evidence), (name, board))
        bare = "Lab:PinHeader_1x15_P2.54mm_Vertical_NoHeader_ESP32"
        self.assertIsNone(estimate(bare, row(15), slim, ref="J1"))

    def test_board_named_after_its_headers_is_raised(self):
        pads = [land(15 * side + i + 1, side * 25.4, i * 2.54, 1.7, 1.7, 1) for side in (0, 1) for i in range(15)]
        frame = (-1.6, -8, 27, 43.5)
        for ref in ("U1", "J1"):
            fit = estimate("Lab:PinHeader_2x15_P2.54mm_Vertical_esp32", pads, rectangle(*frame), ref=ref)
            self.assertRaised(fit, frame)

    def test_castellated_board_over_holes_keeps_its_flat_body(self):
        pads = [land(i + 1, 0, i * 2.54, 1.7, 1.7, 1) for i in range(10)]
        fit = estimate("Lab:Castellated_PinHeader_1x10", pads, rectangle(-1.27, -1.27, 1.27, 24.13), ref="U1")
        self.assertEqual((fit["kind"], fit["evidence"]), ("through", "drilled-fab"))

    def test_part_with_too_few_pins_for_a_row_keeps_its_case(self):
        pads = [land(1, 0, 0, 2.4, 2.4, 1.2), land(2, 12, 0, 2.4, 2.4, 1.2)]
        for ref in ("F1", "U1"):
            fit = estimate("Lab:Fuse_PICO_II_P12", pads, rectangle(2.44, -1.4, 9.56, 1.4), ref=ref)
            self.assertEqual((fit["kind"], fit["evidence"]), ("through", "drilled-fab"), ref)

    def test_narrow_in_line_case_is_no_board(self):
        for across, narrow, wide in (
            (3.81, (-5.08, -14, 5.08, 14), (-5.4, -14, 5.4, 14)),
            (0, (-1.27, -14, 7.83, 14), (-1.27, -14, 9.53, 14)),
        ):
            self.assertIsNone(estimate(KIT, pins(across=across), rectangle(*narrow)), across)
            self.assertRaised(estimate(KIT, pins(across=across), rectangle(*wide)), wide)

    def test_name_and_pins_without_a_drawing_that_explains_them_draw_no_body(self):
        x, y, u, v = KIT_BOX
        lines = rectangle(*KIT_BOX)
        self.assertIsNone(estimate(KIT, pins()))
        for i in range(4):
            self.assertIsNone(estimate(KIT, pins(), lines[:i] + lines[i + 1 :]), i)
        for frame in ((x - 3, y, u + 3, v), (x, y, u + 0.8, v), (x, y, u + 5, v), (-8.5, y, 8.5, v), (x, -9, u, 9)):
            self.assertIsNone(estimate(KIT, pins(), rectangle(*frame)), frame)

    def test_holes_that_take_no_header_draw_no_raised_board(self):
        lines = rectangle(*KIT_BOX)
        gone = pins()[:4] + pins()[5:]
        four = [*pins(), *(land(p["number"] + "B", p["at"][1], p["at"][0] * 1.6, 1.7, 1.7, 1) for p in pins())]
        for reason, pads in (
            ("small holes", pins(drill=0.6)),
            ("another pitch", pins(pitch=2)),
            ("surface pads", pins(drill=0)),
            ("a surface pad for each pin", [*pins(), *pins(drill=0)]),
            ("a gap in one row", gone),
            ("four pins in a row", pins(count=4)),
            ("rows on four sides", four),
        ):
            fit = estimate(KIT, pads, lines) or {}
            self.assertNotEqual(fit.get("evidence"), "raised-board", reason)

    def test_two_short_rows_can_belong_to_a_moulded_part(self):
        self.assertRaised(estimate(KIT, pins(count=7), rectangle(*KIT_BOX)))
        self.assertIsNone(estimate(KIT, pins(count=6), rectangle(*KIT_BOX)))
        frame = (-1.27, -10, 20, 10)
        self.assertRaised(estimate(KIT, pins(across=0, count=5), rectangle(*frame)), frame)

    def test_module_on_pins_never_rests_flat_on_the_main_board(self):
        gone = pins()[:4] + pins()[5:]
        self.assertEqual(estimate("Lab:AB12", gone, rectangle(-7, -15, 7, 17))["kind"], "through")
        self.assertIsNone(estimate(KIT, gone, rectangle(-7, -15, 7, 17)))

    def test_few_spare_pins_do_not_change_the_rows(self):
        spare = [land(f"D{i}", (i - 1) * 2.54, 15, 1.7, 1.7, 1) for i in range(3)]
        self.assertRaised(estimate(KIT, [*pins(), *spare], rectangle(*KIT_BOX)))

    def test_outlines_that_disagree_about_the_pins_draw_no_body(self):
        x, y, u, v = KIT_BOX
        lines = rectangle(*KIT_BOX)
        self.assertRaised(estimate(KIT, pins(), [*lines, *rectangle(-5, -8, 5, 8)]))
        for other in ((x, y, 5, v), (-5, -8, 9.5, 8), (x, y, u, 4)):
            self.assertIsNone(estimate(KIT, pins(), [*lines, *rectangle(*other)]), other)

    def test_outlines_that_disagree_about_a_neighbour_draw_no_body(self):
        x, y, u, v = KIT_BOX
        lines = [*rectangle(*KIT_BOX), *rectangle(x, y - 3, u, v)]
        part = placed(KIT, pins())

        def fitted(*contact):
            def blocked(case):
                return any(
                    abs(a - case["offsetX"]) < case["width"] / 2 and abs(b - case["offset"]) < case["height"] / 2
                    for a, b in contact
                )

            return reconstruct(part, points(lines), [], [], blocked)

        self.assertRaised(fitted(), (x, y - 3, u, v))
        # A part under both outlines stays below the board and does not rule it out.
        self.assertRaised(fitted((0, 0), (3, 5)), (x, y - 3, u, v))
        self.assertIsNone(fitted((0, y - 1.5)))
        # Two outlines this close leave no room for a contact between them.
        lines[4:] = rectangle(x, y - 0.15, u, v)
        self.assertRaised(fitted((0, y - 1.5)), (x, y - 0.15, u, v))

    def test_board_stays_within_the_courtyard(self):
        x, y, u, v = KIT_BOX
        court = rectangle(x - 0.5, y - 0.5, u + 0.5, v + 0.5)
        self.assertRaised(estimate(KIT, pins(), rectangle(*KIT_BOX), court=court))
        self.assertIsNone(estimate(KIT, pins(), rectangle(*KIT_BOX), court=rectangle(x, y + 1, u, v)))

    def test_hostile_drawing_stays_cheap(self):
        lattice = [line for i in range(80) for line in (level(i / 2 - 20, 20), [(i / 2 - 20, -20), (i / 2 - 20, 20)])]
        start = perf_counter()
        estimate(KIT, pins(), lattice)
        self.assertLess(perf_counter() - start, 1)


class ValuedTest(unittest.TestCase):
    FRAME = (-1.27, -14, 20, 14)

    def test_value_must_call_the_named_part_itself_a_board(self):
        for value, item in (
            ("AB1234 board", "Maker_AB1234"), ("ab1234 Breakout", "AB1234_Breakout"), ("AB1234-module", "Maker-ab1234-v2"),
            ("AB1234 Maker board", "Maker_AB1234"),
        ):  # fmt: skip
            self.assertTrue(states_board(value, f"Lab:{item}"), (value, item))
        for value, item in (
            ("AB1234 board", "Zed"), ("AB1234 board", "AB12345"), ("AB1234", "Maker_AB1234"), ("board", "Board"),
            ("Maker board", "Maker_AB1234"), ("AB1234 board cable", "Maker_AB1234"), ("Power AB1234 board", "Maker_AB1234"),
            ("AB1234 board", "Header_AB1234"), ("AB1234 board", "AB1234_Display"), ("board AB1234", "Maker_AB1234"),
            ("1234 board", "Maker_1234"), ("AB1 board", "Maker_AB1"), ("AB1234 board", "AB1234_Dip"),
            ("AB1234 board maker", "Maker_AB1234_Board"), ("", "Maker_AB1234"),
        ):  # fmt: skip
            self.assertFalse(states_board(value, f"Lab:{item}"), (value, item))
        self.assertFalse(states_board("AB1234 board", "AB1234:Zed"))
        self.assertFalse(states_board("AB1234 " * 5000 + "board", "Lab:Maker_AB1234"))

    def test_value_gives_a_board_only_with_its_pins_and_drawing(self):
        row, lines = pins(across=0), points(rectangle(*self.FRAME))

        def fitted(pads, lines, blocked=lambda case: False, value="AB1234 board"):
            part = dict(placed("Lab:Maker_AB1234", pads), value=value)
            return valued_board(part, pad_geometry(part), lines, blocked)

        self.assertEqual((fitted(row, lines)["kind"], fitted(row, lines)["evidence"]), ("module", "raised-board"))
        self.assertIsNone(fitted(row, lines, value="AB1234"))
        self.assertIsNone(fitted(row, []))
        self.assertIsNone(fitted(pins(across=0, drill=0.6), lines))
        self.assertIsNone(fitted([], lines))
        # Pads that cannot be measured have no geometry.
        self.assertIsNone(valued_board(dict(placed("Lab:Maker_AB1234", row), value="AB1234 board"), None, lines, None))
        # Two outlines disagree about the contact of another part between them.
        both = [*lines, *points(rectangle(-1.27, -14, 24, 14))]
        self.assertIsNone(fitted(row, both, lambda case: True))
        self.assertIsNotNone(fitted(row, both))


class KnownTest(unittest.TestCase):
    MICRO = "Lab:Pro_Micro"

    def known(self, name=MICRO, count=12, across=7.62, box=(-8.89, -16.51, 8.89, 16.51), shift=1.27, words=(), models=(), **options):
        """Fit a board on pins that lie `shift` below the middle, as those of a Pro Micro do."""
        angle = options.pop("angle", 0)
        pads = options.pop("pads", None) or moved(pins(count, across, **options), 0, shift)
        part = placed(name, pads, angle)
        return known_board(part, pad_geometry(part), points(rectangle(*box)), words, models)

    def test_a_known_board_needs_its_name_pins_and_outline(self):
        for angle in ANGLES:
            fit = self.known(angle=angle)
            self.assertEqual((fit["evidence"], fit["width"], fit["height"], fit["offsetX"], fit["offset"]), ("raised-board", 17.78, 33.02, 0, 0))
        for name in ("SPARKFUN_PRO_MICRO", "ProMicro", "ArduinoProMicro", "Pro-Micro"):
            self.assertIsNotNone(self.known(f"Lab:{name}"), name)
        for name in ("Pro_Micro_Socket", "Pro_Micro_ZigZag", "Pro_Mini", "Micro", "Shield_Pro_Micro", "Pololu_DRV8825"):
            self.assertIsNone(self.known(f"Lab:{name}"), name)
        self.assertIsNone(self.known("Pro_Micro:Zed"))
        carrier = dict(count=8, across=6.35, box=(-7.62, -10.16, 7.62, 10.16), shift=0)
        for name in ("POLOLU-DRV8825", "Pololu_A4988", "Pololu_Breakout-16_15.2x20.3mm"):
            fit = self.known(f"Lab:{name}", **carrier)
            self.assertEqual((fit["width"], fit["height"], fit["rise"], fit["depth"]), (15.24, 20.32, 11.04, 0.8), name)
        # The name of the chip alone does not name the board that carries it.
        for name in ("DRV8825", "A4988", "StepStick", "Pololu_Breakout-16"):
            self.assertIsNone(self.known(f"Lab:{name}", **carrier), name)

    def test_both_ends_and_both_directions_are_found(self):
        self.assertEqual(self.known(shift=-1.27)["offset"], 0)
        level = [dict(p, at=(p["at"][1], p["at"][0])) for p in moved(pins(12, 7.62), 0, 1.27)]
        fit = self.known(pads=level, box=(-16.51, -8.89, 16.51, 8.89))
        self.assertEqual((fit["width"], fit["height"], fit["axis"]), (33.02, 17.78, 1))

    def test_other_pins_or_another_outline_give_no_board(self):
        for change in (
            dict(count=11), dict(count=13), dict(across=6.35), dict(across=7.55), dict(shift=0), dict(shift=0.95), dict(pitch=2.48),
            dict(drill=0), dict(drill=0.6), dict(box=(-8.89, -16.51, 8.89, 16.1)), dict(box=(-8.5, -16.51, 8.89, 16.51)),
            dict(box=(-8.89, -16.51, 8.89, 17.78)), dict(box=(-8.89, -15.24, 8.89, 17.78)),
        ):  # fmt: skip
            self.assertIsNone(self.known(**change), change)
        for change in (dict(drill=0.65), dict(box=(-8.65, -16.51, 8.89, 16.25)), dict(shift=1.02)):
            self.assertIsNotNone(self.known(**change), change)
        full = moved(pins(12, 7.62), 0, 1.27)
        for pads in ([*full, land(25, 0, 0, 1.7, 1.7, 1)], [*full[:-1], dict(full[-1], number="1")]):
            self.assertIsNone(self.known(pads=pads))
        part = placed(self.MICRO, full)
        lines = points(rectangle(-8.89, -16.51, 8.89, 16.51))
        self.assertIsNotNone(known_board(part, pad_geometry(part), lines, (), ()))
        part["pads"][0]["slot"] = True
        self.assertIsNone(known_board(part, pad_geometry(part), lines, (), ()))

    def test_words_for_a_connector_leave_the_board_out(self):
        for text in (
            "ProMicro socket", "Female headers", "2x12 receptacle", "Receptacles", "Mill-Max 315", "millmax", "Conn_02x12_Counter_Clockwise", "CONN 24",
            "Connector_02x12", "Generic connector, double row, 02x12", "pinsocket", "socketed",
        ):  # fmt: skip
            self.assertIsNone(self.known(words=("zed", text)), text)
        for text in ("ATmega32U4", "Pro Micro footprint (with USB connector)", "stripped down", "reconn2"):
            self.assertIsNotNone(self.known(words=("zed", text)), text)
        for model in ("PinSocket_1x12_P2.54mm.step", "3d/pin_header_12.wrl", "C:\\3d\\Receptacle_12.wrl"):
            self.assertIsNone(self.known(models=("ArduinoProMicro.wrl", model)), model)
        self.assertIsNotNone(self.known(models=("Socket_boards/ArduinoProMicro.wrl", "socket\\ArduinoProMicro.wrl")))


class KicadTest(unittest.TestCase):
    def test_a_known_board_counts_for_any_designator_and_with_either_drawing(self):
        pads, frame = moved(pins(12, 7.62), 0, 1.27), rectangle(-8.89, -16.51, 8.89, 16.51)
        spots = [(ref, layer) for ref in ("U", "IC", "J", "A") for layer in ("fab", "silk")]
        for start in (0, 4):
            footprints = [
                written("Lab:Pro_Micro", f"{ref}{i}", pads, frame * (layer == "fab"), frame * (layer == "silk"), (20 + 25 * i, 25), 0, False)
                for i, (ref, layer) in enumerate(spots[start : start + 4], 1)
            ]
            hidden = '(model "Zed/PinSocket_1x12.step" (hide yes) (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))'
            for extra in ('(descr "Socket for a Pro Micro")', hidden):
                socket = written("Lab:Pro_Micro", "A9", pads, frame, [], (145, 25), 0, False)[:-1] + extra + ")"
                parts = imported([*footprints, socket])
                self.assertNotIn("fit", parts.pop("A9")[0], extra)
                self.assertEqual(len(parts), 4)
                for ref, (part, _) in parts.items():
                    self.assertEqual((part["fit"]["evidence"], part["fit"]["rise"]), ("raised-board", 11.04), ref)

    def test_a_known_board_stands_on_each_face_and_at_each_angle(self):
        row = moved(pins(8, 6.35), 6.35, 8.89)
        frame = rectangle(-1.27, -1.27, 13.97, 19.05)
        cases = [(angle, back) for angle in (0, 90, 180, 37) for back in (False, True)]
        parts = imported([
            written("Lab:Pololu_A4988", f"X{i}", row, frame, [], (20 + 32 * (i % 4), 28 + 40 * (i // 4)), angle, back)
            for i, (angle, back) in enumerate(cases)
        ])  # fmt: skip
        for i, (_, back) in enumerate(cases):
            part, rear = parts[f"X{i}"]
            fit = part["fit"]
            self.assertEqual((rear, fit["evidence"], fit["width"], fit["height"]), (back, "raised-board", 15.24, 20.32))
            middle = turn(fit["offsetX"], fit["offset"], part["angle"])
            pads = [sum(p[key] for p in part["pads"]) / 16 for key in "xy"]
            self.assertAlmostEqual(part["x"] + middle[0], pads[0], delta=0.02)
            self.assertAlmostEqual(part["y"] + middle[1], pads[1], delta=0.02)

    def test_value_raises_a_board_over_the_drawing_of_its_header(self):
        header = [rectangle(-1.27, -12.7, 1.27, 12.7), rectangle(*ValuedTest.FRAME)]
        cases = (
            ("Maker_AB1234", "AB1234 board", 1), ("Maker_AB1234", "AB1234", 0), ("Zed", "AB1234 board", 0),
            ("RJ45_AB1234", "AB1234 board", 0),
        )  # fmt: skip
        for back in (False, True):
            for name, value, raised in cases:
                text = written(f"Lab:{name}", "J3", pins(across=0), *header, (40, 30), 90, back)
                text = text.replace("(pad ", f'(property "Value" "{value}" (at 0 0) (layer "F.Fab"))\n(pad ', 1)
                fit = imported([text])["J3"][0].get("fit", {})
                self.assertEqual("rise" in fit, bool(raised), (name, value, back))
                if raised:
                    self.assertEqual((fit["width"], fit["height"]), (21.27, 28), back)

    def test_raised_board_changes_nothing_beneath_it(self):
        chip = [land(1, -1, 0, 1, 1), land(2, 1, 0, 1, 1)]
        case = rectangle(-1.5, -0.8, 1.5, 0.8)
        lower = [written("Lab:Chip", f"R{i}", chip, case, [], (30 + 4 * i, 30), 0, False) for i in range(3)]
        lower.append(written("Lab:Chip", "R9", chip, case, [], (30, 30), 0, True))
        for back in (False, True):
            above = written(KIT, "U1", pins(), rectangle(*KIT_BOX), [], (32, 30), 0, back)
            alone, both = imported(lower), imported([*lower, above])
            part, rear = both.pop("U1")
            self.assertEqual((part["fit"]["evidence"], rear), ("raised-board", back))
            self.assertEqual(both, alone)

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
