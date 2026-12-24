"""Check which 3D models show a part on the other face, and that the part is drawn and probed there."""

import json
from pathlib import Path
import subprocess
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from baseline import measure
from cases import steps
from check_leadless import box, land, leaves_open, placed, points, rectangle, turn
from check_leadless import written as outlined
from other_side import Model, body_middles, case_below, hat_socket, move, piece_below, recesses

tools = Path(__file__).resolve().parent
TURNED, SIDEWAYS, STANDING = (0, 180), (-90, 0), (0, 0)
LANDS = [land(1, -1.775, 0, 1.3, 0.95), land(2, 1.775, 0, 1.3, 0.95)]
# The ink of a socket stops at both of its lands, and no outline goes all around it.
SOCKET = [land(1, 3.3, 6, 2.6, 2.6), land(2, -8.3, 3.8, 2.6, 2.6)]
ABOVE = [[(-7, 2), (-7, 1.5), (-2.5, 1.5), (-2.5, 2.2), (-1, 3.7), (1.5, 3.7), (2, 4.2)]]
BELOW = [[(-7, 5.6), (-7, 6.2), (-2.5, 6.2), (-2, 6.7), (-2, 7.7), (-1.5, 8.2), (1.5, 8.2), (2, 7.7)]]
# The pins and the two mounting holes beside them on a HAT, seen from above with its Raspberry Pi below.
PINS = [land(n, -24.13 + (n - 1) // 2 * 2.54, 1.27 - (n - 1) % 2 * 2.54, 1.6, 1.6, 0.9) for n in range(1, 41)]
HOLES = [(-29, 0), (29, 0)]
EDGE = [(-32.5, -3.5), (32.5, -3.5), (32.5, 52.5), (-32.5, 52.5)]

PIN_MODEL = '(model "${KICAD}/a.3dshapes/PinHeader_2x20_P2.54mm_Vertical.step" (hide yes) (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))'


def model(z=-1.6, turn=TURNED, file="D_Zed.step", scale=1):
    return Model(file, z, turn, scale)


def faces(near=LANDS, far=LANDS, nets=("", ""), copper=(), models=(), role="unknown", mounted=True):
    part, other = (placed("Lab:Zed", pads, ref="D1") for pads in (near, far))
    for face, net in zip((part, other), nets):
        for pad in face["pads"]:
            pad["net"] = net
    part.update(mounted=mounted, models=list(models), layout=dict(role=role))
    other["copperOnly"] = placed("Lab:Zed", copper)["pads"]
    return part, other


def lies_below(*models, thickness=1.6, **sides):
    return piece_below(*faces(**sides), models, thickness)


class EvidenceTest(unittest.TestCase):
    def test_a_turned_or_sideways_model_at_the_other_face_shows_the_part_there(self):
        for turn in (TURNED, (180, 0), (-180, 360), SIDEWAYS, (90, 0), (0, 90)):
            for z in (-1.21, -1.6, -1.99):
                self.assertIsNotNone(lies_below(model(z, turn)), (z, turn))

    def test_a_model_that_only_starts_low_shows_nothing(self):
        for z, thickness in ((0, 1.6), (0.1, 1.6), (1.6, 1.6), (-0.5, 1.6), (-0.8, 1.6), (-1.1, 1.6), (-1.1, 2)):
            self.assertIsNone(lies_below(model(z), thickness=thickness), (z, thickness))
        # The drawing of a switch or of a socket can start at the middle or the top of the part.
        for z, thickness in ((-2.1, 1.6), (-3.5, 1.6), (-10.25, 1.6), (-1.6, 0.8), (-63, 1.6)):
            self.assertIsNone(lies_below(model(z), thickness=thickness), (z, thickness))
        # A standing model rises back through the board, as an LED in a cutout does.
        for turn in (STANDING, (180, 180), (0, 60), (360, 0)):
            self.assertIsNone(lies_below(model(turn=turn)), turn)

    def test_scale_changes_no_depth_and_a_mirrored_model_is_turned(self):
        for scale in (0.001, 0.3937, 25.4):
            self.assertIsNotNone(lies_below(model(scale=scale)))
            self.assertIsNone(lies_below(model(-0.5, scale=scale)))
        self.assertIsNotNone(lies_below(model(turn=STANDING, scale=-1)))
        self.assertIsNone(lies_below(model(scale=-1)))

    def test_missing_and_malformed_models_show_nothing(self):
        self.assertIsNone(lies_below())
        nan, inf = float("nan"), float("inf")
        for bad in (model(nan), model(-inf), model(turn=(nan, 180)), model(turn=(0, inf)), model(turn=STANDING, scale=0), model(scale=nan)):
            self.assertIsNone(lies_below(bad), bad)
            self.assertIsNone(lies_below(model(file="socket.step"), bad), bad)
        for name in ("", "/", "\\", "a" * 100_000, "x/" * 50_000):
            self.assertIsNotNone(lies_below(model(file=name)))

    def test_several_models_count_only_if_the_low_one_is_the_only_socket(self):
        switch, socket = model(0, STANDING, "switch.step"), model(turn=SIDEWAYS, file="C:\\lib\\Zed-Socket.STEP")
        self.assertEqual(lies_below(switch, socket), socket)
        # Both ways to fit a part.
        self.assertIsNone(lies_below(model(0, STANDING), model()))
        self.assertIsNone(lies_below(model(0, STANDING, "socket.step"), model(file="socket.step")))
        # What plugs in from the back, with its socket on the front.
        self.assertIsNone(lies_below(model(file="switch.step"), model(0, SIDEWAYS, "socket.step")))
        self.assertIsNone(lies_below(model(file="switch.step"), model(0, STANDING, "cap.step")))
        # Two pieces below, or one far below.
        self.assertIsNone(lies_below(socket, model(file="switch.step")))
        self.assertIsNone(lies_below(socket, model(-15, file="cap.step")))
        self.assertIsNone(lies_below(socket, model(file="other_socket.step")))
        for name in ("websocketry.step", "socket/key.step", "socket\\key.step"):
            self.assertIsNone(lies_below(switch, model(file=name)), name)

    def test_every_contact_needs_a_surface_land_on_both_faces(self):
        self.assertIsNotNone(lies_below(model(), far=LANDS[::-1]))
        hole = land(1, -1.775, 0, 1.3, 1.3, 0.8)
        for sides in (
            dict(far=[]), dict(near=[]), dict(far=LANDS[:1]), dict(near=LANDS[:1]),
            dict(near=LANDS[:1], far=LANDS[:1]), dict(far=[hole, LANDS[1]]), dict(near=[hole, LANDS[1]]),
            dict(near=[*LANDS, land(3, 0, 3, 1, 1, 0.6)], far=[*LANDS, land(3, 0, 3, 1, 1, 0.6)]),
            dict(nets=("A", "B")), dict(copper=[land(3, 0, 3, 1, 1)]),
            dict(near=[dict(p, number="") for p in LANDS], far=[dict(p, number="") for p in LANDS]),
        ):  # fmt: skip
            self.assertIsNone(lies_below(model(), **sides), sides)
        # A bare hole or a second, drilled way to the same contact proves nothing against it.
        for extra in (land("", 0, 3, 1, 1, 0.6), hole):
            self.assertIsNotNone(lies_below(model(), near=[*LANDS, extra], far=[*LANDS, extra]))

    def test_other_facts_about_the_part_go_first(self):
        self.assertIsNone(lies_below(model(), mounted=False))
        self.assertIsNone(lies_below(model(), role="jumper"))
        self.assertIsNone(lies_below(model(), models=["M0"]), "the view draws the model itself")


def case(name, pads, silk=(), fab=(), ref="D1", file="Zed.step", alone=True, blocked=lambda case: False, bare=(), labelled=False):
    part = placed(name, pads, ref=ref)
    part["copperOnly"] = [dict(land, exposed=land["outline"]) for land in placed(name, bare)["pads"]]
    part["layout"] = dict(role="unknown", fabrication=points(fab), courtyard=[])
    drawings = [points(lines) for lines in (fab, silk, ())]
    return case_below(part, model(file=file), alone, ("", "", []), drawings, blocked, labelled)


class CaseTest(unittest.TestCase):
    def test_socket_lies_between_the_lands_that_break_its_outline(self):
        for fab, silk, evidence in (([], [*ABOVE, *BELOW], "case-silk"), ([*ABOVE, *BELOW], [], "case-fab")):
            fit = case("Lab:Zed", SOCKET, silk, fab, "SW1", "Zed_Socket.step", alone=False)
            self.assertEqual((fit["kind"], fit["type"], fit["evidence"]), ("neutral", "socket", evidence))
            self.assertEqual(box(fit), (-2.5, 4.85, 9, 6.7))
        # Loose strokes of one side touch, and ink that reaches no land is another detail.
        loose = [[a, b] for a, b in zip(ABOVE[0], ABOVE[0][1:])]
        fit = case("Lab:Zed", SOCKET, [*loose, *BELOW, [(20, 20), (30, 30)]], ref="SW1", file="Zed_Socket.step")
        self.assertEqual(box(fit), (-2.5, 4.85, 9, 6.7))

    def test_recess_of_a_socket_stays_open(self):
        def fitted(scale):
            pads = [land(p["number"], *(v * scale for v in (*p["at"], 2.6, 3.6))) for p in SOCKET]
            ink = [[(x * scale, y * scale) for x, y in line] for line in (*ABOVE, *BELOW)]
            return case("Lab:Zed", pads, ink, ref="SW1", file="Zed_Socket.step")

        fit = fitted(1)

        def free(x, y, fit=fit):
            return any(o["x"] <= x <= o["x"] + o["width"] and o["y"] <= y <= o["y"] + o["height"] for o in fit["openings"])

        for spot in ((1.9, 1.6), (-0.9, 3.6), (-2.2, 1.6), (-6.9, 8.1), (-2.6, 6.3), (-2.3, 8.1), (-1.8, 8.1)):
            self.assertTrue(free(*spot), spot)
        # No part of the case lies outside the middle of its ink, here at two corners that ink cuts.
        for i in range(1, 50):
            self.assertTrue(free(-2 + i / 100, 7.7 + i / 100 + 0.001) and free(-2.5 + i / 34, 2.2 + i / 34 - 0.001), i)
        # Steps just under the limit do not add up, and a large part gets no more areas than it needs.
        self.assertTrue(free(-5, 6.2, fitted(0.97)))
        self.assertLess(len(fit["openings"]), 40)
        self.assertLess(len(fitted(10)["openings"]), 60)
        # The case itself, its cut corner and the end of a slanted wall.
        for spot in ((-6.9, 1.6), (0, 3.8), (-6.9, 6.1), (-1.4, 8), (1.6, 7.7), (0, 6), (-2.6, 2.9), (-1.8, 7.65)):
            self.assertFalse(free(*spot), spot)
        turned = [[(-x, -y) for x, y in line] for line in (*ABOVE, *BELOW)]
        opposite = [dict(p, at=(-p["at"][0], -p["at"][1])) for p in SOCKET]
        mirrored = case("Lab:Zed", opposite, turned, ref="SW1", file="Zed_Socket.step")
        self.assertEqual(
            sorted((o["x"], o["y"]) for o in mirrored["openings"]),
            sorted((round(-o["x"] - o["width"], 5), round(-o["y"] - o["height"], 5)) for o in fit["openings"]),
        )
        square = [[(-7, 2), (-7, 1.5), (2, 1.5), (2, 4.2)], [(-7, 5.6), (-7, 8.2), (2, 8.2), (2, 7.7)]]
        self.assertNotIn("openings", case("Lab:Zed", SOCKET, square, ref="SW1", file="Zed_Socket.step"))

    def test_recess_ends_where_ink_touches_the_side(self):
        peak = [(0, 9), (0, 3), (3, 0), (5, 2), (7, 0), (10, 0), (10, 9), (0, 9)]
        found = recesses((0, 0, 10, 9), [peak])
        self.assertTrue(found)
        self.assertLessEqual(max(o["x"] + o["width"] for o in found), 3)

    def test_neighbouring_recesses_share_an_edge(self):
        for i in range(20):
            slope = [(0, 3), (3 + i / 700, 0), (10, 0), (10, 9), (0, 9), (0, 3)]
            strips = [o for o in recesses((0, 0, 10, 9), [slope]) if o["x"] < 5]
            strips.sort(key=lambda o: o["x"])
            self.assertGreater(len(strips), 5)
            for a, b in zip(strips, strips[1:]):
                self.assertAlmostEqual(a["x"] + a["width"], b["x"], places=9)

    def test_ink_a_little_off_the_side_leaves_no_recess(self):
        nearly = [(0, 0.04), (1, 0.04), (1, 0), (10, 0), (10, 9), (0, 9), (0, 0.04)]
        self.assertEqual(recesses((0, 0, 10, 9), [nearly]), [])

    def test_the_middle_of_every_drawing_can_be_the_middle_of_the_body(self):
        part, other = faces(far=[land(1, 1, 0, 1, 1), land(2, 3, 0, 1, 1)])
        far, fab, court = (points(rectangle(x, 0, x + 2, 2)) for x in (10, 20, 30))
        part["layout"] = dict(fabrication=fab, courtyard=court)
        case = dict(offsetX=7, offset=8)
        self.assertEqual(body_middles(part, other, case, far), [(other, (2, 0)), (other, (7, 8)), (other, (11, 1)), (part, (21, 1))])
        part["layout"]["fabrication"] = []
        self.assertEqual(body_middles(part, other, None, []), [(other, (2, 0)), (part, (31, 1))])

    def test_other_ink_gives_no_socket(self):
        shorter = [line[2:] for line in ABOVE]
        shifted = [[(x, y + 5) for x, y in line] for line in BELOW]
        wide = [[(x * 1.9, y) for x, y in line] for line in (*ABOVE, *BELOW)]
        third = [[(-7, 4), (2, 6)]]
        for silk in ([], ABOVE, BELOW, [*shorter, *BELOW], [*ABOVE, *shifted], wide, [*ABOVE, *BELOW, *third], [*BELOW, *shifted]):
            self.assertIsNone(case("Lab:Zed", SOCKET, silk, ref="SW1", file="Zed_Socket.step", alone=False), silk)
        same = [ABOVE[0], [(x, y + 0.25) for x, y in ABOVE[0]]]
        self.assertIsNone(case("Lab:Zed", SOCKET, same, ref="SW1", file="Zed_Socket.step", alone=False))
        broken = [ABOVE[0][:4], [(-2.2, 2.6), *ABOVE[0][4:]], *BELOW]
        self.assertIsNone(case("Lab:Zed", SOCKET, broken, ref="SW1", file="Zed_Socket.step", alone=False))
        under = [land(1, 1.5, 6, 5, 2.6), land(2, -6.5, 3.8, 5, 2.6)]
        self.assertIsNone(case("Lab:Zed", under, [*ABOVE, *BELOW], ref="SW1", file="Zed_Socket.step", alone=False))
        three = [*SOCKET, land(3, 3.5, 6, 2.6, 2.6)]
        self.assertIsNone(case("Lab:Zed", three, [*ABOVE, *BELOW], ref="SW1", file="Zed_Socket.step", alone=False))
        self.assertIsNone(case("Lab:Zed", SOCKET, [*ABOVE, *BELOW], ref="SW1", file="Zed.step"))

    def test_words_of_an_assembly_name_no_piece_of_it(self):
        self.assertIsNotNone(case("Lab:Diode_SOD-123", LANDS))
        self.assertIsNone(case("Lab:Diode_SOD-123", LANDS, alone=False))

    def test_diode_of_stated_size_ends_on_its_lands(self):
        for name, file in (("Lab:Diode_SOD123-reversible", "Zed.step"), ("Lab:D_Zed_Reversible", "D_SOD-123 Soldered.step")):
            fit = case(name, LANDS, file=file)
            self.assertEqual((fit["kind"], fit["evidence"], fit["axis"], box(fit)), ("chip", "standard-size", 0, (0, 0, 2.675, 1.6)))
        upright = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in LANDS]
        fit = case("Lab:Diode_SOD123", upright)
        self.assertEqual((fit["axis"], box(fit)), (1, (0, 0, 1.6, 2.675)))
        near, far = ([land(1, -x, 0, 1.3, 0.95), land(2, x, 0, 1.3, 0.95)] for x in (0.6, 2.1))
        skewed, straight = ([LANDS[0], land(2, 1.775, y, 1.3, 0.95)] for y in (0.06, 0.04))
        self.assertIsNotNone(case("Lab:Diode_SOD123", straight))
        for pads in (near, far, skewed, [*LANDS, land(3, 0, 2, 1, 1)]):
            self.assertIsNone(case("Lab:Diode_SOD123", pads), pads)
        for name, ref in (("Lab:Diode_SOD1234", "D1"), ("Lab:Diode_Zed", "D1"), ("Lab:Zed_SOD123", "J1")):
            self.assertIsNone(case(name, LANDS, ref=ref), name)
        small = [land(1, -1.1, 0, 0.8, 0.9), land(2, 1.1, 0, 0.8, 0.9)]
        self.assertEqual(box(case("Lab:Diode_SOD-323", small)), (0, 0, 1.7, 1.25))
        self.assertIsNotNone(case("Lab:Diode_SOD-123", small))
        self.assertIsNone(case("Lab:Diode_SOD-123", small, file="D_SOD-323.step"), "two sizes")

    def test_the_word_reversible_leaves_no_doubt_here(self):
        lands = [land(1, -3, 0, 2, 2), land(2, 3, 0, 2, 2)]
        fit = case("Lab:Terminal_Block_Reversible", lands, fab=rectangle(-6, -5, 6, 5), ref="J1")
        self.assertEqual((fit["type"], box(fit)), ("socket", (0, 0, 12, 10)))

    def test_land_with_a_drawn_mask_opening_counts_for_the_shape(self):
        lands, outline = [land(1, -4, 0, 3, 3), land(2, 4, 0, 3, 3)], rectangle(-5, -5, 5, 5)
        plain, more = (case("Lab:Inductor_Zed", lands, fab=outline, ref="L1", bare=bare) for bare in ((), [land(1, 0, 3, 1, 1)]))
        self.assertEqual((plain["kind"], more["kind"], more["type"]), ("inductor", "neutral", "inductor"))
        self.assertEqual(len(more["openings"]), 3)

    def test_case_that_hides_a_neighbour_is_left_out(self):
        for name, pads, silk, fab, ref, file in (
            ("Lab:Zed", SOCKET, [*ABOVE, *BELOW], (), "SW1", "Zed_Socket.step"),
            ("Lab:Diode_SOD123", LANDS, (), (), "D1", "Zed.step"),
            ("Lab:R_0805", [land(1, -1, 0, 1, 1.3), land(2, 1, 0, 1, 1.3)], (), rectangle(-1, -0.6, 1, 0.6), "R1", "Zed.step"),
        ):  # fmt: skip
            self.assertIsNotNone(case(name, pads, silk, fab, ref, file))
            self.assertIsNone(case(name, pads, silk, fab, ref, file, blocked=lambda case: True))

    def test_a_moved_part_leaves_no_body_behind(self):
        part, other = dict(mounted=True, fit="old"), dict(mounted=False)
        move(part, other, "model", None)
        self.assertEqual((part, other), (dict(mounted=False), dict(mounted=True, estimatedSide="model")))

    def test_hostile_ink_stays_cheap(self):
        shared, start = steps["left"], perf_counter()
        ink = [[(i % 97 + i / 1e4, i % 89), (i % 83, i % 79)] for i in range(20_000)]
        self.assertIsNone(case("Lab:Zed", SOCKET, ink, ref="SW1", file="Zed_Socket.step", alone=False))
        steps["left"] = shared
        wall = [(2 - i / 1e4, 4.2 - i % 2 / 10) for i in range(20_000)]
        ink = [[(-7, 2), (-7, 1.5), *reversed(wall)], *BELOW]
        self.assertIsNone(case("Lab:Zed", SOCKET, ink, ref="SW1", file="Zed_Socket.step", alone=False))
        steps["left"] = shared
        self.assertLess(perf_counter() - start, 10)


def hat(name="Lab:Zed_HAT", pads=PINS, holes=HOLES, angle=0, models=(), edge=EDGE, texts=(), **said):
    part, other = (placed(name, pads, angle) for _ in range(2))
    part.update(models=list(models), layout=dict(role="unknown"))
    part.update(said)
    seen, rim = ([(30 + u, 40 + v) for u, v in (turn(x, y, angle) for x, y in spots)] for spots in (holes, edge))
    return hat_socket(part, dict(other, mounted=False), models, texts, lambda: (seen, [dict(x=x, y=y) for x, y in rim]))


def without(pads, number):
    return [p for p in pads if p["number"] != str(number)]


class HatTest(unittest.TestCase):
    def test_the_public_layout_gives_a_socket(self):
        for angle in (0, 90, 180, 270):
            fit = hat(angle=angle)
            self.assertEqual((fit["kind"], fit["evidence"], fit["pitch"], fit["rows"]), ("socket", "vertical-grid", 2.54, 2))
            self.assertEqual(fit["depth"], 8.255)
            self.assertEqual((fit["width"], fit["height"], fit["offset"], fit["axis"]), (50.8, 5.08, 0, 1))
        upright = [dict(p, at=(-p["at"][1], p["at"][0])) for p in PINS]
        fit = hat(pads=upright, holes=[(0, -29), (0, 29)], edge=[(-y, x) for x, y in EDGE])
        self.assertEqual((fit["width"], fit["height"], fit["axis"]), (5.08, 50.8, 0))
        spare = [*PINS, land("", -29, 0, 6, 6, 2.7)]
        self.assertIsNotNone(hat(pads=spare))
        self.assertIsNotNone(hat(holes=[(-29.05, 0), (29, 0.05), (-29, 49)]))

    def test_the_name_must_say_hat_as_a_word(self):
        for name in ("HAT", "Lab:RaspberryPiZeroHAT", "Lab:rpi_hat_v2", "Lab:Pi-Hat", "Lab:HAT40", "Lab:HAT_female", "Lab:HAT_Stop"):
            self.assertIsNotNone(hat(name), name)
        for name in ("Lab:Zed", "HAT:Zed", "Lab:WHAT", "Lab:CHAT", "Lab:Hatch", "Lab:hatched", "Lab:that", "Lab:HATCH", "Lab:Phat"):
            self.assertIsNone(hat(name), name)

    def test_words_for_pins_or_for_a_host_count_against_it(self):
        words = ("Header", "headers", "Male", "Plug", "carrier", "Top", "Pins", "PinHdr", "PINHEADER", "Pogo", "Host", "on_Zero", "PIZERO", "PinStrip", "Pinstrip", "Motherboard")
        for word in words:
            self.assertIsNone(hat("Lab:HAT_" + word), word)
            self.assertIsNone(hat(texts=("", "A HAT, " + word)), word)
        for name in ("HatHeader", "HATPinHdr", "Pi_Zero_for_HAT", "GPIOHEADER_HAT"):
            self.assertIsNone(hat("Lab:" + name), name)
        for text in ("Male pin header 2x20 for a HAT on top", "PinHeader_2x20_P2.54mm_Vertical.step", "Raspberry Pi Zero", "TOP", "A HAT is attached on top"):
            self.assertIsNone(hat(texts=(text,)), text)
        # These words are part of another word, or tell of the HAT itself.
        for word in ("Stop", "Female", "Ghost", "40pin", "Spins", "Hosted", "Stacking"):
            self.assertIsNotNone(hat("Lab:HAT_" + word), word)
            self.assertIsNotNone(hat(texts=(word, "")), word)
        for text in ("Hardware Attached on Top", "HAT (Hardware-Attached-on-Top)", "Raspberry Pi Zero HAT", "Pi Zero W HAT", "PinSocket_2x20.step"):
            self.assertIsNotNone(hat(texts=(text,)), text)
        self.assertIsNotNone(hat("Lab:PiZero2W_HAT"))

    def test_the_board_edge_is_read_only_for_a_hat(self):
        part, other = (placed("Lab:Zed_HAT", PINS) for _ in range(2))
        part["layout"] = dict(role="unknown")

        def places():
            raise AssertionError("read")

        for change in (dict(package="Lab:Zed"), dict(mounted=False), dict(pads=part["pads"][:26])):
            self.assertIsNone(hat_socket(dict(part, **change), other, [], (), places))
        with self.assertRaisesRegex(AssertionError, "read"):
            hat_socket(part, other, [], (), places)

    def test_pins_that_face_a_pi_on_top_show_nothing(self):
        for flip in ((-1, 1), (1, -1)):
            mirrored = [dict(p, at=(p["at"][0] * flip[0], p["at"][1] * flip[1])) for p in PINS]
            self.assertIsNone(hat(pads=mirrored))

    def test_another_pin_layout_shows_nothing(self):
        rows = [dict(p, number=str(1 + i // 2 + i % 2 * 20)) for i, p in enumerate(PINS)]
        swapped = [dict(p, number={"5": "7", "7": "5"}.get(p["number"], p["number"])) for p in PINS]
        small = [dict(p, at=(p["at"][0] / 1.27, p["at"][1] / 1.27)) for p in PINS]
        surface = [dict(p, drill=0) for p in PINS]
        named = [dict(p, number="GND" if p["number"] == "6" else p["number"]) for p in PINS]
        doubled = [land(1, -24.13, 5, 1.6, 1.6, 0.9), *PINS]
        for pads in (rows, swapped, small, surface, named, doubled, without(PINS, 40), PINS[:26], []):
            self.assertIsNone(hat(pads=pads))
        for off, fits in ((0.08, True), (0.12, False)):
            bent = [dict(p, at=(p["at"][0] + off, p["at"][1])) if p["number"] == "17" else p for p in PINS]
            self.assertEqual(hat(pads=bent) is not None, fits, off)
        self.assertIsNone(hat(pads=small, holes=[(-29 / 1.27, 0), (29 / 1.27, 0)], edge=[(x * 1.27, y * 1.27) for x, y in EDGE]))

    def test_both_mounting_holes_must_be_in_place(self):
        self.assertIsNotNone(hat(holes=[(-29.08, 0), (29, 0)]))
        for holes in ([(-29.12, 0), (29, 0)], [], HOLES[:1], HOLES[1:], [(-29, 0), (28.8, 0)], [(-29, 0), (29, 0.2)], [(-29, 0), (0, 29)]):
            self.assertIsNone(hat(holes=holes), holes)

    def test_the_board_must_have_the_size_of_a_hat(self):
        def cut(left, right, near, far):
            return hat(edge=[(left, near), (right, near), (right, far), (left, far)])

        # A HAT, a micro-HAT and boards that were cut 0.2 mm off.
        for size in ((-32.5, 32.5, -3.5, 52.5), (-32.5, 32.5, -3.5, 26.5), (-32.7, 32.3, -3.7, 26.5), (-32.5, 32.5, -3.5, 52.7)):
            self.assertIsNotNone(cut(*size), size)
        # Every edge a little too far off.
        for size in ((-32.8, 32.5, -3.5, 26.5), (-32.5, 32.8, -3.5, 26.5), (-32.5, 32.5, -3.8, 26.5), (-32.5, 32.5, -3.2, 26.5), (-32.5, 32.5, -3.5, 52.8)):
            self.assertIsNone(cut(*size), size)
        # A Raspberry Pi of full size and larger carriers of a HAT, and pins that lie the other way on the board. A
        # Raspberry Pi Zero has the size of a micro-HAT, so this cannot refuse it.
        for size in ((-32.5, 52.5, -3.5, 52.5), (-52.5, 32.5, -3.5, 52.5), (-41, 41, -99, 27), (-32.5, 32.5, -10, 52.5),
                     (-32.5, 32.5, -3.5, 80), (-32.5, 32.5, -52.5, 3.5), (-32.5, 32.5, -26.5, 3.5), (-30, 30, -3.5, 52.5)):  # fmt: skip
            self.assertIsNone(cut(*size), size)

    def test_other_evidence_wins(self):
        self.assertIsNone(hat(models=("Zed.step",)))
        self.assertIsNone(hat(mounted=False))
        self.assertIsNone(hat(fit=dict(kind="header")))
        self.assertIsNone(hat(layout=dict(role="test-point")))


def written(ref, at, angle, back, pads, models, name="Lab:Diode_SOD123", extra="", paste=()):
    """Write a part with the same lands on both faces, as KiCad stores it. A rear footprint holds mirrored Y."""
    near, far, flip = ("B", "F", -1) if back else ("F", "B", 1)
    lands = "".join(
        f'(pad "{p["number"]}" smd rect (at {p["at"][0]} {flip * p["at"][1]} {angle}) (size {p["size"][0]} {p["size"][1]})'
        f' (layers "{side}.Cu" "{side}.Mask"{f' "{side}.Paste"' if side in paste else ""}))'
        for side in (near, far) for p in pads
    )  # fmt: skip
    placed_models = "".join(
        f'(model "{m.file}" ({unit} (xyz 0 0 {m.z})) (scale (xyz 1 1 {m.scale})) (rotate (xyz {m.turn[0]} {m.turn[1]} 0)))'
        for m, unit in models
    )
    return (f'(footprint "{name}" (layer "{near}.Cu") (at {at[0]} {at[1]} {angle})'
            f'(property "Reference" "{ref}" (at 0 0) (layer "{near}.SilkS")) {extra} {lands} {placed_models})')  # fmt: skip


def imported(footprints, corners=()):
    layers = '(0 "F.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (5 "F.SilkS" user)'
    layers += ' (13 "F.Paste" user) (15 "B.Paste" user) (35 "F.Fab" user) (33 "B.Fab" user) (29 "B.CrtYd" user) (7 "B.SilkS" user) (17 "Dwgs.User" user) (25 "Edge.Cuts" user)'
    edge = '(gr_rect (start 0 0) (end 100 60) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts"))'
    if corners:
        edge = "".join(
            f'(gr_line (start {a} {b}) (end {c} {d}) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))'
            for (a, b), (c, d) in zip(corners, [*corners[1:], corners[0]])
        )
    head = f'(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (layers {layers})'
    layout = "\n".join([head, *footprints, edge, ")\n"])
    command = ["sh", tools / "import.sh", "-", "preview"]
    return json.loads(subprocess.run(command, input=layout.encode(), check=True, capture_output=True).stdout)


def on_each_face(name, pads, lines):
    """Import a drawn footprint at four angles on both faces. Return each part with its case, and where it lies."""
    cases, found = [(angle, back) for angle in (0, 90, 180, 37) for back in (False, True)], []
    # Two at a time, so that none hides the pins of another.
    for start in range(0, len(cases), 2):
        chosen = cases[start : start + 2]
        board = imported([outlined(name, f"X{i}", pads, lines, [], (25 + 50 * i, 30), *case) for i, case in enumerate(chosen)])
        sides = by_name(board), by_name(board["back"])
        for i, (angle, back) in enumerate(chosen):
            assert "fit" not in sides[not back][f"X{i}"], (name, angle, back)
            found.append((sides[back][f"X{i}"], (angle, back)))
    return found


def by_name(face):
    return {p["reference"]: p for p in face["parts"]}


class ImportTest(unittest.TestCase):
    def test_the_part_is_drawn_and_probed_on_its_new_face_only(self):
        parts, places = [], {}
        for i, (angle, back) in enumerate((a, b) for a in (0, 90, 180, 37) for b in (False, True)):
            # Old files give the offset in inches.
            unit, z = ("at", -0.063) if i % 3 == 0 else ("offset", -1.6)
            places[f"D{i}"] = at, _, rear = (10 + 10 * i, 10), angle, back
            parts.append(written(f"D{i}", at, angle, rear, LANDS, [(model(z), unit)]))
        board = imported(parts)
        front, rear = by_name(board), by_name(board["back"])
        probes, wanted = [], []
        for ref, (at, angle, back) in places.items():
            near, far = (rear, front) if back else (front, rear)
            self.assertEqual((near[ref]["mounted"], far[ref]["mounted"]), (False, True), ref)
            self.assertEqual((near[ref].get("fit"), far[ref]["estimatedSide"]), (None, "model"))
            self.assertNotIn("estimatedSide", near[ref])
            self.assertEqual(far[ref]["fit"]["kind"], "chip")
            for face in (far, near):
                ids = {p["number"]: p for p in face[ref]["pads"]}
                self.assertEqual(set(ids), {"1", "2"})
                for number, x in (("1", -2.2), ("2", 2.2)):
                    dx, dy = turn(x, 0, angle)
                    probes.append(dict(x=at[0] + dx, y=at[1] + dy, back=face is rear, padId=ids[number]["id"]))
                probes.append(dict(x=at[0], y=at[1], back=face is rear, padId=None))
                wanted += [None, None, ref if face is far else None]
        faces_seen, audit = measure(board, probes)
        self.assertEqual([r["actual"] for r in audit["rays"]], [p["padId"] for p in probes])
        for ray, ref in zip(audit["rays"], wanted):
            if ray["padId"] is None:
                self.assertEqual((ray["reference"], ray["elevation"] > 0.1), (ref, ref is not None))

    def test_a_cutout_a_neighbour_and_other_models_keep_their_meaning(self):
        cut = '(fp_rect (start -1 -1.2) (end 1 1.2) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts"))'
        # The middle of the lands decides, not the origin of the part.
        beside = cut.replace("-1 -1.2", "7 -1.2").replace("end 1 1.2", "end 9 1.2")
        aside = [dict(p, at=(p["at"][0] + 8, 0)) for p in LANDS]
        low, high = (model(), "offset"), (model(0, STANDING), "offset")
        hidden = '(model "D_Zed.step" (hide yes) (offset (xyz 0 0 -1.6)) (scale (xyz 1 1 1)) (rotate (xyz 0 180 0)))'
        board = imported([
            written("D1", (10, 10), 0, False, LANDS, [low], extra=cut),
            written("D2", (25, 10), 0, False, LANDS, [low]),
            '(footprint "Lab:Pin" (layer "B.Cu") (at 25 10) (property "Reference" "X1" (at 0 0) (layer "B.SilkS"))'
            ' (pad "1" smd rect (at 0 0) (size 0.4 0.4) (layers "B.Cu" "B.Mask")))',
            written("D3", (40, 10), 0, False, LANDS, [high]),
            written("D4", (55, 10), 0, False, LANDS, []),
            written("D5", (70, 10), 0, False, LANDS, [], extra=hidden),
            written("D6", (85, 10), 0, False, LANDS, [low], extra="(attr smd dnp)"),
            written("D7", (10, 30), 0, False, LANDS, [low, high]),
            *(written(ref, at, angle, back, aside, [low], extra=hole)
              for ref, at, angle, back, hole in (
                  ("D8", (30, 40), 90, False, beside), ("D9", (50, 40), 37, True, beside), ("D10", (70, 40), 90, False, ""))),
        ])  # fmt: skip
        front, rear = by_name(board), by_name(board["back"])
        for ref in ("D1", "D3", "D4", "D5", "D7", "D8"):
            self.assertEqual((front[ref]["mounted"], rear[ref]["mounted"]), (True, False), ref)
        for ref in ("D9", "D10"):
            self.assertEqual((front[ref]["mounted"], rear[ref]["mounted"]), (False, True), ref)
        self.assertEqual((front["D6"]["mounted"], rear["D6"]["mounted"]), (False, False))
        self.assertEqual((front["D2"]["mounted"], rear["D2"]["mounted"], rear["D2"].get("fit")), (False, True, None))

    def test_paste_on_its_own_face_only_keeps_a_part_there(self):
        parts, moves = [], {}
        sides = ((SIDEWAYS, "", True), (SIDEWAYS, "own", False), (SIDEWAYS, "far", True), (TURNED, "own", False), (SIDEWAYS, "both", True))
        for back in (False, True):
            own, far = "BF" if back else "FB"
            for i, (turned, paste, moved) in enumerate(sides):
                ref = f"D{i}{own}"
                moves[ref] = back, moved
                lands = {"own": own, "far": far, "both": "FB"}.get(paste, "")
                at = 10 + 15 * i, 40 if back else 10
                parts.append(written(ref, at, 0, back, LANDS, [(model(turn=turned), "offset")], paste=lands))
        board = imported(parts)
        front, rear = by_name(board), by_name(board["back"])
        for ref, (back, moved) in moves.items():
            self.assertEqual((front[ref]["mounted"], rear[ref]["mounted"]), (back == moved, back != moved), ref)

    def test_the_ink_of_the_new_face_gives_the_case(self):
        def ink(side, flip, more):
            lines = [[(x, y + (more if y == 8.2 else -more if y == 1.5 else 0)) for x, y in line] for line in (*ABOVE, *BELOW)]
            return "".join(
                f'(fp_line (start {a} {flip * b}) (end {c} {flip * d}) (stroke (width 0.1) (type solid)) (layer "{side}.SilkS"))'
                for line in lines for (a, b), (c, d) in zip(line, line[1:])
            )  # fmt: skip

        board = imported([
            written(ref, at, 0, back, SOCKET, [(model(file="Zed_Socket.step"), "offset")], "Lab:Zed",
                    ink("B" if back else "F", flip, 0.5) + ink("F" if back else "B", flip, 0))
            for ref, at, back, flip in (("SW1", (20, 20), False, 1), ("SW2", (60, 40), True, -1))
        ])  # fmt: skip
        for face, ref in ((board["back"], "SW1"), (board, "SW2")):
            fit = by_name(face)[ref]["fit"]
            self.assertEqual((fit["type"], fit["width"], fit["height"]), ("socket", 9, 6.7), ref)

    def test_a_body_in_a_cutout_beside_its_lands_stays(self):
        lands = [land(1, -3, 0, 1, 1.5), land(2, 3, 0, 1, 1.5)]
        hole = '(fp_rect (start -5 -4) (end 5 -1.5) (stroke (width 0.05) (type solid)) (fill no) (layer "Edge.Cuts"))'
        drawn = "".join(
            f'(fp_rect (start -5 -4) (end 5 0.5) (stroke (width 0.1) (type solid)) (fill no) (layer "{side}.Fab"))' for side in "FB"
        )
        name, low = "Lab:Connector_MidMount", [(model(turn=SIDEWAYS), "offset")]
        # A public LED footprint. Its lands lie beside a cutout, and its 3D model lies on its side at -1.7 mm.
        four = [(1, -2.725, 0.89), (4, 2.725, 0.89), (3, 2.725, -0.89), (2, -2.725, -0.89)]
        pads = "".join(
            f'(pad "{n}" smd rect (at {x} {y * turned}) (size 1.7 0.82) (layers "{side}.Cu" "{side}.Mask" "{side}.Paste"))'
            for side, turned in (("F", 1), ("B", -1)) for n, x, y in four
        )  # fmt: skip
        window = '(fp_rect (start -1.875 -2.07) (end 1.875 2.07) (stroke (width 0.12) (type solid)) (fill no) (layer "Edge.Cuts"))'
        side_model = '(model "SMD WS2812B Mini.step" (offset (xyz 0 0 -1.7)) (scale (xyz 1 1 1)) (rotate (xyz 90 0 90)))'

        def led(ref, x, extra):
            return (f'(footprint "Lab:LED_3535_Through_Reversible" (layer "F.Cu") (at {x} 40) (property "Reference" "{ref}"'
                    f' (at 0 0) (layer "F.SilkS")) {extra} {pads} {side_model})')  # fmt: skip

        board = imported([
            written("J1", (20, 20), 0, False, lands, low, name, drawn + hole),
            written("J2", (50, 20), 0, False, lands, low, name, drawn),
            written("J3", (80, 20), 0, False, lands, low, name.replace("Connector", "USB_C_Receptacle"), drawn + hole),
            written("J4", (80, 40), 0, False, lands, low, name, drawn[: len(drawn) // 2] + hole),
            written("J5", (50, 40), 0, False, lands, low, name, drawn[len(drawn) // 2 :].replace("B.Fab", "B.CrtYd") + hole),
            # The body drawing settles the middle, although the courtyard lies on the board.
            written("J6", (20, 30), 0, False, lands, low, name.replace("Connector", "USB_C_Receptacle"),
                    drawn[len(drawn) // 2 :] + drawn[len(drawn) // 2 :].replace("B.Fab", "B.CrtYd").replace("-5 -4", "-5 -1") + hole),
            led("LED1", 20, window), led("LED2", 20, "").replace("at 20 40", "at 20 52"),
        ])  # fmt: skip
        front, rear = by_name(board), by_name(board["back"])
        for ref, moved in (("J1", False), ("J2", True), ("J3", False), ("J4", False), ("J5", False), ("J6", False), ("LED1", False), ("LED2", True)):
            self.assertEqual((front[ref]["mounted"], rear[ref]["mounted"]), (not moved, moved), ref)

    def test_a_moved_part_and_the_metal_around_it_leave_each_other_free(self):
        lands, name, low = [land(1, -3, 0, 2, 2), land(2, 3, 0, 2, 2)], "Lab:TerminalBlock_Zed", [(model(), "offset")]

        def frame(layer, flip=1):
            corners = f"(start -6 {-5 * flip}) (end 6 {5 * flip})"
            return f'(fp_rect {corners} (stroke (width 0.1) (type solid)) (fill no) (layer "{layer}"))'

        def metal(ref, at, side, number="", reach=0):
            """Write one land whose copper can reach to the left of its position."""
            shape = "custom" if reach else "rect"
            points = f"(xy 0 -.4) (xy {-reach} -.4) (xy {-reach} .4) (xy 0 .4)"
            more = f"(options (clearance outline) (anchor rect)) (primitives (gr_poly (pts {points}) (width 0) (fill yes)))" if reach else ""
            return (f'(footprint "Lab:Zed" (layer "{side}.Cu") (at {at[0]} {at[1]}) (property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS"))'
                    f' (pad "{number}" smd {shape} (at 0 0) (size 0.5 0.5) (layers "{side}.Cu" "{side}.Mask") {more}))')  # fmt: skip

        # What lies beside or under each part: its place, whether it is on the new face, its number and its reach.
        around = {
            "J1": (), "J2": [("FID2", 0, True, "")], "J3": [("FID3", 0, False, "")],
            "J4": [("FID4", 6.4, True, "", 1)], "J5": [("X5", 6.4, True, "1", 3)], "J6": [("FID6", 6.4, True, "")],
        }  # fmt: skip
        for back in (False, True):
            near, far, flip = ("B", "F", -1) if back else ("F", "B", 1)
            places = {ref: (10 + 16 * i, 10) for i, ref in enumerate(around)}
            blocks = [written(ref, at, 0, back, lands, low, name, frame(f"{far}.Fab", flip)) for ref, at in places.items()]
            for ref, others in around.items():
                for other, x, new, *more in others:
                    blocks.append(metal(other, (places[ref][0] + x, 10), far if new else near, *more))
            # The mask of this land is a drawing of its own.
            middle = f'(pad "1" smd rect (at 0 0) (size 1 1) (layers "{far}.Cu"))'
            middle += f'(fp_rect (start -0.5 -0.5) (end 0.5 0.5) (stroke (width 0) (type solid)) (fill solid) (layer "{far}.Mask"))'
            blocks += [
                written("J7", (10, 30), 0, back, lands, low, name, frame(f"{far}.Fab", flip) + middle),
                written("J8", (26, 30), 0, back, lands, low, name, frame("Dwgs.User", flip)),
                # The first two stand over the lands of a moved part, one on each face. The third covers a target only.
                written("J9", (42, 30), 0, back, lands, [], name, frame(f"{near}.Fab", flip)),
                written("D9", (42, 32), 0, back, LANDS, low),
                written("J10", (58, 30), 0, not back, lands, [], name, frame(f"{far}.Fab", -flip)),
                written("D10", (58, 32), 0, back, LANDS, low),
                written("J11", (74, 30), 0, not back, lands, [], name, frame(f"{far}.Fab", -flip)),
                metal("FID11", (74, 30), far),
            ]
            layout = imported(blocks)
            old, new = (by_name(f) for f in ((layout["back"], layout) if back else (layout, layout["back"])))
            for ref in (*around, "J7", "J8", "D9", "D10"):
                self.assertEqual((old[ref]["mounted"], new[ref]["mounted"]), (False, True), ref)
            for ref, cased in (("J1", True), ("J2", False), ("J3", True), ("J4", False), ("J5", False), ("J6", True), ("J7", True), ("J8", False)):
                self.assertEqual("fit" in new[ref], cased, (ref, back))
            self.assertTrue(new["J11"]["mounted"] and "fit" in new["J11"])
            for face, ref, near in ((old, "J9", "D9"), (new, "J10", "D10")):
                self.assertTrue(face[ref]["mounted"] and leaves_open(face[ref], [face[near]]), (ref, back))
            for ref, count in (("J1", 2), ("J7", 3), ("J11", 3)):
                self.assertEqual(len(new[ref]["fit"]["openings"]), count, (ref, back))

    def test_only_the_z_scale_of_a_model_turns_it_over(self):
        def scaled(ref, x, scale):
            text = written(ref, (x, 10), 0, False, LANDS, [(model(turn=STANDING), "offset")])
            return text.replace("(scale (xyz 1 1 1))", f"(scale (xyz {scale}))")

        rear = by_name(imported([scaled("D1", 10, "1 1 -1"), scaled("D2", 30, "-1 1 1"), scaled("D3", 50, "1 -1 1")])["back"])
        self.assertEqual([rear[ref]["mounted"] for ref in ("D1", "D2", "D3")], [True, False, False])

    def test_a_hat_has_its_socket_on_the_back_only(self):
        def plugged(angle=0, layer="F.Cu", name="Lab:Zed_HAT", extra="", flip=1, hole=("np_thru_hole", "(drill 2.75)"), edge=EDGE):
            pins = "".join(
                f'(pad "{p["number"]}" thru_hole circle (at {p["at"][0]} {flip * p["at"][1]} {angle}) (size 1.6 1.6) (drill 0.9)'
                ' (layers "*.Cu" "*.Mask"))' for p in PINS
            )  # fmt: skip
            holes = "".join(
                f'(pad "" {hole[0]} circle (at {x} {y}) (size 2.75 2.75) {hole[1]} (layers "*.Cu" "*.Mask"))' for x, y in HOLES
            )
            part = (f'(footprint "{name}" (layer "{layer}") (at 50 50 {angle})'
                    f'(property "Reference" "J1" (at 0 0) (layer "F.SilkS")) {extra} {pins} {holes})')  # fmt: skip
            around = [turn(x, flip * y, angle) for x, y in edge]
            return part, [(50 + x, 50 + y) for x, y in around]

        def sides(*parts, edge):
            board = imported(parts, edge)
            return board, by_name(board)["J1"], by_name(board["back"])["J1"]

        for angle in (0, 37, 90, 180):
            part, edge = plugged(angle)
            board, front, rear = sides(part, edge=edge)
            self.assertEqual((front["mounted"], front.get("fit"), front.get("estimatedSide")), (False, None, None))
            self.assertEqual((rear["mounted"], rear["fit"]["kind"], rear["estimatedSide"]), (True, "socket", "hat"))
            left, top = (min(p[i] for p in edge) for i in (0, 1))
            probes, wanted = [], []
            for n in (1, 2, 40):
                dx, dy = turn(PINS[n - 1]["at"][0] + 0.65, PINS[n - 1]["at"][1], angle)
                pad = next(p["id"] for p in front["pads"] if p["number"] == str(n))
                for back in (False, True):
                    probes.append(dict(x=50 + dx - left, y=50 + dy - top, back=back, padId=pad))
                    wanted.append(None if back else pad)
            _, audit = measure(board, probes)
            self.assertEqual([r["actual"] for r in audit["rays"]], wanted)

        near = '(footprint "Lab:Pin" (layer "B.Cu") (at 50 50) (property "Reference" "X1" (at 0 0) (layer "B.SilkS"))'
        near += ' (pad "1" smd rect (at 0 0) (size 0.4 0.4) (layers "B.Cu" "B.Mask")))'
        part, edge = plugged(extra="(attr through_hole dnp)")
        _, front, rear = sides(part, edge=edge)
        self.assertEqual((front["mounted"], rear["mounted"]), (False, False))
        for change in (dict(name="Lab:Zed"), dict(hole=("smd", "")), dict(edge=[(-42, -4), (43, -4), (43, 53), (-42, 53)]), dict(extra=PIN_MODEL), dict(extra='(descr "Male pin header 2x20 for a HAT on top")'),
            dict(extra='(tags "pogo")')):
            part, edge = plugged(**change)
            _, front, rear = sides(part, edge=edge)
            self.assertEqual((front["mounted"], rear["mounted"], rear.get("fit")), (True, False, None), change)
        # A second board beside it, as in a panel.
        panel = ('(footprint "Lab:Far" (layer "F.Cu") (at 120 50) (property "Reference" "X9" (at 0 0) (layer "F.SilkS"))'
                 ' (fp_rect (start -5 -5) (end 5 5) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts")))')  # fmt: skip
        part, edge = plugged()
        _, front, rear = sides(part, panel, edge=edge)
        self.assertEqual((front["mounted"], rear["mounted"]), (True, False))
        part, edge = plugged()
        _, front, rear = sides(part, near, edge=edge)
        self.assertEqual((front["mounted"], rear["mounted"]), (True, False))
        for flip in (1, -1):
            part, edge = plugged(layer="B.Cu", flip=flip)
            _, front, rear = sides(part, edge=edge)
            self.assertEqual((front["mounted"], rear["mounted"], front.get("fit")), (False, True, None), flip)


if __name__ == "__main__":
    unittest.main()
