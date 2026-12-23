"""Check boards that a designer drew around header rows: which drawings raise one and which leave the headers alone."""

import json
from itertools import permutations
from math import cos, hypot, sin
from pathlib import Path
import subprocess
import sys
import tempfile
from time import perf_counter
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_other_side import ABOVE, BELOW, LANDS, SOCKET, model
from check_other_side import written as on_both_faces
from check_leadless import box, land, points, rectangle, turn, written
from modules import names_board, plugged_boards

MAIN = (0, 0, 100, 100)
PAIR = (30, 30, 60, 62)
TITLE = [((45, 46), None)]
SINGLE = (30, 30, 58, 58)


def spun(places, angle):
    """Turn places around the middle of the main board."""
    return [(50 + u, 50 + v) for u, v in (turn(x - 50, y - 50, angle) for x, y in places)]


def drawn(*frames, angle=0):
    return points([spun(line, angle) for frame in frames for line in rectangle(*frame)])


def header(ref, x, y, count=10, rows=1, across=True, value="", angle=0, pitch=2.54, **changes):
    """Place an upright header. Its first pin is at x, y and its row runs down, or to the right."""
    lean = angle + (0 if across else 90)
    (x, y), pads = spun([(x, y)], angle)[0], []
    for row in range(rows):
        for i in range(count):
            u, v = turn(row * pitch, i * pitch, lean)
            at = dict(x=round(x + u, 5), y=round(y + v, 5))
            pads.append(dict(at, id=f"{ref}.{row}.{i}", drill=1.0, outline=[[at]]))
    case = dict(
        kind="header", evidence="vertical-grid", axis=0, pitch=pitch, depth=pitch, rows=rows,
        width=rows * pitch, height=count * pitch, offsetX=(rows - 1) * pitch / 2, offset=(count - 1) * pitch / 2,
    )  # fmt: skip
    return dict(dict(reference=ref, value=value, package="Lab:Pins", x=x, y=y, angle=lean, mounted=True, models=[], layout={}, pads=pads, fit=case), **changes)


def pair(**options):
    """Place two rows that face each other, 2.5 mm from the walls of PAIR."""
    return [header("J1", 32.5, 34, **options), header("J2", 57.5, 34, **options)]


def named(value="I2C OLED 1", x=40.19, y=32.54, count=4, **options):
    """Place one row along the upper wall of SINGLE, over its middle."""
    return header("J3", x, y, count, across=False, value=value, **options)


def other(ref, *lands, at=(0, 0), angle=0, mounted=True, drills=(0,), package="", value="", **case):
    """Place another part with square-cornered lands, given by their edges on the board."""
    lands = lands or ((90, 90, 91, 91),)
    pads = [dict(id=f"{ref}.{i}", drill=drills[i % len(drills)], outline=points([[edge[0] for edge in rectangle(*land)]])) for i, land in enumerate(lands)]
    part = dict(reference=ref, value=value, package=package, x=at[0], y=at[1], angle=angle, mounted=mounted)
    part |= dict(models=[], pads=pads)
    return dict(part, fit=dict(dict(kind="chip", evidence="fabrication", offsetX=0, offset=0), **case)) if case else part


def raised(lines, front=(), back=(), edges=None, titles=TITLE, files=None):
    """Return the headers that show a board. PAIR has a title unless a test takes it away."""
    return [(part, case) for part, case in answered(lines, front, back, edges, titles, files) if "seat" in case]


def answered(lines, front=(), back=(), edges=None, titles=TITLE, files=None):
    """Return every changed header. A title without a text says ESP BOARD. Model files are given by reference."""
    titles = [(*title, "ESP BOARD")[:3] for title in titles]
    files = {id(part): files[part["reference"]] for part in (*front, *back) if part["reference"] in (files or {})}
    main = [points([[(MAIN[0], MAIN[1]), (MAIN[2], MAIN[1]), (MAIN[2], MAIN[3]), (MAIN[0], MAIN[3])]])[0]]
    layers = lines if lines and isinstance(lines[0][0], list) else [lines]
    return plugged_boards(layers, edges or main, (list(front), list(back)), titles, files)


class PluggedTest(unittest.TestCase):
    def assertBoard(self, found, frame, ref, angle=0):
        self.assertEqual([part["reference"] for part, _ in found], [ref])
        part, case = found[0]
        self.assertEqual((case["kind"], case["evidence"]), ("module", "raised-board"))
        self.assertAlmostEqual(case["rise"], 11.04)
        self.assertIs(case["seat"], part["fit"])
        x, y, width, height = box(case)
        corners = [turn(x + a * width / 2, y + b * height / 2, part["angle"]) for a in (-1, 1) for b in (-1, 1)]
        ends = sorted((part["x"] + u, part["y"] + v) for u, v in corners)
        wanted = sorted(spun([(a, b) for a in frame[::2] for b in frame[1::2]], angle))
        for p in ends:
            self.assertLess(min(hypot(p[0] - q[0], p[1] - q[1]) for q in wanted), 0.01)
        self.assertAlmostEqual(width * height, (frame[2] - frame[0]) * (frame[3] - frame[1]), delta=0.05)

    def test_two_facing_rows_carry_the_board_drawn_around_them(self):
        for angle in (0, 90, 180, 270, 37, 45.5):
            for options in ({}, dict(rows=2, count=8)):
                found = raised(drawn(PAIR, angle=angle), pair(angle=angle, **options))
                frame = PAIR
                if options:
                    # The second row of J2 lies nearer its wall.
                    found = raised(drawn((30, 30, 62, 62), angle=angle), pair(angle=angle, **options))
                    frame = (30, 30, 62, 62)
                self.assertBoard(found, frame, "J1", angle)

    def test_one_row_that_names_a_board_carries_it(self):
        for angle in (0, 90, 180, 270, 37):
            self.assertBoard(raised(drawn(SINGLE, angle=angle), [named(angle=angle)]), SINGLE, "J3", angle)

    def test_one_row_that_names_nothing_stays_a_header(self):
        for value in ("", "Conn_01x08", "GPIO", "ESP32", "Arduino", "I2C"):
            self.assertEqual(raised(drawn(SINGLE), [named(value)]), [], value)

    def test_only_a_text_that_names_nothing_else_names_a_board(self):
        nouns = ("oled", "lcd", "tft", "display", "screen", "module", "board", "breakout")
        for value in (*nouns, "I2C OLED 1", "0.96 inch Display", "TFT-ILI9341", "SPI Display 128x64", "ESP BOARD", "ESP32 module", " LCD\n2 ", "SPI_LCD - 2", "SH1106 OLED", "SSD1306 OLED", "ST7789 TFT"):
            self.assertTrue(names_board(value), value)
            self.assertTrue(names_board(value, paired=True), value)
        for value in ("ESP", "ESP32", "Arduino Nano", "Raspberry Pi Pico", "NodeMCU"):
            self.assertFalse(names_board(value), value)
            self.assertTrue(names_board(value, paired=True), value)
        for value in (
            "", "~", "Conn_01x04", "GPIO", "I2C", "128x64", "SSD1306", "OLED connector", "Wire to board", "To fan board",
            "LCD contrast", "Board to board", "Off-board", "Display harness", "LCD wires", "BOARD_ID", "LCD_BL",
            "ESP32 PROG", "DisplayPort", "Display Port", "LCD cable", "Board power", "OLED FPC", "Module UART", "LCD 5V",
            "Display 3V3", "LCD GPIO12", "LCD D7", "Main board", "Dashboard", "oled " * 13,
            "LCD 排线接口", "LCD接口", "OLED кабель", "ESP32 разъём", "Kein ÖLED", "ＬＣＤ", "LCD Ω", "Dev\u212ait LCD", "LCD\u00a02", "LCD+2",
            "~{LCD}", "${BOARD}", "LCD+", "LCD-", "+LCD", "-LCD", "LCD/2", "LCD & 2", "LCD (2)", "LCD, 2", "#LCD", "LCD_", "-", "_",
            "LCD CN101", "LCD USB300", "LCD J101", "LCD CN1001", "LCD USB3000", "LCD J1001", "LCD S1306", "LCD SSD130",
            "LCD SSD13060", "LCD ST101", "LCD SH1",
        ):  # fmt: skip
            self.assertFalse(names_board(value), value)
            self.assertFalse(names_board(value, paired=True), value)

    def test_two_rows_need_a_name(self):
        lines = drawn(PAIR)
        self.assertEqual(raised(lines, pair(), titles=[]), [])
        for value in ("ESP32", "OLED"):
            self.assertTrue(raised(lines, pair(value=value), titles=[]), value)
            # The value of a header elsewhere says nothing about this pair.
            self.assertEqual(raised(lines, [*pair(), named(value, x=80)], titles=[]), [], value)
        for spot, side, kept in (
            ((31, 31), False, True), ((31, 31), None, True), ((31, 31), True, False),
            ((29, 46), False, False), ((61, 46), False, False), ((45, 29), False, False), ((45, 63), False, False),
        ):  # fmt: skip
            self.assertEqual(bool(raised(lines, pair(), titles=[(spot, side)])), kept, (spot, side))
            self.assertEqual(bool(raised(lines, back=pair(), titles=[(spot, side and None if side is None else not side)])), kept)
        turned = spun([(31, 46)], 37)[0]
        self.assertTrue(raised(drawn(PAIR, angle=37), pair(angle=37), titles=[(turned, None)]))

    def test_rows_that_name_different_things_belong_to_no_one_board(self):
        for one, two in (("PORT A", "PORT B"), ("ESP32", "Pico"), ("", "GPIO")):
            first, last = pair()
            self.assertEqual(raised(drawn(PAIR), [dict(first, value=one), dict(last, value=two)]), [], one)

    def test_title_does_not_name_the_board_on_a_single_row(self):
        self.assertEqual(raised(drawn(SINGLE), [named("Conn_01x04")], titles=[((45, 46), None)]), [])

    def test_wall_moves_in_past_the_pad_of_another_part(self):
        lines = drawn(PAIR)
        for lands, frame in (
            ([(29, 40, 30.8, 41)], (30.8, 30, 60, 62)),
            ([(59.5, 40, 61, 41)], (30, 30, 59.5, 62)),
            ([(40, 29, 41, 31)], (30, 31, 60, 62)),
            ([(40, 61, 41, 63)], (30, 30, 60, 61)),
            # One wall that clears the first pad also clears the one at the corner.
            ([(29, 40, 31, 41), (29, 29, 30.9, 30.2)], (31, 30, 60, 62)),
            ([(29.6, 29, 32, 30.3)], (30, 30.3, 60, 62)),
            # Moving past one pad can bring the wall onto the next.
            ([(29, 40, 30.5, 41), (30.4, 50, 31, 51)], (31, 30, 60, 62)),
            ([(25, 40, 30, 41), (30, 28, 31, 30)], PAIR),
        ):
            self.assertBoard(raised(lines, [*pair(), *(other(f"R{i}", land) for i, land in enumerate(lands))]), frame, "J1")
            # Nobody fitted this part, so its pads do not matter.
            self.assertBoard(raised(lines, [*pair(), other("R1", *lands, mounted=False)]), PAIR, "J1")
        crossing = other("R1", (29, 40, 30.8, 41))
        self.assertBoard(raised(lines, pair(), [crossing]), PAIR, "J1")
        self.assertBoard(raised(lines, back=[*pair(), crossing]), (30.8, 30, 60, 62), "J1")

    def test_wall_moves_past_the_joints_of_a_part_on_the_other_face(self):
        joint = other("J9", (29, 40, 30.8, 41), drills=(1,))
        inside = other("J8", (44, 45, 46, 47), at=(45, 46), drills=(1,), kind="socket", width=4, height=4)
        for rear, frame in (([joint], (30.8, 30, 60, 62)), ([dict(joint, mounted=False)], PAIR), ([inside], PAIR)):
            self.assertBoard(raised(drawn(PAIR), pair(), rear), frame, "J1")
            self.assertBoard(raised(drawn(PAIR), rear, pair()), frame, "J1")

    def test_wall_through_the_pads_of_its_own_header_draws_no_board(self):
        first, last = pair()
        ring = [dict(p, outline=points([[edge[0] for edge in rectangle(p["x"] - 0.85, p["y"] - 0.85, p["x"] + 0.85, p["y"] + 0.85)]])) for p in first["pads"]]
        for wall, kept in ((31.6, True), (31.8, False)):
            self.assertEqual(bool(raised(drawn((wall, 30, 60, 62)), [dict(first, pads=ring), last])), kept, wall)

    def test_wall_that_cannot_clear_a_pad_draws_no_board(self):
        # The plastic of the header starts 1.27 mm before its pins.
        for edge, kept in ((31.2, True), (31.26, False)):
            found = raised(drawn(PAIR), [*pair(), other("R1", (29, 40, edge, 41))])
            self.assertEqual(bool(found), kept, edge)
        for edge, kept in ((58.8, True), (58.74, False)):
            found = raised(drawn(PAIR), [*pair(), other("R1", (edge, 40, 61, 41))])
            self.assertEqual(bool(found), kept, edge)
        # A board that lost much of one side no longer stands over the middle of its row.
        for edge, kept in ((30.4, True), (30.8, False)):
            found = raised(drawn(SINGLE), [named(x=39.19), other("R1", (29, 45, edge, 47))])
            self.assertEqual(bool(found), kept, edge)

    def test_wall_moves_at_most_one_pitch(self):
        for step, kept in ((2.5, True), (2.6, False)):
            for land in ((29, 45, 30 + step, 47), (58 - step, 45, 59, 47), (40, 58 - step, 50, 60)):
                found = raised(drawn(SINGLE), [named(), other("BT1", land)])
                self.assertEqual(bool(found), kept, land)
            # Each of these pads moves the wall by less.
            chain = [(29, 45, 31.4, 47), (31.3, 50, 30 + step, 52)]
            self.assertEqual(bool(raised(drawn(SINGLE), [named(), other("BT1", *chain)])), kept)
        far = other("BT1", (40, 40.4, 50, 60))
        self.assertEqual(raised(drawn(SINGLE), [named(), far]), [])
        self.assertBoard(raised(drawn(SINGLE), [named(), dict(far, mounted=False)]), SINGLE, "J3")

    def test_no_board_over_any_other_fitted_part(self):
        def stays(part, **options):
            return bool(raised(drawn(PAIR), [*pair(), part], **options))

        size = dict(width=2, height=2)
        beneath, beside = (44, 45, 46, 47), (62, 45, 64, 47)
        for case in (dict(kind="chip"), dict(kind="neutral"), dict(kind="header", evidence="bent-rows", pitch=2.54)):
            # Either the body or a pad is enough.
            for land, at, kept in ((beside, (45, 46), False), (beneath, (63, 46), False), (beside, (63, 46), True)):
                self.assertEqual(stays(other("U1", land, at=at, **size, **case)), kept, (case, land, at))
        for drills in ((0,), (0.8,)):
            self.assertFalse(stays(other("U1", beneath, drills=drills)), drills)
        part = other("U1", beneath, at=(45, 46), **size, kind="chip")
        self.assertTrue(stays(dict(part, mounted=False)))
        self.assertTrue(raised(drawn(PAIR), pair(), [part]))
        self.assertTrue(raised(drawn(PAIR), [part], pair()))
        self.assertEqual(raised(drawn(PAIR), back=[*pair(), part]), [])
        self.assertEqual(raised(drawn(SINGLE), [named(), part]), [])

    def test_wall_moves_past_pads_but_not_past_bodies(self):
        for reach, kept in ((0.05, True), (0.2, False)):
            body = other("U1", at=(29 + reach, 46), kind="chip", width=2, height=2)
            self.assertEqual(bool(raised(drawn(PAIR), [*pair(), body])), kept, reach)
        # The wall that clears the pad also leaves the body outside.
        body = other("U1", (29, 45, 30.6, 47), at=(29.5, 46), kind="chip", width=2, height=2)
        self.assertBoard(raised(drawn(PAIR), [*pair(), body]), (30.6, 30, 60, 62), "J1")

    def test_leaning_part_beside_a_leaning_board_is_not_beneath_it(self):
        x, y = spun([(65, 46)], 37)[0]
        slim = dict(kind="chip", width=2, height=30)
        for angle, kept in ((37, True), (-53, False)):
            part = other("U1", at=(x, y), angle=angle, **slim)
            self.assertEqual(bool(raised(drawn(PAIR, angle=37), [*pair(angle=37), part])), kept, angle)

    def test_second_header_names_the_one_that_shows_the_board(self):
        found = dict((part["reference"], case) for part, case in answered(drawn(PAIR), pair()[::-1]))
        self.assertEqual(found["J2"], dict(pair()[1]["fit"], mate="J1"))
        self.assertNotIn("mate", found["J1"])
        self.assertEqual(len(answered(drawn(SINGLE), [named()])), 1)

    def test_text_that_another_part_goes_by_names_no_board(self):
        away = (80, 80, 81, 81)
        for text, facts, kept in (
            ("ESP32", dict(value="ESP32-D0WD"), False), ("ESP32 BOARD", dict(package="Lab:QFN_ESP32S3"), False),
            ("ESP8266", dict(value="ESP8266EX"), False), ("ESP", dict(value="ESP8266EX"), False),
            ("NANO 2", dict(package="Lab:Molex-Nano-Fit"), False), ("SSD1306 OLED", dict(value="SSD1306"), False),
            ("OLED 1", dict(value="OLED"), False), ("LCD DISPLAY", dict(value="LCD"), False),
            ("ESP32", dict(value="ESP32-D0WD", mounted=False), True), ("ESP32", dict(package="ESP32:QFN"), True),
            ("ESP32", dict(value="ESP8266"), True), ("ESP32 BOARD", dict(value="Board clip"), True),
            ("BOARD 1", dict(package="Lab:Clip_1x10"), True), ("PI", dict(value="PIN"), True),
            ("SPI LCD 2 inch", dict(value="SPI flash, 2 inch"), True),
        ):  # fmt: skip
            part = other("U1", away, **facts)
            titles = [((45, 46), None, text)]
            self.assertEqual(bool(raised(drawn(PAIR), [*pair(), part], titles=titles)), kept, (text, facts))
            self.assertEqual(bool(raised(drawn(PAIR), pair(), [part], titles=titles)), kept, (text, facts))
        titles = [((45, 46), None, "ESP32")]
        # Only the name of the file counts, whichever way its path is written.
        for files, kept in (
            (["ESP32.step"], False), (["a.step", "WROOM_ESP32.wrl"], False), (["QFN.step"], True),
            (["C:\\lib\\ESP32.step"], False), (["C:\\ESP32\\QFN.step"], True), (["${LIB}/ESP32/QFN.step"], True),
        ):  # fmt: skip
            found = raised(drawn(PAIR), [*pair(), other("U1", away)], titles=titles, files=dict(U1=files))
            self.assertEqual(bool(found), kept, files)
        # The same holds for the value of the two headers, and they can share their value with the text.
        named_pair, chip = pair(value="ESP32"), other("U1", away, value="ESP32-D0WD")
        self.assertTrue(raised(drawn(PAIR), named_pair, titles=[]))
        self.assertTrue(raised(drawn(PAIR), named_pair, titles=titles))
        self.assertEqual(raised(drawn(PAIR), [*named_pair, chip], titles=[]), [])
        # One text that names only the board is enough.
        self.assertTrue(raised(drawn(PAIR), [*named_pair, chip], titles=[*titles, ((45, 50), None, "NANO")]))
        self.assertTrue(raised(drawn(SINGLE), [named(), other("U1", away, value="OLED")]))

    def test_header_with_the_first_name_shows_the_board(self):
        for names, shown in ((("J10", "J2"), "J2"), (("J2", "J1"), "J1"), (("", "J2"), "J2"), (("J2", ""), "J2")):
            headers = [dict(part, reference=ref) for part, ref in zip(pair(), names)]
            found = answered(drawn(PAIR), headers)
            self.assertEqual([part["reference"] for part, case in found if "seat" in case], [shown], names)
            self.assertEqual([case["mate"] for _, case in found if "mate" in case], [shown], names)
        # A shared or blank name cannot point to the board, so the second header stays as it is.
        for name in ("", "REF**"):
            found = answered(drawn(PAIR), [dict(part, reference=name) for part in pair()])
            self.assertEqual(["seat" in case for _, case in found], [True], name)

    def test_equal_drawings_that_fill_a_panel_are_no_plugged_in_boards(self):
        cells = [(5, 5, 35, 37), (45, 5, 75, 37), (5, 45, 35, 77), (45, 45, 75, 77)]
        headers = [
            header(f"J{2 * i + j + 1}", x + 2.5 + 25 * j, y + 4) for i, (x, y, *_) in enumerate(cells) for j in (0, 1)
        ]
        titles = [((x + 15, y + 16), None) for x, y, *_ in cells]
        panel = points([[(0, 0), (85, 0), (85, 85), (0, 85)]])
        roomy = points([[(0, 0), (90, 0), (90, 90), (0, 90)]])
        self.assertEqual(raised(drawn(*cells), headers, edges=panel, titles=titles), [])
        self.assertEqual(len(raised(drawn(*cells), headers, edges=roomy, titles=titles)), 4)
        # A single board that takes most of the main board is no panel, even when it is drawn twice.
        close = points([[(2, 4), (50, 4), (50, 60), (2, 60)]])
        self.assertTrue(raised([drawn(cells[0])] * 2, headers[:2], edges=close, titles=titles))

    def test_rows_stand_beside_the_walls(self):
        for wall, kept in ((27.6, True), (27.3, False)):
            self.assertEqual(bool(raised(drawn((wall, 30, 60, 62)), pair())), kept, wall)
        for wall, kept in ((62.4, True), (62.7, False)):
            self.assertEqual(bool(raised(drawn((30, 30, wall, 62)), pair())), kept, wall)
        for wall, kept in ((27.6, True), (27.3, False)):
            self.assertEqual(bool(raised(drawn((30, wall, 58, 58)), [named()])), kept, wall)

    def test_one_row_stands_over_the_middle_of_its_wall(self):
        for shift, kept in ((1.2, True), (-1.2, True), (1.4, False), (-1.4, False)):
            self.assertEqual(bool(raised(drawn(SINGLE), [named(x=40.19 + shift)])), kept, shift)

    def test_label_around_one_header_is_no_board(self):
        for depth, kept in ((10.2, False), (10.4, True)):
            self.assertEqual(bool(raised(drawn((30, 30, 58, 30 + depth)), [named()])), kept, depth)

    def test_short_rows_carry_no_board(self):
        for count, kept in ((7, True), (6, False)):
            self.assertEqual(bool(raised(drawn(PAIR), pair(count=count))), kept, count)
        self.assertEqual(raised(drawn(PAIR), pair(count=6, rows=2)), [])
        for count, x, kept in ((4, 40.19, True), (3, 41.46, False)):
            self.assertEqual(bool(raised(drawn(SINGLE), [named(count=count, x=x)])), kept, count)

    def test_rows_that_do_not_face_each_other_carry_no_board(self):
        first = header("J1", 32.5, 34)
        for other, kept in (
            (header("J2", 57.5, 35.2), True),
            (header("J2", 57.5, 35.4), False),
            (header("J2", 57.5, 34, 8), False),
            (header("J2", 57.5, 36.54, 8), False),
            # Only the last pins, or only the first, are level.
            (header("J2", 57.5, 39.08, 8), False),
            (header("J2", 57.5, 34, 9), False),
            (header("J2", 36, 58, 8, across=False), False),
        ):
            self.assertEqual(bool(raised(drawn(PAIR), [first, other])), kept)

    def test_group_box_around_headers_is_no_board(self):
        near = [header("J1", 32.5, 34), header("J2", 42.5, 34)]
        inner = [((37, 46), None)]
        self.assertEqual(raised(drawn((30, 30, 45, 62)), near, titles=inner), [])
        wider = [near[0], header("J2", 42.8, 34)]
        self.assertTrue(raised(drawn((30, 30, 45, 62)), wider, titles=inner))
        self.assertEqual(raised(drawn(PAIR), [*pair(), header("J4", 45, 34)]), [])
        self.assertEqual(raised(drawn(PAIR), [*pair(), header("J4", 45, 34, 2)]), [])
        in_line = [header("J1", 32.5, 34, across=False), header("J2", 60, 34, across=False)]
        self.assertEqual(raised(drawn((30, 31.5, 85.4, 42)), in_line), [])
        self.assertEqual(raised(drawn(SINGLE), [named(), header("J4", 40, 50, 2)]), [])

    def test_header_only_partly_inside_rules_the_outline_out(self):
        for third in (header("J4", 45, 50, 8), header("J4", 45, 25, 4), header("J4", 45, 61.8, 1, 2, False)):
            self.assertEqual(raised(drawn(PAIR), [*pair(), third]), [])
        self.assertTrue(raised(drawn(PAIR), [*pair(), header("J4", 45, 63, 4)]))
        # The wall runs through the holes of one row.
        self.assertEqual(raised(drawn((32.1, 30, 60, 62)), pair()), [])
        self.assertTrue(raised(drawn((31.9, 30, 60, 62)), pair()))

    def test_header_turned_against_the_outline_carries_no_board(self):
        for lean, kept in ((0.1, True), (3, False)):
            part = named(angle=lean)
            self.assertEqual(bool(raised(drawn(SINGLE), [part])), kept, lean)

    def test_board_stands_on_the_side_of_its_headers(self):
        self.assertBoard(raised(drawn(PAIR), back=pair()), PAIR, "J1")
        self.assertBoard(raised(drawn(SINGLE), back=[named()]), SINGLE, "J3")
        one, two = pair()
        self.assertEqual(raised(drawn(PAIR), [one], [two]), [])

    def test_only_upright_drilled_headers_at_header_pitch_count(self):
        def changed(**fit):
            return [dict(p, fit=dict(p["fit"], **fit)) for p in pair()]

        self.assertTrue(raised(drawn(PAIR), changed(kind="socket", depth=8.255)))
        self.assertEqual(raised(drawn(PAIR), changed(evidence="bent-rows")), [])
        self.assertEqual(raised(drawn(PAIR), pair(pitch=2)), [])
        self.assertEqual(raised(drawn(PAIR), pair(mounted=False)), [])
        self.assertEqual(raised(drawn(PAIR), pair(models=["header"])), [])
        self.assertEqual(raised(drawn(PAIR), pair(fit=None)), [])
        flat = [dict(p, pads=[dict(q, drill=0) for q in p["pads"]]) for p in pair()]
        self.assertEqual(raised(drawn(PAIR), flat), [])

    def test_only_one_plain_closed_rectangle_is_an_outline(self):
        x, y, u, v = PAIR
        lines = rectangle(*PAIR)
        halves = [[(x, y), (45, y)], [(45, y), (u, y)], *lines[1:]]
        self.assertTrue(raised(points(halves), pair()))
        self.assertTrue(raised(points([[(x, y), (u, y), (u, v), (x, v), (x, y)]]), pair()))
        for reason, strokes in (
            ("open", lines[:3]),
            ("a gap", [*lines[:3], [(x, v), (x, y + 0.05)]]),
            ("crossed out", [*lines, [(x, y), (u, v)]]),
            ("a table", [*halves, [(45, y), (45, v)]]),
            ("two cells", [*lines, *rectangle(u, y, u + 20, v)]),
            ("a loose end", [*lines, [(u, y), (u + 5, y)]]),
            ("a cut corner", [[(x + 5, y), (u, y), (u, v), (x, v), (x, y + 5), (x + 5, y)]]),
            ("a notch", [[(x, y), (u, y), (u, v), (x, v), (x, 50), (x + 1, 50), (x + 1, 45), (x, 45), (x, y)]]),
            ("a slope", [[(x, y), (u, y + 0.5), (u, v), (x, v), (x, y)]]),
        ):
            self.assertEqual(raised(points(strokes), pair()), [], reason)

    def test_drawing_of_the_main_board_itself_is_no_plugged_in_board(self):
        small = [points([[(28, 28), (62, 28), (62, 64), (28, 64)]])[0]]
        for frame in ((28, 28, 62, 64), (29, 29, 61, 63), (30, 30, 60, 62), (28, 28, 62, 60)):
            self.assertEqual(raised(drawn(frame), pair(), edges=small), [], frame)
        for left, top, right, bottom, kept in (
            (7, 7, 7, 7, False), (10, 10, 10, 10, False), (7, 9, 10, 8, False), (11.9, 11.9, 11.9, 11.9, False),
            (12.1, 12.1, 12.1, 12.1, True), (0, 5, 5, 5, False), (0, 5.2, 5, 5, True), (3, 11, 11, 11, True),
            (10, 10, 10, 30, True),
        ):  # fmt: skip
            edge = points([[(30 - left, 30 - top), (60 + right, 30 - top), (60 + right, 62 + bottom), (30 - left, 62 + bottom)]])
            self.assertEqual(bool(raised(drawn(PAIR), pair(), edges=edge)), kept, (left, top, right, bottom))
        # Edges that slant past the drawing lie further away than their own limits.
        for reach, kept in ((31.5, False), (34, True)):
            diamond = points([[(45 - reach, 46), (45, 46 - reach), (45 + reach, 46), (45, 46 + reach)]])
            self.assertEqual(bool(raised(drawn(PAIR), pair(), edges=diamond)), kept, reach)
        # An enclosure leaves the main board on at least one side.
        self.assertEqual(raised(drawn(PAIR), pair(), edges=points([[(30.5, 0), (99, 0), (99, 99), (30.5, 99)]])), [])
        for frame in ((27.9, 27.9, 62.1, 80), (27.9, 30, 60, 62), (30, 30, 60, 64.1), (30, 27.9, 60, 62), (30, 30, 62.1, 62)):
            self.assertEqual(raised(drawn(frame), pair(), edges=small), [], frame)
        turned = [spun([(p["x"], p["y"]) for p in small[0]], 30)]
        self.assertEqual(raised(drawn(PAIR, angle=30), pair(angle=30), edges=points(turned)), [])

    def test_board_flush_with_one_edge_is_kept(self):
        flush = [points([[(30, 0), (100, 0), (100, 100), (30, 100)]])[0]]
        self.assertTrue(raised(drawn(PAIR), pair(), edges=flush))
        corner = [points([[(30, 30), (100, 30), (100, 100), (30, 100)]])[0]]
        self.assertTrue(raised(drawn(PAIR), pair(), edges=corner))

    def test_outline_of_a_cut_out_or_a_board_in_a_panel_is_no_board(self):
        main = points([[(0, 0), (100, 0), (100, 100), (0, 100)]])[0]
        x, y, u, v = PAIR
        slots = [
            [(x - 2, y), (x, y), (x, v), (x - 2, v)], [(u, y), (u + 2, y), (u + 2, v), (u, v)],
            [(x, y - 2), (u, y - 2), (u, y), (x, y)], [(x, v), (u, v), (u, v + 2), (x, v + 2)],
        ]  # fmt: skip
        self.assertEqual(raised(drawn(PAIR), pair(), edges=[main, *points(slots)]), [])
        self.assertTrue(raised(drawn(PAIR), pair(), edges=[main, *points(slots[:3])]))

    def test_outlines_that_agree_count_once(self):
        close = (30.05, 30, 60, 62.05)
        self.assertEqual(len(raised([drawn(PAIR), drawn(PAIR)], pair())), 1)
        self.assertEqual(len(raised([drawn(PAIR), drawn(close)], pair())), 1)

    def test_order_of_the_outlines_does_not_matter(self):
        def left(*walls):
            return [answered([drawn((wall, 30, 60, 62)) for wall in order], pair()) for order in permutations(walls)]

        for walls, kept in (((30, 30.05, 30.12), False), ((30, 30.04, 30.08), True), ((30, 30.05, 30.12, 30.2), False)):
            answers = left(*walls)
            self.assertEqual(bool(answers[0]), kept, walls)
            self.assertTrue(all(answer == answers[0] for answer in answers), walls)
        # The first outline agrees with two that differ from each other.
        between = [drawn(PAIR), drawn((30.02, 30, 60, 62.08)), drawn((30.02, 30, 60, 61.92))]
        self.assertTrue(raised(between[:2], pair()) and raised(between[::2], pair()))
        self.assertEqual(raised(between, pair()), [])
        # A slight lean can turn the measured angle by a quarter turn.
        for lean in (0.001, -0.001):
            self.assertEqual(len(raised([drawn(PAIR), drawn(PAIR, angle=lean)], pair())), 1)

    def test_outlines_that_compete_draw_no_board(self):
        for other in ((29, 29, 61, 63), (30, 30, 60, 61), (30.5, 30.5, 59.5, 61.5)):
            self.assertEqual(raised([drawn(PAIR), drawn(other)], pair()), [], other)
        # One header cannot carry two boards.
        three = [*pair(), header("J4", 82.5, 34)]
        titles = [*TITLE, ((70, 46), None)]
        self.assertEqual(raised([drawn(PAIR), drawn((55, 29, 85, 63))], three, titles=titles), [])
        crossing = named(y=64, x=41.19)
        self.assertEqual(raised([drawn(PAIR), drawn((31, 61, 59, 89))], [*pair(), crossing]), [])
        self.assertEqual(len(raised([drawn(PAIR), drawn((31, 61, 59, 89))], pair(), [crossing])), 2)

    def test_boards_that_only_touch_are_both_kept(self):
        below = named(x=40.19, y=64.6)
        self.assertEqual(len(raised([drawn(PAIR), drawn((30, 62, 58, 90))], [*pair(), below])), 2)

    def test_board_at_an_angle_is_compared_at_that_angle(self):
        # The boxes around the two boards overlap, but the boards do not.
        first = named(x=22, y=22, angle=45)
        corner = (11.81, 19.46, 39.81, 47.46)
        self.assertBoard(raised(drawn(corner, angle=45), [first]), corner, "J3", 45)
        other = dict(named(x=42.39, y=18.94), reference="J4")
        both = raised([drawn(corner, angle=45), drawn((32.2, 16.4, 60.2, 44.4))], [first, other])
        self.assertEqual(sorted(part["reference"] for part, _ in both), ["J3", "J4"])

    def test_drawing_that_no_header_explains_draws_nothing(self):
        self.assertEqual(raised(drawn(PAIR), []), [])
        self.assertEqual(raised(drawn((70, 70, 95, 95)), pair()), [])
        self.assertEqual(raised([], pair()), [])

    def test_work_limits(self):
        def loose(count):
            return [points([[(i % 97, i / 700), (i % 97 + 0.5, i / 700)]])[0] for i in range(count)]

        for spare, kept in ((0, True), (1, False)):
            for split in (0, 5_000):
                strokes = loose(9_996 + spare)
                self.assertEqual(bool(raised([strokes[split:] + drawn(PAIR), strokes[:split]], pair())), kept)
            frames = drawn(*((70 + i / 100, 70, 90 + i / 100, 90 - i / 100) for i in range(99 + spare)))
            self.assertEqual(bool(raised([frames, drawn(PAIR)], pair())), kept)
            self.assertEqual(bool(raised(drawn(PAIR), pair(), titles=TITLE * (1000 + spare))), kept)
            rim = [(100 * i / 9_997, 0) for i in range(9_997 + spare)]
            edge = points([[*rim, (100, 100), (50, 100), (0, 100)]])
            self.assertEqual(bool(raised(drawn(PAIR), pair(), edges=edge)), kept)
            # A staircase of pads moves the wall once for each pad, and the last look finds it clear.
            stairs = [(29 + i / 50, 35 + i / 4, 30.01 + i / 50, 35.2 + i / 4) for i in range(49 + spare)]
            self.assertEqual(bool(raised(drawn(PAIR), pair() + [other("U1", *stairs)])), kept)
        # Without a title, a value that names the board is still enough.
        self.assertTrue(raised(drawn(PAIR), pair(value="ESP32"), titles=TITLE * 1001))

    def test_hostile_drawing_stays_cheap(self):
        many = [drawn((i / 50, i / 50, 100 - i / 50, 100 - i / 50)) for i in range(300)]
        front = [header(f"J{i}", 5 + i % 40 * 2.2, 5, 25, 2) for i in range(40)]
        start = perf_counter()
        self.assertEqual(raised([sum(many, []), drawn(PAIR)], pair()), [])
        raised([sum(many[:95], [])], front)
        self.assertLess(perf_counter() - start, 2)
        # Strokes on every layer count together.
        ring = [(50 + 49 * cos(i / 1500), 50 + 49 * sin(i / 1500)) for i in range(9_000)]
        start = perf_counter()
        self.assertEqual(raised([points([ring])] * 40 + [drawn(PAIR)], pair()), [])
        self.assertLess(perf_counter() - start, 2)
        tiny = [drawn((x, y, x + 1, y + 1)) for x in range(0, 98, 2) for y in range(0, 98, 2)]
        self.assertTrue(raised([sum(tiny, []), drawn(PAIR)], pair()))


def imported(footprints, sketch):
    """Import a private layout with drawings on its user layers."""
    layers = '(0 "F.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (5 "F.SilkS" user)'
    layers += ' (7 "B.SilkS" user) (25 "Edge.Cuts" user) (17 "Dwgs.User" user) (19 "Cmts.User" user)'
    layers += ' (21 "Eco1.User" user) (23 "Eco2.User" user) (35 "F.Fab" user) (33 "B.Fab" user)'
    layers += ' (39 "User.1" user) (127 "User.45" user)'
    head = f'(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (layers {layers})'
    pen = "(stroke (width 0.1) (type solid)) (fill no)"
    edge = f'(gr_rect (start 0 0) (end 150 100) {pen} (layer "Edge.Cuts"))'
    source = "\n".join([head, *footprints, *sketch, edge, ")\n"])
    command = ["sh", tools / "import.sh", "-", "preview"]
    done = subprocess.run(command, input=source.encode(), check=True, capture_output=True)
    return json.loads(done.stdout)


def layout(footprints, sketch):
    """Import a private layout and return each mounted part with its side."""
    board = imported(footprints, sketch)
    return {p["reference"]: (p, back) for back, face in ((False, board), (True, board["back"])) for p in face["parts"] if p["mounted"]}


def sketched(frame, layer, form="rect"):
    x, y, u, v = frame
    pen = "(stroke (width 0.1) (type solid)) (fill no)"
    if form == "rect":
        return [f'(gr_rect (start {x} {y}) (end {u} {v}) {pen} (layer "{layer}"))']
    corners = [(x, y), (u, y), (u, v), (x, v)]
    if form == "poly":
        places = " ".join(f"(xy {a} {b})" for a, b in corners)
        return [f'(gr_poly (pts {places}) {pen} (layer "{layer}"))']
    return [
        f'(gr_line (start {a} {b}) (end {c} {d}) (stroke (width 0.1) (type solid)) (layer "{layer}"))'
        for (a, b), (c, d) in zip(corners, corners[1:] + corners[:1])
    ]


def written_text(text, layer, at=(45, 46)):
    effects = "(effects (font (size 1 1) (thickness 0.15)))"
    return f'(gr_text "{text}" (at {at[0]} {at[1]}) (layer "{layer}") {effects})'


def strip(ref, at, angle=0, back=False, count=10, value=""):
    pads = [land(i + 1, 0, i * 2.54, 1.7, 1.7, 1) for i in range(count)]
    fab = rectangle(-1.27, -1.27, 1.27, count * 2.54 - 1.27)
    name = f"Lab:PinHeader_1x{count:02}_P2.54mm_Vertical"
    text = written(name, ref, pads, fab, [], at, angle, back)
    side = "B" if back else "F"
    return text.replace("(property", f'(property "Value" "{value}" (at 0 0) (layer "{side}.Fab")) (property', 1)


class KicadTest(unittest.TestCase):
    def test_import_raises_boards_on_each_user_layer_side_and_angle(self):
        footprints, sketch, expected = [], [], {}
        cases = [
            ("Dwgs.User", "rect", False, 0), ("Cmts.User", "line", False, 90), ("Eco1.User", "poly", True, 0),
            ("Eco2.User", "rect", True, 180), ("User.1", "line", False, 270), ("User.45", "rect", True, 90),
            ("F.SilkS", "rect", False, 0), ("F.Fab", "rect", False, 0),
        ]  # fmt: skip
        for i, (layer, form, back, angle) in enumerate(cases):
            left, top = 3 + i % 4 * 36, 4 + i // 4 * 40
            ref, middle = f"J{i + 1}", (left + 14, top + 14)
            # The row lies 11.4 mm from the middle of the outline, on the side that the angle turns to.
            u, v = turn(-11.4, -3.81, angle)
            if back:
                u, v = turn(-11.4, 3.81, angle)
            footprints.append(strip(ref, (middle[0] + u, middle[1] + v), angle, back, 4, "OLED"))
            sketch += sketched((left, top, left + 28, top + 28), layer, form)
            expected[ref] = (back, middle, i < 6)
        parts = layout(footprints, sketch)
        for ref, (back, middle, kept) in expected.items():
            with self.subTest(ref=ref):
                part, rear = parts[ref]
                self.assertEqual(rear, back)
                self.assertEqual(part["fit"]["evidence"], "raised-board" if kept else "vertical-grid")
                if kept:
                    x, y = turn(part["fit"]["offsetX"], part["fit"]["offset"], part["angle"])
                    self.assertAlmostEqual(part["x"] + x, middle[0], delta=0.02)
                    self.assertAlmostEqual(part["y"] + y, middle[1], delta=0.02)

    def test_app_accepts_boards_on_headers_without_a_name(self):
        sketch = [*sketched(PAIR, "Dwgs.User"), written_text("ESP BOARD", "F.SilkS")]
        for names in (("", ""), ("", "J2"), ("REF**", "REF**"), ("J1", "J2")):
            board = imported([strip(names[0], (32.5, 34)), strip(names[1], (57.5, 34))], sketch)
            self.assertEqual(sum("seat" in part["fit"] for part in board["parts"]), 1, names)
            request = json.dumps(dict(board=board, probes=[]))
            done = subprocess.run(["node", tools / "measure.ts"], input=request.encode(), capture_output=True)
            self.assertEqual(done.returncode, 0, done.stderr[-500:])

    def test_import_draws_no_board_over_another_part(self):
        rows = [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
        sketch = [*sketched(PAIR, "Dwgs.User"), written_text("LCD", "F.SilkS")]
        lands = [land(1, -1, 0, 1, 1), land(2, 1, 0, 1, 1)]
        for at, kept in (((45, 46), False), ((70, 46), True)):
            chip = written("Lab:Zed", "U1", lands, rectangle(-1.5, -0.8, 1.5, 0.8), [], at, 0, False)
            self.assertEqual("seat" in layout([*rows, chip], sketch)["J1"][0]["fit"], kept, at)

    def test_import_draws_no_board_over_a_body_that_only_a_user_layer_shows(self):
        rows = [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
        sketch = [*sketched(PAIR, "Dwgs.User"), written_text("LCD", "F.SilkS")]
        lands = [land(1, -3, 0, 2, 2, 1.2), land(2, 3, 0, 2, 2, 1.2)]
        # The lands lie beside the drawn board, and only the body reaches under it.
        for name, kept in (("TerminalBlock_Zed", False), ("Zed", True)):
            block = written(f"Lab:{name}", "J5", lands, rectangle(-3.5, -5, 3.5, 5), [], (45, 65.5), 0, False)
            parts = layout([*rows, block.replace('"F.Fab"', '"Dwgs.User"')], sketch)
            self.assertEqual(("fit" in parts["J5"][0], "seat" in parts["J1"][0]["fit"]), (not kept, kept), name)

    def test_import_reads_the_model_files_of_other_parts(self):
        rows = [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
        sketch = [*sketched(PAIR, "Dwgs.User"), written_text("LCD", "F.SilkS")]
        for path, kept in ((r"C:\\lib\\LCD.step", False), (r"C:\\LCD\\Zed.step", True)):
            part = on_both_faces("D1", (75, 46), 0, False, LANDS, [(model(file=path), "offset")], "Lab:Zed", "")
            self.assertEqual("seat" in layout([*rows, part], sketch)["J1"][0]["fit"], kept, path)

    def test_part_counts_on_the_face_that_its_model_moves_it_to(self):
        rows = [strip("J3", (32.5, 34)), strip("J4", (57.5, 34))]
        rows += [strip("J1", (92.5, 34), 180, True), strip("J2", (117.5, 34), 180, True)]
        sketch = [*sketched(PAIR, "Dwgs.User"), *sketched((90, 30, 120, 62), "Dwgs.User")]
        sketch += [written_text("LCD", "Dwgs.User"), written_text("LCD", "Dwgs.User", (105, 46))]
        ink = "".join(
            f'(fp_line (start {a} {b}) (end {c} {d}) (stroke (width 0.1) (type solid)) (layer "B.SilkS"))'
            for line in (*ABOVE, *BELOW) for (a, b), (c, d) in zip(line, line[1:])
        )  # fmt: skip
        turned, socket = [(model(), "offset")], [(model(file="Zed_Socket.step"), "offset")]
        # A part that lies on the rear face leaves the front free, and the other way round.
        for ref, lands, models, name, extra, front, back in (
            ("D", LANDS, turned, "Lab:Diode_SOD123", "", True, False),
            ("D", LANDS, [], "Lab:Diode_SOD123", "", False, True),
            ("SW", SOCKET, socket, "Lab:Zed", ink, True, False),
        ):
            parts = [on_both_faces(f"{ref}{i}", (x, 46), 0, False, lands, models, name, extra) for i, x in ((1, 45), (2, 105))]
            found = layout([*rows, *parts], sketch)
            for i in (1, 2):
                self.assertEqual(found[f"{ref}{i}"][1], bool(models))
            for header, kept in (("J3", front), ("J1", back)):
                self.assertEqual("seat" in found[header][0]["fit"], kept, (ref, models, header))

    def test_import_takes_no_text_box_for_a_board(self):
        for border in ("yes", "no"):
            text_box = '(gr_text_box "ESP32" (start 30 30) (end 60 62) (layer "Dwgs.User") (effects (font (size 1 1)'
            text_box += f' (thickness 0.15))) (border {border}) (stroke (width 0.1) (type solid)))'
            rows = [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
            parts = layout(rows, [text_box, written_text("ESP32", "F.SilkS")])
            self.assertNotIn("seat", parts["J1"][0]["fit"], border)

    def test_import_reads_a_title_only_from_the_side_of_the_headers(self):
        for layer, front, back in (
            ("F.SilkS", True, False), ("F.Fab", True, False), ("B.SilkS", False, True), ("B.Fab", False, True),
            ("Cmts.User", True, True), ("F.Cu", False, False),
        ):  # fmt: skip
            rows = [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
            rows += [strip("J3", (92.5, 34), 180, True), strip("J4", (117.5, 34), 180, True)]
            sketch = [*sketched(PAIR, "Dwgs.User"), *sketched((90, 30, 120, 62), "Dwgs.User")]
            sketch += [written_text("ESP32", layer), written_text("ESP32", layer, (105, 46)), written_text("PORT", layer)]
            parts = layout(rows, sketch)
            for ref, kept in (("J1", front), ("J3", back)):
                self.assertEqual("seat" in parts[ref][0]["fit"], kept, (layer, ref))

    def test_plugged_in_board_changes_no_other_part(self):
        chip = [land(1, -1, 0, 1, 1), land(2, 1, 0, 1, 1)]
        case = rectangle(-1.5, -0.8, 1.5, 0.8)
        others = [written("Lab:Chip", f"R{i}", chip, case, [], (70, 40 + 5 * i), 0, i == 3) for i in range(4)]
        others.append(written("Lab:Chip", "R4", chip, case, [], (45, 46), 0, True))
        others += [strip("J1", (32.5, 34)), strip("J2", (57.5, 34))]
        alone, both = layout(others, []), layout(others, [*sketched(PAIR, "Dwgs.User"), written_text("ESP BOARD", "F.SilkS")])
        header, _ = alone.pop("J1")
        board, _ = both.pop("J1")
        self.assertEqual(both["J2"][0]["fit"].pop("mate"), "J1")
        self.assertEqual(both, alone)
        self.assertEqual(board["fit"].pop("seat"), header["fit"])
        self.assertEqual(board["fit"]["evidence"], "raised-board")
        self.assertEqual(dict(board, fit=0), dict(header, fit=0))


if __name__ == "__main__":
    unittest.main()
