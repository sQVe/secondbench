"""Cross-check estimates against independent package drawings and ambiguous alternatives."""

import math
import unittest

from cases import described_size, moulded_body
from check_trial import frame, land
from reconstruct import reconstruct


def component(name, pads, ref="U12", value=""):
    contacts = [dict(p, id=str(i)) for i, p in enumerate(pads)]
    return dict(reference=ref, package=name, value=value, mounted=True, angle=0, x=0, y=0, pads=contacts)


def sideways(lines):
    return [[dict(x=p["y"], y=p["x"]) for p in line] for line in lines]


def turned(part):
    pads = [dict(p, x=p["y"], y=p["x"], outline=sideways(p["outline"])) for p in part["pads"]]
    return dict(part, pads=pads)


def points(*vertices):
    return [dict(x=x, y=y) for x, y in vertices]


def circle(x, y, radius):
    return points(
        *[
            (x + radius * math.cos(i * math.pi / 12), y + radius * math.sin(i * math.pi / 12))
            for i in range(25)
        ]
    )


class PackageTest(unittest.TestCase):
    def test_description_needs_one_metric_body_size(self):
        expected = dict(width=5, height=3.2, depth=1.65)
        for description in (
            "Surface mount, 5x3.2x1.65mm, (https://example.test/1x2x3mm)",
            "IC (5 × 3.20 × 1.65 mm)",
            "Switch, 5x3.2 mm, H1.65 mm, gullwing",
            "5 X 3.2 X 1.65mm Body",
        ):
            self.assertEqual(described_size(description), expected)
        for description in (
            "Pad 5x3.2x1.65mm",
            "Clearance: 5x3.2x1.65mm",
            "5x3.2 mm, 1.65 mm pitch",
            "Mating Height 1.65mm",
            "5x3.2x1.65 mil",
            "5x3.2x1.65mm or 5x3.2x1.7mm",
            "https://example.test/5x3.2x1.65mm",
            "Part-A5x3.2x1.65mm",
            "-5x3.2x1.65mm",
            "0x3.2x1.65mm",
            "5x3.2x99mm",
            "5 x 3.2 x 1.65 x 2 mm",
            "4x 5 x 3.2 x 1.65mm",
            "5x3.2x1.65mm x 2mm",
            "Slot 5x3.2x1.65mm",
            "Paste stencil 5x3.2x1.65mm",
            "Board cutout, 5x3.2x1.65mm",
            "5x3.2x1.65mm" + " " * 2048,
        ):
            self.assertIsNone(described_size(description), description[:40])

    def test_dual_inline_case_needs_two_matching_drilled_banks_and_an_inset_moulding(self):
        pads = [
            land(x, y, 1.55, 1.55, 0.8, str(i))
            for i, (x, y) in enumerate([(x, y) for x in (-5.08, 5.08) for y in (0, 2.54, 5.08)], 1)
        ]
        part = component("Lab:DIP-6_W10.16mm", pads)
        case = frame(-3.1, -1.27, 3.1, 6.35)
        fit = reconstruct(part, case, [])
        self.assertEqual(
            (fit["kind"], fit["axis"], fit["evidence"], fit["pitch"]), ("through", 0, "inline-rows", 2.54)
        )
        for bad in (
            dict(part, package="Other:DIP-6_W7.62mm"),
            dict(part, package="Other:DIP-6_W10.16mm_Socket"),
            dict(part, pads=pads[1:]),
            dict(part, pads=[*pads[:-1], dict(pads[-1], drill=0)]),
            dict(part, pads=[*pads[:-1], dict(pads[-1], number="1")]),
            dict(part, pads=[*pads[:-1], land(4.6, 5.08, 1.55, 1.55, 0.8, "6")]),
        ):
            self.assertNotEqual((reconstruct(bad, case, []) or {}).get("evidence"), "inline-rows")
        for drawing in (case[1:], frame(-6, -1.27, 6, 6.35), frame(-3, -1.27, 1, 6.35)):
            self.assertNotEqual((reconstruct(part, drawing, []) or {}).get("evidence"), "inline-rows")

    def standard_dip(self, count=20, span=7.62, name=None, ref="U1", blocked=lambda case: False, change=lambda pads: pads, turn=False, fab=()):
        half = count // 2
        spots = [(0, 2.54 * i) for i in range(half)] + [(span, 2.54 * i) for i in reversed(range(half))]
        pads = [land(x, y, 1.7, 1.7, 1.1, str(i)) for i, (x, y) in enumerate(spots, 1)]
        part = component(name or f"Lab:DIP254P{round(span * 100)}X508-{count}", change(pads), ref)
        return reconstruct(turned(part) if turn else part, list(fab), [], (), blocked)

    def test_the_name_of_a_standard_dip_gives_its_body_between_the_rows(self):
        for count, length in ((14, 19.3), (16, 19.3), (18, 22.48), (20, 25.4)):
            for span in (7.62, 7.94, 8.26):
                case = self.standard_dip(count, span)
                self.assertEqual((case["evidence"], case["axis"], case["spacing"]), ("inline-rows", 0, span))
                self.assertEqual((case["width"], case["height"]), (6.35, length))
                self.assertAlmostEqual(case["offsetX"], span / 2, 4)
                self.assertAlmostEqual(case["offset"], 1.27 * (count / 2 - 1), 4)
        case = self.standard_dip(turn=True)
        self.assertEqual((case["axis"], case["width"], case["height"]), (1, 25.4, 6.35))
        self.assertIsNotNone(self.standard_dip(ref="IC1"))

    def test_a_drawing_goes_before_the_standard_body(self):
        case = self.standard_dip(fab=frame(0.26, -1.67, 7.36, 24.53))
        self.assertEqual((case["width"], case["height"]), (7.1, 26.2))
        socket = self.standard_dip(fab=frame(-1.27, -1.27, 8.89, 24.13))
        self.assertNotEqual((socket or {}).get("width"), 6.35)

    def test_a_dip_that_the_standard_does_not_give_gets_no_body(self):
        def but(i, **changes):
            return lambda pads: [dict(p, **changes) if j == i else p for j, p in enumerate(pads)]

        for changes in (
            dict(count=8), dict(count=24), dict(count=28), dict(name="Lab:DIP254P762X50-20"), dict(span=10.16), dict(span=7.5), dict(span=8.3), dict(ref="SW1"), dict(ref="J1"),
            dict(name="Lab:DIP254P762X508-18"), dict(name="Lab:DIP254P794X508-20"), dict(name="Lab:DIP254P762X508-20_Socket"),
            dict(name="Lab:SDIP178P762X508-20"), dict(name="Lab:XDIP254P762X508-20"), dict(blocked=lambda case: True),
            dict(change=but(3, drill=2)), dict(change=but(3, drill=0)), dict(change=but(3, number="1")), dict(change=but(3, number="A")),
            dict(change=but(3, slot=points((0, 0), (1, 0)))), dict(change=lambda pads: pads[1:]),
            dict(change=lambda pads: [*pads, land(3, 3, 1, 1, 0.5, "20")]),
            dict(change=lambda pads: [land(0.1, 0, 1.7, 1.7, 1.1, "1"), *pads[1:]]),
        ):  # fmt: skip
            self.assertNotEqual((self.standard_dip(**changes) or {}).get("evidence"), "inline-rows", changes)

    def test_documented_radio_takes_its_size_from_its_series_if_its_lands_agree(self):
        def lands(width, pitch=2.0, count=8, reach=1.5, drill=0):
            return [
                land(side * width / 2, pitch * (i - (count - 1) / 2), 2 * reach, 1.2, drill, str(i + 1 + count * (side > 0)))
                for side in (-1, 1)
                for i in range(count)
            ]

        def fitted(name, pads, value="", fab=()):
            return reconstruct(component(f"Lab:{name}", pads, "U1", value), list(fab), []) or {}

        for name, value, width in (
            ("RFM69HW_SMD", "", 19.7), ("RFM69W", "", 19.7), ("Zed", "RFM69HW", 19.7), ("RFM95W", "", 16), ("HOPERF_RFM9XW", "", 16),
            ("RFM96W", "", 16), ("RFM97W", "", 16), ("RFM98W", "", 16),
        ):  # fmt: skip
            part = component(f"Lab:{name}", lands(width), "U1", value)
            for drawn, size in ((part, (width, 16)), (turned(part), (16, width))):
                fit = reconstruct(drawn, [], [])
                self.assertEqual((fit["kind"], fit["evidence"]), ("module", "castellated-rows"), name)
                self.assertEqual((fit["width"], fit["height"], fit["offsetX"], fit["offset"]), (*size, 0, 0), name)
                self.assertEqual((len(fit["solderIds"]), fit["antenna"], fit["axis"]), (16, 0, int(drawn is part)), name)
        for name, pads, value in (
            ("RFM69HCW", lands(16), ""), ("RFM69HCW", lands(19.7), ""), ("RFM69HW", lands(16), "RFM95W"),
            ("RFM69CW", lands(16), ""), ("Zed", lands(19.7), ""), ("RFM69HW", lands(16), ""),
            ("RFM95W", lands(19.7), ""), ("RFM69HW", lands(19.7, pitch=1.9), ""), ("RFM69HW", lands(19.7, count=7), ""),
            ("RFM69HW", lands(19.7, count=9), ""), ("RFM69HW", lands(19.7, drill=0.8), ""), ("RFM69HW", lands(19.7), "RFM95W"),
            ("RFM94W", lands(16), ""), ("RFM99W", lands(16), ""), ("RFM95W2", lands(16), ""), ("RFM95", lands(16), ""),
            ("RFM69HW", lands(19.7, pitch=2.01), ""),
            ("XRFM69HW", lands(19.7), ""), ("RFM69HW", [*lands(19.7)[:8], *lands(19.7, pitch=2.1)[8:]], ""),
        ):  # fmt: skip
            self.assertNotEqual(fitted(name, pads, value).get("evidence"), "castellated-rows", (name, value))
        # A drawn board goes before the size of the series.
        drawing = frame(-10, -8.2, 10, 8.2)
        self.assertEqual(fitted("RF_Module_RFM69HW", lands(19.7), fab=drawing)["width"], 20)
        for name, width, drawn in (("RFM69HW", 19.7, (19, 15)), ("RFM95W", 16, (16, 24))):
            fit = fitted(name, lands(width), fab=frame(-drawn[0] / 2, -drawn[1] / 2, drawn[0] / 2, drawn[1] / 2))
            self.assertNotEqual((fit.get("width"), fit.get("height")), (width, 16), name)

    def test_socket_mouths_follow_the_inner_pitch_with_extended_surface_lands(self):
        locations = [(x, y) for x in (-4.445, 4.445) for y in (-2.54, 0, 2.54)]
        pads = [land(x, y, 3.1, 1.6, pin=str(i)) for i, (x, y) in enumerate(locations, 1)]
        part = component("Lab:DIP-6_W8.89mm_SMDSocket_LongPads", pads)
        case = [points((-5.08, -3.85), (5.08, -3.85), (5.08, 3.85), (-5.08, 3.85), (-5.08, -3.85))]
        fit = reconstruct(part, case, [])
        self.assertEqual(
            (fit["kind"], fit["spacing"], fit["width"], fit["evidence"]),
            ("socket", 7.62, 10.16, "vertical-grid"),
        )
        for bad in (
            dict(part, package="Lab:DIP-6_W8.89mm_Socket"),
            dict(part, pads=[land(x, y, 0.6, 1.6, pin=str(i)) for i, (x, y) in enumerate(locations, 1)]),
        ):
            self.assertNotEqual((reconstruct(bad, case, []) or {}).get("evidence"), "vertical-grid")

    def test_socket_frame_can_be_drawn_as_separate_lines(self):
        pads = [land(x, 2.54 * y, 2.4, 1.6, 0.8, str(3 * i + y + 1)) for i, x in enumerate((0, 7.62)) for y in range(3)]
        part = component("Lab:DIP-6_W7.62mm_Socket_LongPads", pads, "J1")
        chip = frame(0.64, -1.27, 6.98, 6.35)
        fit = reconstruct(part, [*frame(-1.27, -1.33, 8.89, 6.41), *chip], [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("socket", 10.16, 7.74))
        self.assertNotEqual((reconstruct(part, chip, []) or {}).get("evidence"), "vertical-grid")

    def test_silk_can_confirm_but_cannot_replace_a_leaded_package(self):
        pads = [land(x, y) for x in (-2.4, 2.4) for y in range(-1, 2)]
        part = component("Lab:MSOP-6_3x4x1mm", pads)
        outline = frame(-1.5, -2, 1.5, 2)
        fit = reconstruct(part, [], [], outline)
        self.assertEqual((fit["width"], fit["height"], fit["axis"]), (3, 4, 0))
        for bad in (outline[:-1], frame(-2.6, -2, 2.6, 2), frame(-1.5, -2, 1, 2)):
            self.assertNotEqual(reconstruct(part, [], [], bad), fit)
        self.assertNotEqual(reconstruct(dict(part, package="other"), [], [], outline), fit)

    def test_crossed_drawing_and_bevel_leave_the_inner_moulded_body(self):
        pads = [land(x, y) for x in (-1.1, 1.1) for y in (-0.6, 0, 0.6)]
        part = component("Lab:SOT-6", pads)
        body = points((-0.8, -1), (0.8, -1), (0.8, 0.8), (0.6, 1), (-0.8, 1), (-0.8, -1))
        lines = [[a, b] for a, b in zip(body, body[1:])]
        extra = [points((-1.4, -1), (1.4, 1)), points((-1.4, 1), (1.4, -1))]
        fit = reconstruct(part, [*lines, *extra], [])
        self.assertEqual((fit["width"], fit["height"]), (1.6, 2))
        self.assertNotEqual(reconstruct(part, [*lines[1:], *extra], []), fit)

    def test_crossed_strokes_through_four_corners_are_no_moulding(self):
        for corners, body in (
            (((0, 0), (4, 0), (4, 3), (0, 3), (0, 0)), (0, 0, 4, 3)),
            (((0, 0), (4, 3), (4, 0), (0, 3), (0, 0)), None),
            (((0, 0), (4, 0), (4, 2), (3, 3), (0, 3), (0, 0)), (0, 0, 4, 3)),
            (((0, 0), (4, 2), (4, 0), (3, 3), (0, 3), (0, 0)), None),
        ):
            self.assertEqual(moulded_body([points(*corners)]), body)

    def test_rounded_led_name_respects_the_actual_clearance(self):
        pads = [land(x, y) for x in (-1.6, 1.6) for y in (-0.5, 0.5)]
        part = component("Lab:LED-SMD_4P-L3.2-W1.6", pads, "D4")
        fit = reconstruct(part, [], frame(-1.6, -0.79, 1.6, 0.77))
        self.assertEqual((fit["height"], fit["offset"], fit["axis"]), (1.56, -0.01, 0))
        self.assertIsNone(reconstruct(part, [], frame(-1.6, -0.75, 1.6, 0.76)))
        self.assertIsNone(reconstruct(part, [], frame(-1.6, -0.74, 1.6, 0.86)))
        self.assertIsNone(
            reconstruct(dict(part, package="LED-SMD_4P-L3.2-W1.60"), [], frame(-1.6, -0.79, 1.6, 0.77))
        )

    def test_two_row_resistor_array_needs_balanced_matching_elements(self):
        pads = [
            land(x, y, 0.42, 0.8, pin=f"{i}.{j}")
            for i, x in enumerate((0, 0.7, 1.3, 2), 1)
            for j, y in enumerate((-0.6, 0.6), 1)
        ]
        part = component("Networks:R_Array_Convex", pads, "RN3")
        fit = reconstruct(part, [], [])
        self.assertEqual((fit["kind"], fit["axis"], fit["offsetX"]), ("array", 1, 1))
        self.assertAlmostEqual(fit["width"], 2.42)
        for variant in (pads[:-1], [*pads[:-1], land(2.4, 0.6)], [*pads[:-1], dict(pads[-1], number="2.1")]):
            self.assertIsNone(reconstruct(component("R_Array", variant, "RN6"), [], []))
        self.assertIsNone(reconstruct(dict(part, package="SOIC"), [], []))

    def test_radial_can_requires_matching_pitch_diameter_and_silhouette(self):
        pads = [land(x, 2, 1.2, 1.2, 0.75) for x in (-1, 3)]
        part = component("Capacitors:CPOL-RM4mm_8x12mm_PTH", pads, "C4")
        ring = [circle(1, 2, 4.07)]
        fit = reconstruct(part, [], [], ring)
        self.assertEqual((fit["kind"], fit["width"], fit["height"], fit["depth"]), ("through", 8, 8, 12))
        self.assertEqual((fit["offsetX"], fit["offset"]), (1, 2))
        stroke = [ring[0] + circle(1, 2, 3.8) + ring[0][:1]]
        self.assertEqual(reconstruct(part, [], [], stroke), fit)
        ellipse = [dict(p, y=2 + (p["y"] - 2) * 0.94) for p in ring[0]]
        for modified in ([], [circle(1, 2, 6)], frame(-3, -2, 5, 6), [ellipse]):
            self.assertNotEqual(reconstruct(part, [], [], modified), fit)
        self.assertNotEqual(reconstruct(dict(part, package="CPOL-RM5mm_8x12mm_PTH"), [], [], ring), fit)

    def test_chamfered_choke_requires_the_opposed_terminal_recesses(self):
        pads = [land(x, 0, 2, 2) for x in (-4, 4)]
        part = component("Vendor:Magnetics", pads, "L5", "22uH")
        loop = points(
            (-5, -2),
            (-3, -4),
            (3, -4),
            (5, -2),
            (5, -1.2),
            (2.8, -1.2),
            (2.8, 1.2),
            (5, 1.2),
            (5, 2),
            (3, 4),
            (-3, 4),
            (-5, 2),
            (-5, 1.2),
            (-2.8, 1.2),
            (-2.8, -1.2),
            (-5, -1.2),
            (-5, -2),
        )
        fit = reconstruct(part, [], [], [loop])
        self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("inductor", 10, 8))
        upright = reconstruct(turned(part), [], [], sideways([loop]))
        self.assertEqual(
            (upright["axis"], upright["width"], upright["height"], upright["depth"]), (1, 8, 10, fit["depth"])
        )
        for bad in ([loop[:-1]], frame(-5, -4, 5, 4)):
            self.assertIsNone(reconstruct(turned(part), [], [], sideways(bad)))
            self.assertIsNone(reconstruct(part, [], [], bad))
        self.assertIsNone(reconstruct(dict(part, value="NC"), [], [], [loop]))

    def test_contact_blades_need_closed_overlapping_arms_and_tip_drawing(self):
        part = component("Mechanics:Spring_Contact", [], "J12")
        blades = [
            points((0, 0), (4, 0), (4, 1), (0, 1), (0, 0)),
            points((3, 1.1), (8, 1.1), (8, 2), (3, 2), (3, 1.1)),
        ]
        tip = circle(7.5, 1.55, 0.4)
        fit = reconstruct(part, [*blades, tip], [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("contact", 8, 2))
        self.assertIsNone(reconstruct(part, blades, []))
        self.assertIsNone(reconstruct(part, [*blades, circle(20, 1.55, 0.4)], []))
        self.assertIsNone(reconstruct(dict(part, package="Artwork"), [*blades, tip], []))

    def test_vertical_header_needs_a_regular_grid_that_no_drawing_contradicts(self):
        for count in (1, 2):
            pads = [
                land(x, y, 1, 1, 0.6, str(i + 1))
                for i, (x, y) in enumerate((x, y) for x in (0, 2)[:count] for y in (1, 3, 5))
            ]
            part = component(f"Connector:PinHeader_{count}x03_P2.00mm_Vertical", pads, "CN5")
            fab = frame(-1, 0, 2 * count - 1, 6)
            fit = reconstruct(part, fab, [])
            self.assertEqual((fit["kind"], fit["pitch"], fit["axis"]), ("header", 2, 0))
            self.assertEqual(reconstruct(part, fab[:-1], []), fit)
            self.assertEqual(reconstruct(part, [], frame(-1.5, -0.5, 2 * count - 0.5, 6.5)), fit)
            for court in ([], frame(-0.5, -0.5, 2 * count - 1.5, 6.5), frame(-1.5, 0.5, 2 * count - 0.5, 5.5)):
                self.assertIsNone(reconstruct(part, [], court), "no room is reserved for a housing")
            for bad in ([], fab[:1], frame(-2, -2, 6, 9), frame(-1, 0, 2 * count - 1, 8)):
                self.assertIsNone(reconstruct(part, bad, []))
            self.assertIsNone(reconstruct(dict(part, pads=part["pads"][:-1]), fab, []))
            self.assertIsNone(reconstruct(dict(part, mounted=False), fab, []))
        smd = [
            land(x, y, 1.8, 0.5, pin=str(i + 1))
            for i, (x, y) in enumerate((x, y) for x in (-2.4, 2.4) for y in (-2, 0, 2))
        ]
        part = component("Connector:PinHeader_2x03_P2.00mm_Vertical_SMD", smd, "X6")
        self.assertEqual(reconstruct(part, frame(-2, -3, 2, 3), [])["kind"], "header")
        self.assertNotEqual((reconstruct(part, frame(-2, -2, 2, 2), []) or {}).get("kind"), "header")

    def test_older_header_names_state_the_same_grid(self):
        row = [land(0, 2.54 * i, 1.7, 1.7, 1, str(i + 1)) for i in range(3)]
        court = frame(-1.8, -1.8, 1.8, 6.9)
        for name, kind in (
            ("Pin_Headers:Pin_Header_Straight_1x03", "header"),
            ("Lab:Pin_Header_Straight_1x03_Pitch2.54mm", "header"),
            ("Lab:PinHeader_1x03_P2.54mm_Vertical-NoSilk", "header"),
            ("Socket_Strips:Socket_Strip_Straight_1x03_Pitch2.54mm", "socket"),
        ):
            for ref in ("J1", "JP1"):
                fit = reconstruct(component(name, row, ref), [], court)
                self.assertIsNotNone(fit, (name, ref))
                self.assertEqual((fit["kind"], fit["width"], fit["height"], fit["offset"]), (kind, 2.54, 7.62, 2.54))
        for name in (
            "Lab:Pin_Header_Angled_1x03", "Lab:Pin_Header_Straight_1x04", "Lab:Pin_Header_Straight_1x03_Pitch2.00mm",
            "Lab:Pin_Header_1x03", "Lab:Pin_Header_Straight_1x03_SolderJumper",
        ):  # fmt: skip
            self.assertIsNone(reconstruct(component(name, row, "JP1"), [], court), name)
        for name in ("Lab:PinHeader_1x03_P2.54mm_VerticalX", "Lab:Pin_Header_Straight_1x03X"):
            self.assertIsNone(reconstruct(component(name, row, "J1"), [], court), name)
        flat = [dict(p, drill=0) for p in row]
        self.assertIsNone(reconstruct(component("Lab:Pin_Header_Straight_1x03", flat, "JP1"), [], court))

    def test_header_name_that_ends_in_bare_holes_gets_no_body(self):
        row = [land(0, 2.54 * i, 1.7, 1.7, 1, str(i + 1)) for i in range(3)]
        flat = [land(1.65 * (-1) ** i, 2.54 * i, 2.5, 1, pin=str(i + 1)) for i in range(3)]
        fab, court = frame(-1.27, -1.27, 1.27, 6.35), frame(-2.5, -1.8, 2.5, 6.9)
        away = [*frame(1.5, -1.27, 4.04, 6.35), *[points((0, 2.54 * i), (1.5, 2.54 * i)) for i in range(3)]]
        straight, bent = "PinHeader_1x03_P2.54mm_Vertical", "PinHeader_1x03_P2.54mm_Horizontal"
        older, sockets = "Pin_Header_Straight_1x03_Pitch2.54mm", "PinSocket_1x03_P2.54mm_Vertical"
        cases = [(straight, row, fab), (straight, row, []), (older, row, fab), (older, row, []), (sockets, row, fab)]
        cases += [(straight, flat, fab), (bent, row, away)]
        measured = ("_Holes1.0mm", "_Holes_1.2mm", "_Pads_2.0mm", "_Pads_Oval", "-Pads-1.7x2mm")
        for name, pads, drawing in cases:
            for ref in ("J1", "U1", "JP1"):
                for end in ("", "_LongPads", "_Long_Pads", "-NoSilk", "_Barefoot", *measured):
                    part = component(f"Lab:{name}{end}", pads, ref)
                    self.assertIsNotNone(reconstruct(part, drawing, court if not drawing else []), (name, end))
                for end in (
                    "_HolesOnly", "_Holes", "_Holes_Only", "_Bare", "_NoHeader", "_No_Header", "_Pads", "_PadsOnly",
                    "-holes", "_SMD_BarePads", "_D1.0mm_HolesOnly_v2",
                ):  # fmt: skip
                    part = component(f"Lab:{name}{end}", pads, ref)
                    self.assertIsNone(reconstruct(part, drawing, court if not drawing else []), (name, end, ref))
        self.assertIsNotNone(reconstruct(component(f"Bare_Holes:{straight}", row, "J1"), fab, []))

    def test_shrouded_header_has_a_second_wall_outside_the_pin_grid(self):
        pads = [
            land(x, y, 0.8, 3, pin=str(i + 1))
            for i, (x, y) in enumerate((x, y) for x in (-2, 0, 2) for y in (-2.5, 2.5))
        ]
        part = component("Connectors:Box", pads, "CN5")
        outside, inside = frame(-6, -3.5, 6, 3.5), frame(-5, -2.5, 5, 2.5)
        fit = reconstruct(part, [*outside, *inside], [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("header", 12, 7))
        for bad in (outside, inside, [*outside, *frame(-3, -1, 3, 1)]):
            self.assertNotEqual((reconstruct(part, bad, []) or {}).get("kind"), "header")

    def test_horizontal_socket_extent_needs_one_matching_lip_per_land(self):
        pads = [land(x, 0, 1.6, 5, pin=str(i)) for i, x in enumerate((-2, 0, 2), 1)]
        part = component("Lab:PinSocket_1x03_Horizontal", pads, "CN6")
        body = frame(-3, -1.7, 3, 1.7)
        lips = [points((x - 0.6, 1.75), (x - 0.6, 2.3), (x + 0.6, 2.3), (x + 0.6, 1.75)) for x in (-2, 0, 2)]
        fit = reconstruct(part, body + lips, [])
        self.assertEqual((fit["height"], fit["opening"], fit["pitch"]), (4, 1, 2))
        self.assertEqual(reconstruct(part, body + lips[:-1], [])["height"], 3.4)

    def test_shallow_card_socket_ignores_the_inserted_card(self):
        signals = [land(x, 2.5, 0.4, 1, pin=str(i + 1)) for i, x in enumerate(range(-3, 4))]
        clips = [land(x, y, 1, 0.8, pin="SH") for x in (-4.2, 4.2) for y in (-2, 1)]
        part = component("Connectors:MicroSD", signals + clips, "CN6")
        shell = frame(-4.5, -2.5, 4.5, 3) + [points((-4.5, 2), (4.5, 2))]
        card = frame(-4, -2, 4, 12)
        fit = reconstruct(part, shell + card, [])
        self.assertEqual((fit["kind"], fit["height"], fit["opening"]), ("socket", 4.5, 1))
        for bad in (card, shell[1:] + card, shell[:-1] + card):
            self.assertIsNone(reconstruct(part, bad, []))
        self.assertIsNone(reconstruct(dict(part, pads=part["pads"][:-1]), shell, []))

    def test_type_a_shell_needs_both_tab_spacings_and_the_complete_signal_row(self):
        pads = [land(0.25 + 0.5 * i, 1, 0.3, 1.8, pin=str(i + 10)) for i in range(-9, 10)]
        tabs = [land(x, y, 1.8, 1.8, 1.3, "SH") for y, w in ((0, 7.25), (-4.9, 7.85)) for x in (-w, w)]
        part = component("Lab:HDMI_Type_A", tabs + pads, "CN5")
        fit = reconstruct(part, [], [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"], fit["opening"]), ("socket", 15, 9.5, -1))
        for bad in (
            dict(part, package="Other"),
            dict(part, pads=part["pads"][:-1]),
            dict(part, pads=[*part["pads"][:3], land(8, -4.9, 1, 1, 0.4, "SH"), *part["pads"][4:]]),
        ):
            self.assertNotEqual(reconstruct(bad, [], []), fit)

    def test_alternate_module_lands_need_a_matching_variant_and_net_agreement(self):
        sides = [
            land(x, -5.26 + 1.27 * i, 1.7, 0.9, pin=str(base + step * i))
            for x, base, step in [(-8.75, 1, 1), (8.75, 38, -1)]
            for i in range(14)
        ]
        bottom = [land(-5.715 + 1.27 * i, 12.5, 0.9, 1.7, pin=str(15 + i)) for i in range(10)]
        thermal = [land(0, 0, 4, 4, pin="39"), land(0, 0, 1, 1, 0.5, "39")]
        extra = [
            land(x, -5.26 + 1.27 * i, 1.7, 0.9, pin=str(base + step * i))
            for x, base, step in [(-8.75, 1, 1), (8.75, 38, -1)]
            for i in range(14, 19)
        ]
        part = component("RF:Module_Dual", sides + bottom + thermal + extra, "RF7", "ESP32-WROOM-32E-N8")
        fit = reconstruct(part, [], [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"]), ("module", 18, 25.5))
        self.assertEqual(set(fit["solderIds"]), {str(i) for i in range(39)})
        side = reconstruct(turned(part), [], [])
        self.assertEqual(
            (side["axis"], side["width"], side["height"], side["offsetX"]), (0, 25.5, 18, fit["offset"])
        )
        self.assertEqual(side["solderIds"], fit["solderIds"])
        self.assertEqual(reconstruct(dict(part, pads=part["pads"][:40]), [], [])["kind"], "module")
        altered = [*part["pads"][:-1], dict(part["pads"][-1], net="other")]
        for bad in (
            dict(part, value=""),
            dict(part, value="ESP32-WROOM-32UE"),
            dict(part, pads=altered),
            dict(part, pads=part["pads"][1:]),
        ):
            self.assertNotEqual((reconstruct(bad, [], []) or {}).get("kind"), "module")
            self.assertNotEqual((reconstruct(turned(bad), [], []) or {}).get("kind"), "module")

    def test_straddle_plug_needs_a_keyed_board_edge_and_two_distinct_faces(self):
        from connectors import straddle_plug

        front = [land((i - 6.5) * 0.5, 0, 0.38, 1, pin=f"A{i}") for i in range(1, 13)]
        back = [land((6.5 - i) * 0.5, 0, 0.38, 1, pin=f"B{i}") for i in range(1, 13) if i not in (6, 7)]
        front.append(land(-3.42, 0.84, 0.7, 1.15, pin="S1"))
        back.append(land(3.42, 0.84, 0.7, 1.15, pin="S1"))
        p = component("Lab:USB_C_Plug_Edge", front, "CN1")
        q = component("Lab:USB_C_Plug_Edge", back, "CN1")

        def edge(x, y):
            return y >= (-1 if abs(x) <= 3 else 0)

        fit = straddle_plug(p, q, 0.8, edge)
        self.assertEqual((fit["kind"], fit["width"], fit["depth"]), ("plug", 8.25, 2.4))
        across = straddle_plug(turned(p), turned(q), 0.8, lambda x, y: edge(y, x))
        self.assertEqual(
            (across["axis"], across["width"], across["height"], across["offsetX"]),
            (0, 7.7, 8.25, fit["offset"]),
        )
        self.assertIsNone(straddle_plug(turned(p), turned(q), 0.8, edge))
        for mate, thickness, inside in (
            (p, 0.8, edge),
            (q, 1.6, edge),
            (q, 0.8, lambda x, y: True),
            (dict(q, pads=q["pads"][1:]), 0.8, edge),
        ):
            self.assertIsNone(straddle_plug(p, mate, thickness, inside))
        self.assertIsNone(straddle_plug(dict(p, mounted=False), q, 0.8, edge))

    def test_top_entry_socket_needs_a_matching_plated_row_inside_its_closed_frame(self):
        pads = [land(x, 1, 1.2, 1.2, 0.7, pin=str(i)) for i, x in enumerate((-2, 0, 2), 1)]
        part = component("Connectors:Battery_Vertical", pads, "BT3")
        body = frame(-4, -2, 4, 2)
        fit = reconstruct(part, [], [], body)
        self.assertEqual((fit["kind"], fit["evidence"], fit["pitch"]), ("socket", "top-entry", 2))
        along = reconstruct(turned(part), [], [], sideways(body))
        self.assertEqual((along["axis"], along["width"], along["height"]), (0, 4, 8))
        rectangle = [points((-4, -2), (4, -2), (4, 2), (-4, 2), (-4, -2))]
        self.assertEqual(reconstruct(part, [], [], rectangle), fit)
        crossed = [points((-4, -2), (4, 2), (-4, 2), (4, -2), (-4, -2))]
        for invalid in (crossed, body[:1] * 2 + body[2:3] * 2):
            self.assertIsNone(reconstruct(part, [], [], invalid))
        self.assertIsNone(reconstruct(turned(part), [], [], [rectangle[0][:-1]]))
        self.assertIsNone(reconstruct(turned(part), [], [], body))
        self.assertIsNone(reconstruct(part, [], [], body[:-1]))
        self.assertIsNone(reconstruct(dict(part, package="Connector:Test"), [], [], body))
        self.assertIsNone(reconstruct(part, [], [], frame(-2, -2, 4, 2)))

    def test_modular_jack_requires_staggered_banks_inside_a_deep_shell(self):
        pads = [land((i - 4.5) * 1.27, -8 + (i % 2) * 2.54, 1.5, 1.5, 0.9, str(i + 1)) for i in range(10)]
        clips = [land(x, -2, 1.8, 2, 1, "SH") for x in (-7.8, 7.8)]
        part = component("Connector:RJ45_Magjack", pads + clips, "CN1")
        fab = frame(-8, -10.65, 8, 10.65)
        fit = reconstruct(part, fab, [])
        self.assertEqual((fit["kind"], fit["evidence"], fit["depth"]), ("socket", "modular-jack", 13.3))
        for bad in (dict(part, package="Connector:Mini"), dict(part, pads=part["pads"][1:])):
            self.assertNotEqual((reconstruct(bad, fab, []) or {}).get("evidence"), "modular-jack")

    def test_modular_jack_contacts_keep_to_two_rows(self):
        clips = [land(x, 0.89, 2, 2, 1.3, "SH") for x in (-8.13, 8.13)]
        for rows, evidence in (((0, 1.78) * 4, "modular-jack"), ((0, 1.78, 3.56, 1.78, 0, 1.78, 0, 1.78), None)):
            pads = [land((i - 3.5) * 1.27, y, 1.4, 1.4, 0.8, str(i + 1)) for i, y in enumerate(rows)]
            fit = reconstruct(component("Connector:RJ45_Lab", pads + clips, "J6"), frame(-8.25, -8, 8.25, 7.75), [])
            self.assertEqual((fit or {}).get("evidence"), evidence)

    def test_compact_type_c_receptacle_needs_keyed_courtyard_and_symmetric_anchors(self):
        pads = [
            land(x, -7.65, 0.3, 1.4, pin=str(i + 1))
            for i, x in enumerate(
                (-3.2, -2.45, -1.75, -1.25, -0.75, -0.25, 0.25, 0.75, 1.25, 1.75, 2.45, 3.2)
            )
        ]
        tabs = [
            dict(land(x, y, 1, 1.7, 0.6, "13"), slot=True) for x in (-4.325, 4.325) for y in (-6.78, -2.6)
        ]
        part = component("Lab:Type-C-Horizontal", pads + tabs, "X5")
        court = [
            points(
                (-4.5, 0),
                (-4.5, -7.5),
                (-3.75, -7.5),
                (-3.75, -8.5),
                (3.75, -8.5),
                (3.75, -7.5),
                (4.5, -7.5),
                (4.5, 0),
                (-4.5, 0),
            )
        ]
        fit = reconstruct(part, [], court)
        self.assertEqual(
            (fit["kind"], fit["evidence"], fit["width"], fit["height"]),
            ("socket", "type-c-shell", 8.94, 7.35),
        )
        same_side = [dict(p, x=0.27) if p["x"] == -0.25 else p for p in part["pads"]]
        for bad in (
            dict(part, package="Lab:Power"),
            dict(part, pads=part["pads"][:-1]),
            dict(part, pads=same_side),
        ):
            self.assertNotEqual((reconstruct(bad, [], court) or {}).get("evidence"), "type-c-shell")
        self.assertNotEqual((reconstruct(part, [], []) or {}).get("evidence"), "type-c-shell")

    def test_octagonal_switch_requires_nested_frames_and_centered_plunger(self):
        def bevel(r):
            points8 = points((-r, -1), (-1, -r), (1, -r), (r, -1), (r, 1), (1, r), (-1, r), (-r, 1), (-r, -1))
            return [[a, b] for a, b in zip(points8, points8[1:])]

        pads = [land(x, y, 1.3, 1) for x in (-3, 3) for y in (-1.6, 1.6)]
        part = component("Lab:SW_Push", pads, "S6")
        strokes = bevel(2.5) + bevel(1.7)
        actuator = circle(0, 0, 0.8)
        fit = reconstruct(part, [*strokes, actuator], [])
        self.assertEqual((fit["kind"], fit["width"], fit["axis"]), ("switch", 5, 0))
        leads = [points((2.3, 1.3), (3.1, 1.3), (3.1, 1.9), (2.3, 1.9))]
        self.assertEqual(reconstruct(part, [*strokes, actuator, *leads], []), fit)
        for bad in (strokes, [*strokes[1:], actuator], [*strokes, circle(1, 1, 0.6)]):
            self.assertNotEqual((reconstruct(part, bad, []) or {}).get("kind"), "switch")

    def test_one_model_name_tells_a_socket_from_a_header_on_the_same_drilled_grid(self):
        from headers import shown_by_model

        def drawn(kind, count=1):
            pads = [land(2.54 * i, 2.54 * j, 1.7, 1.7, 1, f"{i}{j}") for i in range(count) for j in range(3)]
            part = component(f"Lab:Pin{kind}_{count}x03_P2.54mm_Vertical", pads, "J1")
            return part, reconstruct(part, frame(-1.27, -1.27, 2.54 * count - 1.27, 6.35), [])

        for count in (1, 2):
            header, socket = drawn("Header", count), drawn("Socket", count)
            self.assertEqual((header[1]["kind"], socket[1]["kind"]), ("header", "socket"))
            for folder in ("", "${KICAD_3DMODEL_DIR}/Any.3dshapes/", "C:\\models\\", "/pinheader_9x99/../"):
                for tail in (".step", ".wrl", ".STP", ".step.gz"):
                    for (part, case), other, kind in ((header, socket, "Socket"), (socket, header, "Header")):
                        name = f"{folder}Pin{kind}_{count}x03_P2.54mm_Vertical{tail}"
                        self.assertEqual(shown_by_model(case, part, [name]), other[1], name)
        part, case = drawn("Header")
        old = ["Socket_Strip_Straight_1x03_Pitch2.54mm.wrl"]
        self.assertEqual(shown_by_model(case, part, old)["kind"], "socket")
        good = "PinSocket_1x03_P2.54mm_Vertical.step"
        for models in (
            [],
            [good, good],
            [good, "Jumper.step"],
            ["PinSocket_1x03_P2.00mm_Vertical.step"],
            ["PinSocket_1x04_P2.54mm_Vertical.step"],
            ["PinSocket_2x03_P2.54mm_Vertical.step"],
            ["PinSocket_1x03_P2.54mm_Horizontal.step"],
            ["PinSocket_1x03_P2.54mm_Vertical_SMD.step"],
            ["PinSocket_1x03_P2.54mm_Vertical_no_header.step"],
            ["My_PinSocket_1x03_P2.54mm_Vertical.step"],
            [good + ".exe"],
            [good + "\n"],
            [good + "/"],
            [good + "/other.step"],
            ["PinSocket_1x03_P2.54mm_Vertical"],
            ["$(PinSocket_1x03_P2.54mm_Vertical).step"],
            ["PinSocket_1x03_P" + "2" * 100000 + "mm_Vertical.step"],
            ["PinSocket_1x03_P2.54" + "0" * 100 + "mm_Vertical.step"],
            ["PinSocket_1x03_P2.54mm_Vertical" + ".step" * 100000],
            ["/" * 100000],
            [""],
        ):
            self.assertEqual(shown_by_model(case, part, models), case, [m[:60] for m in models])
        self.assertIsNone(shown_by_model(None, part, [good]), "a model name never adds a case")
        plain = dict(kind="through", evidence="drilled-fab", width=2.54, height=7.62)
        self.assertEqual(shown_by_model(plain, part, [good]), plain, "the pins did not confirm a grid")
        self.assertEqual(shown_by_model(case, dict(part, package="Lab:Strip"), [good]), case)
        surface = dict(part, pads=[dict(p, drill=0) for p in part["pads"]])
        self.assertEqual(shown_by_model(case, surface, [good]), case)

    def test_alternate_terminals_require_one_paste_pair_and_one_consistent_hint(self):
        from reconstruct import opposite_pair

        holes = [land(0, y, 1.4, 1.4, 0.8, pin=str(i)) for i, y in enumerate((-3.5, 3.5), 1)]
        smd = [land(0, y, 1.1, 1.4, pin=str(i)) for i, y in enumerate((-1.5, 1.5), 1)]
        owner = component("Lab:Diode_Combination", holes, "D7")
        mate = component("Lab:Diode_Combination", holes + smd, "D7")
        hint = ["${KICAD_3DMODEL_DIR}/Diode_SMD.3dshapes/D_SOD-123.wrl"]
        fit = opposite_pair(owner, mate, hint, ["1", "2"])
        self.assertEqual((fit["kind"], fit["axis"], fit["solderIds"]), ("chip", 1, ["2", "3"]))
        for bad in ([], ["1"], ["1", "1"]):
            self.assertIsNone(opposite_pair(owner, mate, hint, bad))
        for bad in ([], ["SOD-323.step"], [*hint, "other.step"], ["D_SOD-123.wrl.exe"]):
            self.assertIsNone(opposite_pair(owner, mate, bad, ["1", "2"]))
        conflict = [*mate["pads"][:-1], dict(mate["pads"][-1], net="other")]
        self.assertIsNone(opposite_pair(owner, dict(mate, pads=conflict), hint, ["1", "2"]))
        self.assertIsNone(opposite_pair(dict(owner, mounted=False), mate, hint, ["1", "2"]))

    def test_lead_rows_are_independent_of_kicad_drawing_encoding(self):
        loops = frame(-2, -2, 2, 2)
        poly = [edge[0] for edge in loops] + [loops[0][0]]
        pads = [
            land(x, y, pin=str(i))
            for i, (x, y) in enumerate([(x, y) for x in (-2.45, 2.45) for y in (-1, 0, 1)], 1)
        ]
        ends = [
            land(x, y, 0.32, 0.8, pin=str(i))
            for i, (x, y) in enumerate([(x, y) for x in (-1, 0, 1) for y in (-2.45, 2.45)], 7)
        ]
        land_ep = land(0, 0, 2.2, 2.2, pin="EP")
        for family, bank in (("TSSOP", pads), ("LQFP", pads + ends)):
            control = component(family, bank)
            basic = reconstruct(control, loops, [])
            self.assertEqual(basic["kind"], "chip")
            for drawing in (loops, [poly], [list(reversed(poly))]):
                self.assertEqual(reconstruct(control, drawing, []), basic)
                fitted = reconstruct(component(family, bank + [land_ep]), drawing, [])
                self.assertEqual(fitted["kind"], "chip")
                self.assertEqual(fitted["evidence"], basic["evidence"])
                self.assertEqual(fitted["thermalId"], str(len(bank)))
                for bad in [
                    dict(land_ep, number="1"),
                    land(0, 0, 0.2, 0.3, pin="EP"),
                    land(0, 0, 5, 5, pin="EP"),
                ]:
                    alternative = reconstruct(component(family, bank + [bad]), drawing, [])
                    self.assertNotEqual((alternative or {}).get("kind"), "chip")

    def test_symbol_strokes_inside_a_diode_do_not_replace_its_outline(self):
        pads = [land(x, 0, 1.1, 0.9, pin=str(i)) for i, x in enumerate((-1.4, 1.4), 1)]
        diode = component("Diode_SMD:D_SOD-Lab", pads, "D8")
        symbol = [points((-0.2, 0), (0.1, 0.2), (0.1, -0.2), (-0.2, 0)), points((-0.4, 0), (0.4, 0))]
        case = frame(-1.25, -0.6, 1.25, 0.6)
        fitted = reconstruct(diode, case + symbol, [])
        self.assertEqual((fitted["kind"], fitted["width"], fitted["height"]), ("chip", 2.5, 1.2))
        self.assertIsNone(reconstruct(diode, case[1:] + symbol, []))
        self.assertIsNone(reconstruct(diode, frame(-1, -0.6, -0.5, 0.6) + symbol, []))

    def test_plcc_and_square_array_terminals_follow_the_fabrication_frame(self):
        for count in (2, 3, 5):
            pads = [
                land(x, i, 0.9, 0.9, pin=str(k + 1))
                for k, (x, i) in enumerate((x, i) for x in (-1.6, 1.6) for i in range(count))
            ]
            box = frame(-1.7, -0.5, 1.7, count - 0.5)
            for name, kind, ref in (("R_Array", "array", "RN1"), ("LED_RGB_PLCC", "led", "D6")):
                part = component(name, pads, ref)
                fit = reconstruct(part, box, [])
                self.assertEqual((fit["kind"], fit["width"], fit["axis"]), (kind, 3.4, 0))
                partial = reconstruct(dict(part, pads=part["pads"][:-1]), box, [])
                self.assertNotEqual((partial or {}).get("kind"), kind)

    def test_standard_radial_package_uses_the_circle_instead_of_the_polarity_mark(self):
        pads = [land(x, 0, 1.5, 1.5, 0.8, pin=str(i)) for i, x in enumerate((0, 3.5), 1)]
        part = component("Local:CP_Radial_D8.0mm_P3.50mm", pads, "C4")
        mark = [points((5, -0.4), (5, 0.4)), points((4.6, 0), (5.4, 0))]
        fit = reconstruct(part, [*mark, circle(1.75, 0, 4.05)], [])
        self.assertEqual((fit["evidence"], fit["height"], fit["offsetX"]), ("radial-can", 8, 1.75))
        for bad in (mark, [*mark, circle(1.75, 0, 3.6)]):
            self.assertNotEqual((reconstruct(part, bad, []) or {}).get("evidence"), "radial-can")

    def test_drawn_radio_module_accepts_other_pitches_but_not_ambiguous_pin_banks(self):
        pads = [
            land(x, y, 1.3, 0.7, pin=str(i))
            for i, (x, y) in enumerate([(x, y) for x in (-5.8, 5.8) for y in range(-2, 4)], 1)
        ]
        part = component("RF_Module:Lab", pads, "RF7", "local-radio")
        case = frame(-6, -7, 6, 5) + [points((-6, -3), (6, -3))]
        fit = reconstruct(part, case, [])
        self.assertEqual((fit["kind"], fit["width"], fit["height"], fit["antenna"]), ("module", 12, 12, 4))
        side = reconstruct(turned(part), sideways(case), [])
        self.assertEqual((side["axis"], side["antenna"], side["offsetX"], side["opening"]), (0, 4, -1, 1))
        self.assertNotEqual((reconstruct(turned(part), case, []) or {}).get("kind"), "module")
        for bad in (
            dict(part, package="Other"),
            dict(part, pads=part["pads"][:-1]),
            dict(part, pads=part["pads"] + [part["pads"][0]]),
        ):
            self.assertNotEqual((reconstruct(bad, case, []) or {}).get("kind"), "module")
        self.assertNotEqual((reconstruct(part, case[:2], []) or {}).get("kind"), "module")

    def test_staggered_single_row_and_wide_drilled_headers_use_drawn_walls(self):
        holes = [
            land(x, y, 1, 1, 0.6, str(i + 1))
            for i, (x, y) in enumerate((x, y) for x in (-0.6, 0.6) for y in (-1.2, 0, 1.2))
        ]
        smd = [
            land(x, y, 2, 0.6, pin=str(i + 1))
            for i, (x, y) in enumerate(((-1.3, -1.2), (1.3, 0), (-1.3, 1.2)))
        ]
        for prefix, kind in [("PinHeader", "header"), ("PinSocket", "socket")]:
            for count, pads, width in [(1, smd, 2.0), (2, holes, 3.3)]:
                part = component(f"{prefix}_{count}x03_P1.20mm_Vertical", pads, "J4")
                fab = frame(-width / 2, -1.8, width / 2, 1.8)
                fit = reconstruct(part, fab, [])
                self.assertEqual((fit["kind"], fit["width"], fit["rows"]), (kind, width, count))
                self.assertNotEqual(
                    (reconstruct(part, frame(-1, -2, 2, 2), []) or {}).get("evidence"), "vertical-grid"
                )
        one = component("PinHeader_1x03_P1.20mm_Vertical", smd, "J1")
        skewed = [one["pads"][0], dict(one["pads"][1], x=-1.3), one["pads"][2]]
        self.assertIsNone(reconstruct(dict(one, pads=skewed), frame(-1, -1.8, 1, 1.8), []))

    def test_single_horizontal_headers_require_the_drawn_offset_case(self):
        pads = [land(0, y, 1.4, 1.4, 0.8, pin=str(i)) for i, y in enumerate((0, 2, 4), 1)]
        for kind in ("PinHeader", "PinSocket"):
            part = component(kind + "_1x03_P2.00mm_Horizontal", pads, "J7")
            self.assertEqual(reconstruct(part, frame(2, -1, 5, 5), [])["evidence"], "bent-rows")
            self.assertIsNone(reconstruct(part, frame(-1, -1, 1, 5), []))
            for size in ("1x04_P2.00mm", "2x03_P2.00mm", "1x03_P2.54mm"):
                other = dict(part, package=f"{kind}_{size}_Horizontal")
                self.assertIsNone(reconstruct(other, frame(2, -1, 5, 5), []))

    def test_boxed_wire_connector_needs_a_drawn_case_and_matching_pitch(self):
        pads = [land(x, 0, 1.5, 1.5, 0.9, pin=str(i)) for i, x in enumerate((0, 2, 4), 1)]
        for orientation, end in (("Vertical", 2.5), ("Horizontal", 8)):
            part = component(f"JST_Wire_1x03_P2.00mm_{orientation}", pads, "J4")
            fab = frame(-2, -2, 6, end)
            fit = reconstruct(part, fab, [])
            self.assertEqual((fit["kind"], fit["pitch"]), ("socket", 2))
            self.assertIsNone(reconstruct(dict(part, pads=part["pads"][:2]), fab, []))
            self.assertIsNone(reconstruct(part, fab[:-2], []))

    def test_press_switch_separates_actuator_and_four_projecting_fillets(self):
        pads = [land(x, y, 1, 0.6, pin=str(i)) for i, y in enumerate((-1, 1), 1) for x in (-3, 3)]
        part = component("Lab:SW_Push", pads, "S2")
        body = frame(-2, -2, 2, 2)
        fit = reconstruct(part, body + [circle(0, 0, 0.7)], [])
        self.assertEqual((fit["kind"], fit["actuator"]), ("switch", 0.7))
        for bad in (body, body + [circle(1, 1, 0.5)]):
            self.assertNotEqual((reconstruct(part, bad, []) or {}).get("evidence"), "tactile-frame")

    def test_card_edges_require_eight_signals_and_a_consistent_shell(self):
        bank = [land(1.1 * x, 4, 0.65, 1.3, pin=str(i)) for i, x in enumerate(range(-4, 4), 1)]
        clips = [land(x, y, 1, 0.8, pin="SH") for x in (-6.6, 6.6) for y in (-4, 4)]
        part = component("Local:microSD_HC", bank + clips, "J2")
        slot = frame(-6.5, -6, 6.5, 6)
        projection = [points((-5, 6), (-5, 11), (5, 11), (5, 6))]
        fit = reconstruct(part, slot + projection, [])
        self.assertEqual((fit["width"], fit["height"], fit["opening"]), (13, 12, 1))
        for bad in (slot[:-2], projection):
            self.assertIsNone(reconstruct(part, bad, []))
        self.assertIsNone(reconstruct(dict(part, pads=part["pads"][1:]), slot, []))

    def test_shield_with_a_tail_row_just_beyond_fab_needs_copper_overlap(self):
        pads = [land(x, -2.25, 0.4, 1, pin=str(i)) for i, x in enumerate((-1, -0.5, 0, 0.5, 1), 1)]
        anchors = [land(x, y, 1, 1, 0.5, "SH") for x in (-3, 3) for y in (-1, 1)]
        part = component("Lab:USB_Micro-B", pads + anchors, "J2")
        box = frame(-3.2, -2, 3.2, 3)
        fit = reconstruct(part, box, [])
        self.assertEqual((fit["kind"], fit["opening"]), ("socket", 1))
        self.assertIsNone(reconstruct(part, frame(-3.2, -1.7, 3.2, 3), []))
        self.assertIsNone(reconstruct(dict(part, pads=part["pads"][:-1]), box, []))

    def test_three_terminal_tab_needs_paired_leads_and_a_distinct_wide_center_land(self):
        pads = [land(-1.85, y, 1, 0.55, pin=str(i)) for i, y in enumerate((-1.4, 1.4), 1)]
        part = component("Lab:SOT-89", pads + [land(-1.8, 0, 4, 0.95, pin="3")], "Q7")
        case = frame(-1.25, -2, 1.25, 2)
        fit = reconstruct(part, case, [])
        self.assertEqual((fit["kind"], fit["evidence"]), ("chip", "power-tab"))
        small = component("Lab:SOT-89", pads + [land(-1.8, 0, 1, 0.5, pin="3")], "Q7")
        self.assertNotEqual((reconstruct(small, case, []) or {}).get("kind"), "chip")

    def test_heat_tab_shows_past_the_far_wall_of_its_case(self):
        pins = [land(-5.04, y, 2.2, 1.2, pin=str(i)) for i, y in ((1, -2.28), (3, 2.28))]
        tab = land(1.26, 0, 6.4, 5.8, pin="2")
        leads = [points((-3.11, y - 0.4), (-5.8, y - 0.4), (-5.8, y + 0.4), (-3.11, y + 0.4)) for y in (-2.28, 2.28)]
        bevel = [points((-3.11, -2.25), (-2.11, -3.25), (3.11, -3.25), (3.11, 3.25), (-3.11, 3.25), (-3.11, -2.25))]
        # One tab starts inside the wall of the case, the other at its corners.
        for low in (2.7, 3.25):
            fab = [*bevel, *leads, points((3.11, -low), (4.11, -low), (4.11, low), (3.11, low))]
            for name, ref in (("Lab:TO-252-2", "U5"), ("Lab:TO-252-2", "VR1"), ("Lab:XR7731", "Q5")):
                part = component(name, [*pins, tab], ref)
                for case, axis in ((part, 0), (turned(part), 1)):
                    fit = reconstruct(case, sideways(fab) if axis else fab, [])
                    self.assertEqual((fit["evidence"], fit["axis"]), ("power-tab", axis), (name, ref, low))
                    self.assertEqual({fit["width"], fit["height"]}, {6.22, 6.5})

        def fine(count):
            return [land(-5.04, (i - (count - 1) / 2) * 0.5, 2.2, 0.3, pin=f"P{i}") for i in range(count)]

        many = reconstruct(component("Lab:TO-252-2", [*fine(11), tab], "U5"), fab, [])
        self.assertEqual(many["evidence"], "power-tab")
        for reason, lands in (
            ("land under the whole case", [*pins, land(0, 0, 6, 5.8, pin="2")]),
            ("leads under the case", [*[dict(p, x=-3.4, outline=land(-3.4, p["y"], 2.2, 1.2)["outline"]) for p in pins], tab]),
            ("narrow tab", [*pins, land(1.26, 0, 6.4, 3, pin="2")]),
            ("tab to one side", [*pins, land(1.26, 1, 6.4, 5.8, pin="2")]),
            ("land from before the case", [*pins, land(0.5, 0, 7.8, 5.8, pin="2")]),
            ("land under the far half only", [*pins, land(2.5, 0, 4, 5.8, pin="2")]),
            ("one lead", [pins[0], tab]),
            ("uneven leads", [pins[0], land(-5.04, 2.28, 2.2, 1, pin="3"), tab]),
            ("staggered leads", [pins[0], land(-5.2, 2.28, 2.2, 1.2, pin="3"), tab]),
            ("leads wider apart than the case", [*[land(-5.04, y, 2.2, 1.2, pin=str(y)) for y in (-3.4, 3.4)], tab]),
            ("too many leads", [*fine(12), tab]),
        ):
            fit = reconstruct(component("Lab:TO-252-2", lands, "U5"), fab, []) or {}
            self.assertNotEqual(fit.get("evidence"), "power-tab", reason)

    def test_leaded_family_name_counts_under_any_designator(self):
        pads = [land(x, y, 1.2, 0.6, pin=str(i)) for i, (x, y) in enumerate([(x, y * 1.27) for x in (-2.8, 2.8) for y in range(4)])]
        for ref in ("U1", "RTC1"):
            self.assertEqual(reconstruct(component("Lab:SO08", pads, ref), [], [])["evidence"], "opposing-rows", ref)
        self.assertIsNone(reconstruct(component("Lab:SOLDER08", pads, "RTC1"), [], []))
        for item in ("SOIC-8_Adapter", "SO08-Clip", "SOP-8_Test_Socket", "SSOP-8_Adaptor_Pads", "SOIC-8_Clips"):
            for ref in ("U1", "J1", "RTC1"):
                for fab in ([], frame(-1.95, -1, 1.95, 4.8)):
                    self.assertIsNone(reconstruct(component(f"Lab:{item}", pads, ref), fab, []), (item, ref))
        for name in ("Lab:SOIC-8_Clipped", "SOIC-8_Adapters:SOIC-8"):
            self.assertEqual(reconstruct(component(name, pads, "U1"), [], [])["evidence"], "opposing-rows", name)

    def test_snap_in_capacitor_uses_a_centered_pair_and_keeps_alternate_drills_distinct(self):
        pads = [land(x, 0, 1, 1, 0.6, pin=str(i + 1)) for i, x in enumerate((-4, 4))]
        part = component("C:CP_Radial_D20.0mm_P8.00mm_SnapIn", pads + [land(0, 4, 1, 1, 0.6, "1")], "C7")
        ring = [circle(0, 0, 10)]
        self.assertEqual(reconstruct(part, ring, [])["evidence"], "radial-can")
        self.assertIsNone(reconstruct(part, [circle(3, 3, 10)], []))

    def test_tantalum_bead_requires_a_matching_body_and_lead_pitch(self):
        pads = [land(x, 0, 1.3, 1.3, 0.8, pin=str(i)) for i, x in enumerate((0, 3), 1)]
        part = component("Lab:CP_Radial_Tantal_D6mm_P3mm", pads, "C6")
        ring = [circle(1.5, 0, 3.04)]
        fit = reconstruct(part, ring, [])
        self.assertEqual((fit["evidence"], fit["width"], fit["offsetX"]), ("radial-bead", 6, 1.5))
        self.assertIsNone(reconstruct(part, [circle(3, 0, 3)], []))
        self.assertIsNone(reconstruct(dict(part, package="Lab:CP_Radial_Tantal_D6mm_P5mm"), ring, []))

    def test_shallow_modular_jack_needs_eight_staggered_holes_within_drawn_walls(self):
        pins = [land((i - 3.5) * 1.02, (i % 2) * 1.78, 1.4, 1.4, 0.8, str(i + 1)) for i in range(8)]
        clips = [land(x, 0.89, 2, 2, 1.3, "SH") for x in (-8.13, 8.13)]
        part = component("Connector:RJ45_Lab", pins + clips, "J6")
        fab = frame(-8.25, -8, 8.25, 7.75)
        fit = reconstruct(part, fab, [])
        self.assertEqual((fit["evidence"], fit["axis"], fit["opening"]), ("modular-jack", 1, -1))
        for bad in (
            dict(part, package="Lab:Jack"),
            dict(part, pads=part["pads"][1:]),
            dict(part, pads=[*pins, *clips[:1]]),
        ):
            self.assertNotEqual((reconstruct(bad, fab, []) or {}).get("evidence"), "modular-jack")
        self.assertIsNone(reconstruct(part, frame(-17, -8, 17, 7.75), []))

    def test_type_c_front_requires_a_matching_pair_of_reversed_banks(self):
        banks = [
            land((i - 3.5) * 0.85 * sign, row, 0.7, 0.7, 0.4, prefix + str(n))
            for prefix, row, sign in (("A", -3.2, 1), ("B", -1.85, -1))
            for i, n in enumerate((1, 4, 5, 6, 7, 8, 9, 12))
        ]
        tabs = [land(x, y, 1, 1.8, 0.6, "SH") for x in (-4.2, 4.2) for y in (-2.4, 0.95)]
        case = frame(-4.45, -4.4, 4.45, 4.4)
        part = component("Any:USB-C_Receptacle", banks + tabs, "J17")
        fit = reconstruct(part, case, [])
        self.assertEqual((fit["axis"], fit["opening"], fit["evidence"]), (1, 1, "type-c-shell"))
        for bad in (
            dict(part, package="Connector:USB_Micro"),
            dict(part, pads=[*banks[1:], *tabs]),
            dict(part, pads=[dict(banks[0], number="B1"), *banks[1:], *tabs]),
        ):
            self.assertNotEqual((reconstruct(bad, case, []) or {}).get("evidence"), "type-c-shell")
        self.assertNotEqual(reconstruct(part, frame(-5.4, -5, 5.4, 5), [])["evidence"], "type-c-shell")

    def test_micro_b_shell_checks_five_signals_and_the_drawn_cross_section(self):
        bank = [land(x * 0.65, -2.5, 0.43, 1.3, pin=str(x + 3)) for x in range(-2, 3)]
        tabs = [land(x, y, 1, 1.6, 0.6, "0") for x in (-3.55, 3.55) for y in (-2.4, 1.3)]
        case = frame(-3.7, -3.1, 3.7, 3.1)
        part = component("Connector:USB-MICRO_Socket", bank + tabs, "J15", "Micro USB B")
        fit = reconstruct(part, case, [])
        self.assertEqual((fit["axis"], fit["opening"], fit["evidence"]), (1, 1, "micro-b-shell"))
        for bad in (
            dict(part, package="Connector:USB-C"),
            dict(part, pads=[*bank[1:], *tabs]),
            dict(part, pads=[dict(bank[0], number="2"), *bank[1:], *tabs]),
            dict(part, pads=[land(-1.7, -2.5, pin="1"), *bank[1:], *tabs]),
        ):
            self.assertNotEqual((reconstruct(bad, case, []) or {}).get("evidence"), "micro-b-shell")

    def test_surface_shield_needs_balanced_tabs_and_a_recognizable_tail_row(self):
        pins = [land(x * 0.65, -1.45, 0.42, 1.3, pin=str(x + 3)) for x in range(-2, 3)]
        clips = [land(x, y, 1, 1, pin="SH") for x in (-3.35, 3.35) for y in (-1.25, 1.4)]
        part = component("Connector_USB:USB_Micro-B", pins + clips, "J5")
        fab = frame(-3.75, -1.65, 3.75, 3.35)
        self.assertEqual(reconstruct(part, fab, [])["evidence"], "micro-b-shell")
        for bad in (
            dict(part, package="Other"),
            dict(part, pads=part["pads"][:-1]),
            dict(part, pads=part["pads"][1:]),
        ):
            self.assertIsNone(reconstruct(bad, fab, []))
        self.assertIsNone(reconstruct(part, fab[1:], []))

    def test_grid_radio_with_buried_rows_has_no_castellations(self):
        pads = [
            land(x, y, 0.8, 0.44, pin=str(i))
            for i, (x, y) in enumerate([(x, y) for x in (-5.35, 5.35) for y in range(-3, 4)], 1)
        ]
        pads.extend(
            land(x, y, 0.44, 0.8, pin=str(i + 15))
            for i, (x, y) in enumerate([(x, y) for y in (-4.35, 4.35) for x in range(-3, 4)])
        )
        part = component("RF_Module:Grid", pads, "U8")
        fab = frame(-6, -5, 6, 5)
        fit = reconstruct(part, fab, [])
        self.assertEqual((fit["evidence"], fit["pitch"]), ("module-grid", 1))
        for missing in (0, -1):
            partial = pads.copy()
            partial.pop(missing)
            self.assertNotEqual(
                (reconstruct(component("RF_Module:Grid", partial), fab, []) or {}).get("kind"), "module"
            )

    def test_inset_inductor_contacts_stay_under_the_whole_drawing(self):
        for axis in (0, 1):
            pads = [
                land(0, x, 4, 1, pin=str(i)) if axis else land(x, 0, 1, 4, pin=str(i))
                for i, x in enumerate((-2, 2), 1)
            ]
            part = component("Chokes:Power", pads, "L4", "2.7uH")
            box = frame(-3, -3, 3, 3)
            fit = reconstruct(part, box, [])
            self.assertEqual((fit["axis"], fit["evidence"], fit["width"]), (axis, "bottom-lands", 6))
            for bad in (frame(-2, -2, 2, 2), frame(-3, -3, 2, 2), box[:-1]):
                self.assertNotEqual((reconstruct(part, bad, []) or {}).get("evidence"), "bottom-lands")
