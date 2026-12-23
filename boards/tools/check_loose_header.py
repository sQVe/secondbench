"""Check pin headers under names that KiCad's own libraries do not use."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_leadless import land, moved, placed, points, rectangle, written
from check_other_side import by_name, imported
from headers import loose_header
from reconstruct import pad_geometry


def grid(columns, rows=1, pitch=2.54, drill=1.0):
    places = [(x * pitch, y * pitch) for x in range(columns) for y in range(rows)]
    return [land(i + 1, x, y, 1.7, 1.7, drill) for i, (x, y) in enumerate(places)]


def around(columns, rows=1, extra=0.0):
    return -1.27 - extra, -1.27 - extra, columns * 2.54 - 1.27 + extra, rows * 2.54 - 1.27 + extra


def header(name, pads, lines, models=(), words=(), blocked=lambda case: False, angle=0, slot=False):
    part = placed(name if ":" in name else f"Lab:{name}", pads, angle)
    if slot:
        part["pads"][0]["slot"] = True
    return loose_header(part, pad_geometry(part), points(lines), words, models, blocked)


class HeaderTest(unittest.TestCase):
    def assertHeader(self, fit, columns, rows, message=None):
        self.assertIsNotNone(fit, message)
        self.assertEqual((fit["kind"], fit["evidence"], fit["rows"], fit["pitch"], fit["depth"]), ("header", "vertical-grid", rows, 2.54, 2.54))
        self.assertAlmostEqual(fit["width"], columns * 2.54, delta=0.001, msg=message)
        self.assertAlmostEqual(fit["height"], rows * 2.54, delta=0.001, msg=message)
        self.assertAlmostEqual(fit["offsetX"], (columns - 1) * 1.27, delta=0.001, msg=message)

    def test_a_whole_name_for_a_header_counts_with_its_pins_and_outline(self):
        for name, columns, rows in (
            ("pin_strip_4", 4, 1), ("pin_strip_13x2", 13, 2), ("PinStrip-2x13", 13, 2), ("Header-1x30", 30, 1), ("HEADER_4", 4, 1),
            ("PINHEAD_1X4", 4, 1), ("Pin_Header_1x04_2.54mm", 4, 1), ("Male_Header_1x04", 4, 1), ("PinHeader_1x4_P2.54", 4, 1),
        ):  # fmt: skip
            for angle in (0, 90, 180, 37):
                fit = header(name, grid(columns, rows), rectangle(*around(columns, rows)), angle=angle)
                self.assertHeader(fit, columns, rows, (name, angle))
        upright = [dict(p, at=p["at"][::-1]) for p in grid(4, 2)]
        x, y, u, v = around(4, 2)
        fit = header("Header_2x4", upright, rectangle(y, x, v, u))
        self.assertEqual((fit["axis"], fit["width"], fit["height"]), (0, 5.08, 10.16))

    def test_any_other_word_leaves_the_holes_bare(self):
        for name in (
            "pin_strip", "Header_1x04_Pads", "Header_1x04_NoHeader", "Bare_Header_1x04", "Header_1x04_Holes", "Header_1x04_P2.00mm",
            "Header_1x04_Angled", "Header_1x04_SMD", "Female_Header_1x04", "Socket_1x04", "Strip_1x04", "Head_phone_4", "Fan_Header_4",
            "1x04", "Nano_Header", "Header_1x04x1",
        ):  # fmt: skip
            self.assertIsNone(header(name, grid(4), rectangle(*around(4))), name)
        self.assertIsNone(header("Header_1x04:Zed", grid(4), rectangle(*around(4))))

    def test_pins_must_form_the_grid_of_the_name(self):
        lines = rectangle(*around(4))
        self.assertIsNotNone(header("Header_4", grid(4), lines))
        for name, pads in (
            ("Header_5", grid(4)), ("Header_2x4", grid(4)), ("Header_4", grid(4, pitch=2.5)), ("Header_4", grid(4, drill=0)),
            ("Header_4", [*grid(4)[:3], land("", 7.62, 0, 1.7, 1.7, 1)]), ("Header_4", [*grid(4)[:3], land(3, 7.62, 0, 1.7, 1.7, 1)]),
            ("Header_4", [*grid(4)[:3], land(4, 7.62, 0.1, 1.7, 1.7, 1)]), ("Header_1", grid(1)), ("Header_4", []),
        ):  # fmt: skip
            self.assertIsNone(header(name, pads, lines), (name, len(pads)))
        self.assertIsNone(header("Header_4", grid(4), lines, slot=True))
        self.assertIsNone(header("Header_3x4", grid(4, 3), rectangle(*around(4, 3))))

    def test_the_outline_must_be_that_of_the_housing(self):
        pads = grid(4)
        x, y, u, v = around(4)
        self.assertIsNotNone(header("Header_4", pads, rectangle(*around(4, extra=0.34))))
        for lines in (
            [], rectangle(*around(4, extra=0.36)), rectangle(*around(5)), rectangle(x, y, u, v + 1.5), rectangle(x, y, u, v)[:3],
            # The pins of an angled header run out of its housing.
            [*rectangle(x, y, u, v), [(0, v), (0, v + 6)]],
        ):  # fmt: skip
            self.assertIsNone(header("Header_4", pads, lines), lines)
        # A line beside pin one is usual. A side with a gap is no housing.
        self.assertIsNotNone(header("Header_4", pads, [*rectangle(x, y, u, v), [(1.27, y), (1.27, v)]]))
        for share, whole in ((0.95, True), (0.85, False)):
            for i, (start, end) in enumerate(rectangle(x, y, u, v)):
                part_way = tuple(a + share * (b - a) for a, b in zip(start, end))
                open_side = [line for n, line in enumerate(rectangle(x, y, u, v)) if n != i] + [[start, part_way]]
                self.assertEqual(header("Header_4", pads, open_side) is not None, whole, (share, i))
        # Marks at the ends of the pins do not make a smaller frame the housing.
        marks = [[(x, y), (x, y + 0.3)], [(u, y), (u, y + 0.3)]]
        self.assertIsNone(header("Header_4", pads, [*rectangle(x + 0.5, y, u - 0.5, v), *marks]))

    def test_a_hidden_or_another_model_leaves_the_holes_bare(self):
        pads, lines = grid(4), rectangle(*around(4))
        for models, fits in (
            ((("PinHeader_1x04_P2.54mm_Vertical.step", True),), True), ((("pin_strip_4.wrl", True),), True),
            ((("PinHeader_1x04_P2.54mm_Vertical.step", False),), False), ((("PinSocket_1x04.step", True),), False),
            ((("PinHeader_1x04_P2.54mm_Horizontal.step", True),), False), ((("Header_Female.wrl", True),), False),
            ((("PinHeader_1x04.step", True), ("Cable.step", False)), True), ((("PinHeader_1x04.step", True), ("Cable.step", True)), False),
            ((("PinHeader_1x04.step", True), ("Socket.step", False)), False), ((("lib/Conn_1x04.step", True),), False),
            ((("headers/Zed_1x04.step", True),), False), ((("sockets\\Header_1x04.step", True),), True), ((("C:\\3d\\HEAD_4.wrl", True),), True),
        ):  # fmt: skip
            self.assertEqual(header("Header_4", pads, lines, models) is not None, fits, models)

    def test_words_against_a_header_leave_the_holes_bare(self):
        pads, lines = grid(4), rectangle(*around(4))
        for text in (
            "", "WAVEBLASTER_13X2", "Through hole straight pin header, 1x04", "Thru-Hole header", "Pin strip 4pin", "upright pins",
            "Right motor", "J_RIGHT", "Bright", "right",
            "Generic connector, single row, 01x04", "HTTP1",
        ):  # fmt: skip
            self.assertIsNotNone(header("Header_4", pads, lines, words=("value", text)), text)
        for text in (
            "Conn_01x04_Socket", "female", "Receptacle", "Mill-Max 0305", "right angle", "Right-Angled", "RightAng", "right ang.", "Angled", "horizontal", "mounting holes", "Solder pads",
            "Bare", "Pogo pins", "castellated edge", "Test points", "TESTPOINT", "TP4",
        ):  # fmt: skip
            self.assertIsNone(header("Header_4", pads, lines, words=("value", text)), text)

    def test_the_holes_must_suit_the_posts(self):
        lines = rectangle(*around(4))
        for drill, fits in ((0.69, False), (0.7, True), (1.3, True), (1.31, False)):
            self.assertEqual(header("Header_4", grid(4, drill=drill), lines) is not None, fits, drill)
            mixed = [*grid(4)[:3], *grid(4, drill=drill)[3:]]
            self.assertEqual(header("Header_4", mixed, lines) is not None, fits, drill)

    def test_a_contact_of_another_part_prevents_the_housing(self):
        self.assertIsNone(header("Header_4", grid(4), rectangle(*around(4)), blocked=lambda case: True))


class ImportTest(unittest.TestCase):
    def test_the_header_covers_its_own_pads_on_each_face(self):
        pads, frame = moved(grid(4, 2), 1, -2), rectangle(*(a + b for a, b in zip(around(4, 2), (1, -2, 1, -2))))
        cases = [(angle, back) for angle in (0, 90, 180, 37) for back in (False, True)]
        written_parts = [
            written("Lab:Header_2x4", f"J{i}", pads, frame, [], (14 + 24 * (i % 4), 16 + 28 * (i // 4)), angle, back)
            for i, (angle, back) in enumerate(cases)
        ]
        bare = written("Lab:Wires_2x4", "J9", pads, frame, [], (88, 50), 0, False)
        socket = written("Lab:Header_2x4", "J8", pads, frame, [], (110, 50), 0, False)
        tagged = socket.replace(' (layer "F.Cu")', ' (layer "F.Cu") (descr "Female, 2x4")', 1)
        board = imported([*written_parts, bare, tagged])
        sides = by_name(board), by_name(board["back"])
        for i, (_, back) in enumerate(cases):
            fit = sides[back][f"J{i}"]["fit"]
            self.assertEqual((fit["kind"], fit["width"], fit["height"], fit["rows"]), ("header", 10.16, 5.08, 2), i)
            self.assertAlmostEqual(fit["offsetX"], 1 + 3.81 if not back else -1 - 3.81, delta=0.01)
            self.assertNotIn("fit", sides[not back][f"J{i}"])
        for ref in ("J8", "J9"):
            self.assertNotIn("fit", sides[0][ref])


if __name__ == "__main__":
    unittest.main()
