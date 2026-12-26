"""Check the socket that a Cherry MX switch plugs into, which only the holes and lands of its footprint give."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from baseline import measure
from check_key_switch import CONTACTS, MIDDLE, PEGS, lamp, mirrored, moved, turned
from check_key_switch import written as soldered
from check_leadless import edges
from check_other_side import by_name, imported
from land_patterns import key_socket, key_switch

BORES = ("", -3.81, -2.54, 3, 3, False), ("", 2.54, -5.08, 3, 3, False)
RINGS = ("1", -3.81, -2.54, 3.05, 3.05, True), ("2", 2.54, -5.08, 3.05, 3.05, True)
HOLES = MIDDLE, *BORES
LANDS = ("1", -7.085, -2.54, 2.55, 2.5), ("2", 5.842, -5.08, 2.55, 2.5)
BASE = -6.085, -6.755, 4.815, -0.865


def target(ref, x, y, side):
    land = f'(pad "" smd circle (at 0 0) (size 1 1) (layers "{side}.Cu" "{side}.Mask"))'
    return f'(footprint "Lab:Fiducial" (layer "{side}.Cu") (at {x} {y}) (property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS")) {land})'


def spun(lands, turn, origin=(0, 0)):
    for (*land, w, h) in turned(lands, turn, origin):
        yield (*land, h, w) if turn % 180 else (*land, w, h)


class FootprintTest(unittest.TestCase):
    def test_holes_and_lands_give_the_base_and_its_free_corner(self):
        for holes in (HOLES, (*HOLES, *PEGS), (MIDDLE, *RINGS)):
            case, switch = key_socket(holes, LANDS, False)
            self.assertEqual(edges(case), BASE)
            self.assertEqual((case["kind"], case["type"], case["depth"]), ("neutral", "socket", 1.8))
            self.assertEqual(case["openings"], [dict(x=-6.085, y=-6.755, width=5.6, height=1.89)])
            self.assertEqual(edges(switch), (-7.8, -7.8, 7.8, 7.8))

    def test_the_base_turns_and_mirrors_with_the_footprint(self):
        corners = {
            (0, False): (-6.085, -6.755), (90, False): (4.865, -6.085), (180, False): (0.485, 4.865), (270, False): (-6.755, 0.485),
            (0, True): (0.485, -6.755), (90, True): (4.865, 0.485), (180, True): (-6.085, 4.865), (270, True): (-6.755, -6.085),
        }  # fmt: skip
        for (turn, back), corner in corners.items():
            for origin in ((0, 0), (2.54, -5.08)):
                holes, lands = (mirrored(v) if back else v for v in ((*HOLES, *PEGS), LANDS))
                holes, lands = list(turned(holes, turn, origin)), list(spun(lands, turn, origin))
                case, switch = key_socket(holes, lands, back)
                (free,) = case["openings"]
                middle = switch["offsetX"], switch["offset"]
                self.assertEqual((round(free["x"] - middle[0], 4), round(free["y"] - middle[1], 4)), corner, (turn, back))
                sides = (5.6, 1.89) if turn % 180 == 0 else (1.89, 5.6)
                self.assertEqual((round(free["width"], 4), round(free["height"], 4)), sides)
                left, top, right, bottom = edges(case)
                self.assertTrue(left - 1e-3 <= free["x"] and free["x"] + free["width"] <= right + 1e-3)
                self.assertTrue(top - 1e-3 <= free["y"] and free["y"] + free["height"] <= bottom + 1e-3)
                self.assertIsNone(key_socket(holes, lands, not back))

    def test_the_long_side_of_a_land_turns_with_the_footprint(self):
        lands = [(*land[:4], 0.6) for land in LANDS]
        for turn in (0, 90, 180, 270):
            self.assertIsNotNone(key_socket(list(turned(HOLES, turn)), list(spun(lands, turn)), False), turn)

    def test_each_hole_must_have_its_place_and_size(self):
        pegged = (*HOLES, *PEGS)
        self.assertIsNotNone(key_socket(pegged, LANDS, False))
        for i, limits in ((0, (3.86, 4.14)), (1, (2.86, 3.14)), (3, (1.56, 2.04))):
            for size, fits in ((limits[0], True), (limits[1], True), (limits[0] - 0.02, False), (limits[1] + 0.02, False)):
                for key in ("width", "height"):
                    holes = [moved(h, **{key: size}) if n == i else h for n, h in enumerate(pegged)]
                    self.assertEqual(key_socket(holes, LANDS, False) is not None, fits, (i, key, size))
        for i in range(1, 5):
            for step, fits in ((0.14, True), (0.16, False), (-0.16, False)):
                for key, at in (("x", 1), ("y", 2)):
                    holes = [moved(h, **{key: h[at] + step}) if n == i else h for n, h in enumerate(pegged)]
                    self.assertEqual(key_socket(holes, LANDS, False) is not None, fits, (i, key, step))

    def test_other_holes_show_another_part(self):
        for extra in (("", 0, 5, 3, 3, False), ("3", 20, 0, 1, 1, True), ("3", -5.08, 0, 1.7, 1.7, True), *mirrored(BORES)):
            self.assertIsNone(key_socket([*HOLES, extra], LANDS, False), extra)
        self.assertIsNone(key_socket([moved(MIDDLE, copper=True), *BORES], LANDS, False))
        self.assertIsNone(key_socket(HOLES[:2], LANDS, False))
        # The holes of a soldered switch are too narrow for the contacts of a socket, and the other way round.
        self.assertIsNone(key_socket([MIDDLE, *CONTACTS], LANDS, False))
        self.assertIsNone(key_switch([MIDDLE, *RINGS], False))
        far = ("", 11.94, 8.255, 4, 4, False)
        self.assertIsNotNone(key_socket([*HOLES, far], LANDS, False))
        self.assertIsNotNone(key_socket([*HOLES, *[far] * 37], LANDS, False))
        self.assertIsNone(key_socket([*HOLES, *[far] * 38], LANDS, False))

    def test_small_vias_in_a_land_are_no_other_part(self):
        for number, x, y, drill, fits in (
            ("1", -6, -2, 0.4, True), ("1", -6, -2, 0.5, True), ("1", -6, -2, 0.6, False),
            ("3", -6, -2, 0.4, False), ("", -6, -2, 0.4, False), ("1", 0, -3.5, 0.4, False),
        ):  # fmt: skip
            via = (number, x, y, drill, drill, True)
            self.assertEqual(key_socket([*HOLES, via], LANDS, False) is not None, fits, via)
        beside = ("1", -7.085, -0.6, 0.4, 0.4, True)
        self.assertIsNone(key_socket([*HOLES, beside], LANDS, False))
        self.assertIsNotNone(key_socket([*HOLES, beside], LANDS, False, [("1", -7.085, -2, 2.5, 4)]))
        self.assertIsNone(key_socket(HOLES, LANDS, False, [("1", -5, -0.5, 2, 2)]))

    def test_two_lands_must_come_out_from_the_ends_of_the_base(self):
        left, right = LANDS
        for lands in ((left,), (*LANDS, ("3", 0, 6, 1, 1)), (*LANDS, ("1", 0, 6, 1, 1)), (left, ("1", *right[1:])), (left, ("", *right[1:])), (left, ("2", *left[1:]))):
            self.assertIsNone(key_socket(HOLES, lands, False), lands)
        # The reach past the end of the base. A land may start just beyond it.
        for reach, fits in ((0.51, True), (0.49, False), (2.84, True), (2.86, False)):
            for lands in ((("1", BASE[0] - reach + 1.275, *left[2:]), right), (left, ("2", BASE[2] + reach - 1.275, *right[2:]))):
                self.assertEqual(key_socket(HOLES, lands, False) is not None, fits, (reach, lands))
        for step, fits in ((0.14, True), (-0.14, True), (0.16, False), (-0.16, False)):
            for i in (0, 1):
                lands = [(n, x, y + step * (i == j), w, h) for j, (n, x, y, w, h) in enumerate(LANDS)]
                self.assertEqual(key_socket(HOLES, lands, False) is not None, fits, (i, step))


def written(ref, at, holes, angle=0, back=False, below=True, lands=LANDS, extra=""):
    """Write a footprint, as KiCad stores it. `below` puts its lands on the face opposite to that of the footprint."""
    side, flip = ("B", -1) if back else ("F", 1)
    solder = side if not below else "F" if back else "B"
    pads = "".join(
        f'(pad "{n}" {"thru_hole" if copper else "np_thru_hole"} circle (at {x} {flip * y} {angle})'
        f' (size {w + 0.55 * copper} {w + 0.55 * copper}) (drill {w}) (layers "*.Cu" "*.Mask"))'
        for n, x, y, w, _, copper in holes
    )
    pads += "".join(
        f'(pad "{n}" smd rect (at {x} {flip * y} {angle}) (size {w} {h}) (layers "{solder}.Cu" "{solder}.Mask" "{solder}.Paste"))'
        for n, x, y, w, h in lands
    )
    return (f'(footprint "Lab:Zed" (layer "{side}.Cu") (at {at[0]} {at[1]} {angle})'
            f'(property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS")) {extra} {pads})')  # fmt: skip


class ImportTest(unittest.TestCase):
    def test_the_socket_lies_on_the_face_of_its_lands(self):
        parts, faces, probes, wanted = [], {}, [], []
        cases = [(a, back, below) for a in (0, 90, 180, 37) for back in (False, True) for below in (False, True)]
        for i, (angle, back, below) in enumerate(cases):
            at = 10 + 11.5 * (i % 8), 14 + 32 * (i // 8)
            # The switch comes in from the face opposite to the lands, so a footprint seen from its lands is mirrored.
            holes, lands = (MIDDLE, *RINGS, *PEGS), LANDS
            if not below:
                holes, lands = mirrored(holes), mirrored(lands)
            faces[f"SW{i}"] = back != below, below
            parts.append(written(f"SW{i}", at, holes, angle, back, below, lands))
        for start in (0, 1, 8, 9):
            # One at a time beside its neighbour but one, so that no two housings run into each other.
            chosen = [n for n in range(start, start + 8, 2) if n < len(parts) and n // 8 == start // 8]
            board = imported([parts[n] for n in chosen])
            sides = by_name(board), by_name(board["back"])
            probes, wanted = [], []
            for ref in (f"SW{n}" for n in chosen):
                rear, below = faces[ref]
                near, far = sides[rear][ref], sides[not rear].get(ref, {})
                self.assertEqual((near["fit"]["type"], near["fit"]["evidence"]), ("socket", "standard-holes"), ref)
                self.assertEqual((near["mounted"], near.get("estimatedSide")), (True, "lands" if below else None), ref)
                self.assertEqual((far.get("mounted", False), far.get("fit")), (False, None), ref)
                for pad in near["pads"]:
                    if pad["drill"]:
                        # On the ring, in the direction of the middle of the base.
                        other = next(p for p in near["pads"] if p["drill"] and p is not pad)
                        x, y = other["x"] - pad["x"], other["y"] - pad["y"]
                        reach = 1.66 / (x * x + y * y) ** 0.5
                        spot = dict(x=pad["x"] + x * reach, y=pad["y"] + y * reach)
                        probes += [dict(spot, back=rear, padId=None), dict(spot, back=not rear, padId=pad["id"])]
                        wanted += [None, pad["id"]]
                    else:
                        # The far half of a land stays open.
                        probes.append(dict(x=pad["x"], y=pad["y"], back=rear, padId=pad["id"]))
                        wanted.append(pad["id"])
            _, audit = measure(board, probes)
            self.assertEqual([ray["actual"] for ray in audit["rays"]], wanted)

    def test_no_socket_without_a_sure_face_or_room(self):
        def added(footprint, lands, *layers):
            names = " ".join(f'"{layer}"' for layer in layers)
            pads = "".join(f'(pad "{n}" smd rect (at {x} {y}) (size {w} {h}) (layers {names}))' for n, x, y, w, h in lands)
            return footprint[:-1] + pads + ")"

        board = imported([
            # Lands on both faces, for a switch from either face.
            added(written("SW1", (12, 12), HOLES), LANDS, "F.Cu", "F.Mask"),
            added(written("SW11", (110, 12), mirrored(HOLES), below=False, lands=mirrored(LANDS)), LANDS, "B.Cu", "B.Mask"),
            # Masked copper widens a land, and without its number it is another contact.
            added(written("SW15", (182, 12), HOLES), [("1", -7.085, -2.54, 3, 3)], "B.Cu"),
            added(written("SW16", (206, 12), HOLES), [("3", -7.085, -2.54, 3, 3)], "B.Cu"),
            added(written("SW17", (230, 12), HOLES), [("1", 0, 6, 2, 2)], "B.Cu"),
            # The mask covers a land on the other face.
            added(written("SW12", (134, 12), HOLES), LANDS[:1], "F.Cu"),
            written("SW2", (36, 12), HOLES, extra="(attr smd dnp)"),
            # Another part lies in the place of the socket, of the switch, and beside both.
            written("SW3", (60, 12), HOLES), lamp("D3", 59, 8, "B"),
            written("SW4", (84, 12), HOLES), lamp("D4", 83, 17, "F"),
            written("SW5", (12, 42), HOLES), lamp("D5", 11, 47, "B"),
            # A bare target without a number or a net lies under the socket, and beside it.
            written("SW13", (134, 42), HOLES), target("FID1", 133, 38, "B"),
            written("SW14", (158, 42), HOLES), target("FID2", 157, 46, "B"),
            # The lands lie on the face that takes the switch.
            written("SW6", (36, 42), HOLES, below=False),
            # Two places for one key.
            written("SW7", (60, 42), HOLES), written("SW8", (75, 42), HOLES),
            # A soldered switch and a plugged-in one.
            soldered("SW9", (95, 42), (MIDDLE, *CONTACTS)), written("SW10", (110, 42), HOLES),
        ])  # fmt: skip
        faces = by_name(board), by_name(board["back"])
        drawn = {ref for face in faces for ref, part in face.items() if part.get("fit") and ref.startswith("SW")}
        self.assertEqual(drawn, {"SW5", "SW14", "SW15"})
        for ref in ("SW1", "SW3", "SW4", "SW6", "SW7", "SW8", "SW10", "SW11", "SW12", "SW13", "SW16", "SW17"):
            self.assertTrue(faces[0][ref]["mounted"], ref)


if __name__ == "__main__":
    unittest.main()
