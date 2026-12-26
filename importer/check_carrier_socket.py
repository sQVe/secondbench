"""Check drilled sockets for a chip in a PLCC."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_leadless import edges, land, placed, points, rectangle
from check_other_side import on_each_face
from reconstruct import reconstruct

class CarrierTest(unittest.TestCase):
    INNER = {20: (3, 3), 28: (4, 4), 32: (4, 5), 44: (6, 6), 52: (7, 7), 68: (9, 9), 84: (11, 11)}

    def pins(self, count=44, pitch=2.54, drill=0.8):
        """Lay out two rings of pins that leave the outer corners free."""
        across, down = (n * pitch for n in self.INNER[count])
        half = across / 2 - pitch / 2, down / 2 - pitch / 2
        columns = [i * pitch - half[0] for i in range(self.INNER[count][0])]
        rows = [i * pitch - half[1] for i in range(self.INNER[count][1])]
        outer = half[0] + pitch, half[1] + pitch
        spots = {(round(x, 3), round(s * outer[1], 3)) for x in columns for s in (-1, 1)}
        spots |= {(round(s * outer[0], 3), round(y, 3)) for y in rows for s in (-1, 1)}
        inner = {(round(x, 3), round(s * half[1], 3)) for x in columns for s in (-1, 1)}
        inner |= {(round(s * half[0], 3), round(y, 3)) for y in rows for s in (-1, 1)}
        places = [*sorted(spots), *sorted(inner)]
        return [land(n + 1, *place, 1.4, 1.4, drill) for n, place in enumerate(places[:count])], outer

    def case(self, count=44, wall=2.86, name=None, change=lambda pads: pads, bevel=1.0, blocked=lambda case: False, slot=False, inner=True):
        pads, (x, y) = self.pins(count)
        u, v = x + wall, y + wall
        corners = [(-u + bevel, -v), (u, -v), (u, v), (-u, v), (-u, -v + bevel)]
        fab = [[a, b] for a, b in zip(corners, corners[1:] + corners[:1])] if bevel else rectangle(-u, -v, u, v)
        fab += rectangle(2.54 - u, 2.54 - v, u - 2.54, v - 2.54) if inner else []
        part = placed(f"Lab:{name or f'PLCC-{count}_THT-Socket'}", change(pads))
        if slot:
            part["pads"][0]["slot"] = True
        return reconstruct(part, points(fab), [], [], blocked), (-u, -v, u, v)

    def test_each_count_of_pins_gives_the_drawn_case(self):
        for count in self.INNER:
            for bevel in (1.0, 0):
                fit, wanted = self.case(count, bevel=bevel)
                self.assertEqual((fit["kind"], fit["type"], fit["depth"]), ("neutral", "socket", 8.1), count)
                self.assertEqual(edges(fit), tuple(round(v, 3) for v in wanted), count)
        for name in ("PLCC44_Socket", "PLCC-44_through_hole_socket", "plcc-44-socket"):
            self.assertIsNotNone(self.case(name=name)[0], name)

    def test_other_names_pins_or_outlines_give_no_socket(self):
        for name in ("PLCC-44", "PLCC-44_THT-Socket_Adapter", "PLCC-28_THT-Socket", "PLCC-48_THT-Socket", "PLCC-44_SMD-Socket", "QFP-44_THT-Socket"):
            self.assertNotEqual((self.case(name=name)[0] or {}).get("type"), "socket", name)

        def moved(step):
            # The last pin is in the middle of the inner ring.
            return lambda pads: [*pads[:-1], dict(pads[-1], at=(pads[-1]["at"][0] - step, pads[-1]["at"][1]))]

        for change, fits in (
            (lambda pads: pads, True), (moved(0.04), True), (moved(0.08), False), (moved(1.27), False), (lambda pads: pads[:-1], False),
            (lambda pads: [*pads[:-1], dict(pads[-1], number="1")], False), (lambda pads: [dict(p, drill=0) for p in pads], False),
            (lambda pads: [*pads, land(1, 1.27, 1.27, 1.4, 1.4, 0.8)], False),
            (lambda pads: [dict(p, at=tuple(v * 14 / 12 for v in p["at"])) for p in pads], False),
        ):  # fmt: skip
            self.assertEqual((self.case(change=change, wall=2.9)[0] or {}).get("type") == "socket", fits)
        for wall, fits in ((2.51, True), (3.29, True), (2.49, False), (3.31, False)):
            self.assertEqual((self.case(wall=wall)[0] or {}).get("type") == "socket", fits, wall)
        self.assertNotEqual((self.case(slot=True)[0] or {}).get("type"), "socket")
        self.assertNotEqual((self.case(blocked=lambda case: True)[0] or {}).get("type"), "socket")

    def test_sizes_match_the_pins_of_that_count_only(self):
        pads, _ = self.pins(52)
        pads = [dict(p, number=str(n % 44 + 1)) for n, p in enumerate(pads[:44])]
        self.assertNotEqual((self.case(change=lambda _: pads, wall=4.1)[0] or {}).get("type"), "socket")


class ImportTest(unittest.TestCase):
    def test_the_case_lies_on_its_own_pins_on_each_face(self):
        name = "PLCC-20_THT-Socket"
        pads, (x, y) = CarrierTest().pins(20)
        lines = rectangle(-x - 2.7, -y - 2.7, x + 2.7, y + 2.7)
        for part, place in on_each_face("Lab:" + name, pads, lines):
            fit = part["fit"]
            self.assertEqual((round(fit["width"], 2), round(fit["height"], 2)), (15.56, 15.56), place)


if __name__ == "__main__":
    unittest.main()
