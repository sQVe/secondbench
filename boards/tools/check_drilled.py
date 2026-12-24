"""Cases of drilled parts, from invented drawings that do and do not support a body."""

import json
from math import cos, hypot, pi, radians, sin
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from time import process_time
import unittest
from unittest import mock

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from cases import steps
from check_packages import circle, component, points
from check_population import rotated
from check_trial import frame, land
from land_patterns import fit
from check_leadless import leaves_open
from reconstruct import case_drawing, crowded, pad_geometry, reconstruct


def holes(*spots, size=1.8, drill=1.0):
    return [land(x, y, size, size, drill, str(i)) for i, (x, y) in enumerate(spots, 1)]


def quarter(lines):
    return [[dict(x=-p["y"], y=p["x"]) for p in line] for line in lines]


def drawn(name, ref, pads, fab, silk=()):
    """Read a part. A transistor must also give the same body in every other quarter turn."""
    fit = expected = reconstruct(component(name, pads, ref), fab, [], silk)
    if re.search(r"TO-?\d", name):
        for turn in (90, 180, 270):
            pads = [dict(p, x=-p["y"], y=p["x"], outline=quarter(p["outline"])) for p in pads]
            fab, silk = quarter(fab), quarter(silk)
            if expected:
                across, along = expected["height"], expected["width"]
                offsets = dict(offsetX=-expected["offset"], offset=expected["offsetX"])
                expected = dict(expected, width=across, height=along, **offsets)
            other = reconstruct(component(name, pads, ref), fab, [], silk)
            case = unittest.TestCase()
            case.assertEqual(other and (other["kind"], other["evidence"]), fit and (fit["kind"], fit["evidence"]), (name, turn))
            for key in ("width", "height", "offsetX", "offset") if fit else ():
                case.assertAlmostEqual(other[key], expected[key], delta=1e-3, msg=(name, turn, key))
    return fit


def arc(x, y, radius, start, end):
    """Draw an arc in steps of 5 degrees."""
    return points(*[(x + radius * cos(radians(a)), y + radius * sin(radians(a))) for a in range(start, end + 1, 5)])


def turned(line, turn):
    a = radians(turn)
    return [dict(x=p["x"] * cos(a) - p["y"] * sin(a), y=p["x"] * sin(a) + p["y"] * cos(a)) for p in line]


def size(fit):
    return fit and (fit["evidence"], fit["width"], fit["height"], fit["offsetX"], fit["offset"])


RELAY = holes((0, 0), (2, 6), (14, 6), (14, -6), (2, -6))
RELAY_CASE = frame(-1.5, -7.5, 17.5, 7.5)
BLOCK = holes((0, 0), (5, 0), (10, 0), size=2.4, drill=1.3)
# The bevel shares its corners with two lines that cross the case.
BLOCK_CASE = [
    points((-2.5, 4), (-2, 4.5), (12.5, 4.5), (12.5, -5), (-2.5, -5), (-2.5, 4)),
    points((-2.5, 4), (12.5, 4)),
    *[circle(x, 0, 1.4) for x in (0, 5, 10)],
]
GRID = holes((0, 0), (2.54, 0), (0, 2.54), (2.54, 2.54), size=1.7)
GRID_CASE = (-3.2, -5.1, 5.7, 7.6)
PAIR = holes((0, 0), (5, 0), size=1.6, drill=0.8)
AXIAL = holes((0, 0), (12, 0), size=1.6, drill=0.8)
AXIAL_CASE = frame(3, -1.2, 9, 1.2)
LEADS = [points((0, 0), (3, 0)), points((12, 0), (9, 0))]
POLARITY = [points((-0.5, -2.6), (0.3, -2.6)), points((-0.1, -3), (-0.1, -2.2))]


class DrilledTest(unittest.TestCase):
    def setUp(self):
        fresh = mock.patch.dict(steps)
        fresh.start()
        self.addCleanup(fresh.stop)

    def test_large_parts_take_their_drawn_case(self):
        self.assertEqual(size(drawn("Lab:Relay_SPDT_X", "K1", RELAY, RELAY_CASE)), ("drilled-fab", 19, 15, 8, 0))
        self.assertIsNone(drawn("Lab:Part", "RL2", RELAY, RELAY_CASE))
        for name in ("Lab:Terminal_Block_1x03_P5.0mm", "TerminalBlock_Lab:TerminalBlock_LX300_1x03_P5.00mm"):
            self.assertEqual(size(drawn(name, "J3", BLOCK, BLOCK_CASE)), ("drilled-fab", 15, 9.5, 5, -0.25), name)
        button = holes((0, 0), (6.5, 0), (0, 4.5), (6.5, 4.5))
        cap = circle(3.25, 2.25, 1.7)
        self.assertEqual(
            size(drawn("Lab:SW_Push_6mm", "SW1", button, [*frame(0.25, -0.75, 6.25, 5.25), cap])),
            ("drilled-fab", 6, 6, 3.25, 2.25),
        )

    def test_new_families_need_their_own_whole_name_and_reference(self):
        for name, ref in (
            ("Lab:Relay_SPDT", "K1"), ("Lab:Relay_1-Form-A_X", "RL1"), ("Lab:SW_Push_6mm", "SW1"), ("Lab:SW_TH_Tactile_X", "S1"),
            ("Lab:Transformer_EI30", "T1"), ("Lab:MagneticBuzzer_X", "BZ1"), ("Lab:Buzzer_12x9", "LS1"),
            ("Lab:Terminal_Block_1x02_P5.0mm", "X1"), ("Lab:Altech_AK100_1x02_P5.00mm", "J1"), ("Lab:Converter_DCDC_Bothhand_X", "PS1"),
        ):  # fmt: skip
            self.assertEqual(size(drawn(name, ref, RELAY, RELAY_CASE)), ("drilled-fab", 19, 15, 8, 0), (name, ref))
        plate = holes((0, 0), (30, 0), (0, 20), (30, 20))
        edge = frame(-3, -3, 33, 23)
        keys = holes(*[(2.54 * i, 0) for i in range(8)])
        for name, ref, pads, fab in (
            ("Lab:Thing", "J3", BLOCK, BLOCK_CASE),
            ("Lab:Thing", "X1", BLOCK, BLOCK_CASE),
            ("Lab:Part", "K1", RELAY, RELAY_CASE),
            ("Lab:Relay_SPDT", "J1", RELAY, RELAY_CASE),
            ("Lab:Relay_Socket", "K1", BLOCK, BLOCK_CASE),
            ("Lab:Relay_SPDT_Module", "K1", BLOCK, BLOCK_CASE),
            ("Lab:Relay_SPDT_Breakout", "K1", BLOCK, BLOCK_CASE),
            ("Lab:Relay_2CH_Opto", "K1", plate, edge),
            ("Lab:Relay_Carrier_PCB", "K1", plate, edge),
            ("Lab:Transformer_PCB_Carrier", "T1", plate, edge),
            ("Lab:Transformer_Toroid", "T1", RELAY, RELAY_CASE),
            ("Lab:Transformer_Triad_VPP16-310", "T1", RELAY, RELAY_CASE),
            ("Lab:Converter_DCDC_MFM-10_OpenFrame", "PS1", plate, edge),
            ("Lab:Keypad_4x4_Switch", "SW1", keys, frame(-25, -3, 45, 60)),
            ("Lab:Reed_Switch", "S13", PAIR, [circle(2.5, 0, 4)]),
            ("Lab:Contact_Probe", "S4", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:SW_Pushrod", "SW1", RELAY, RELAY_CASE),
            ("Lab:Contact_Spring", "SW1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Switching_Regulator_PCB", "S1", plate, edge),
            ("Lab:Rotary_Switch_PCB", "SW1", plate, edge),
            ("Lab:Terminal_Block_Socket", "J3", BLOCK, BLOCK_CASE),
            ("Lab:Terminal_Block_Breakaway_Base", "J1", BLOCK, BLOCK_CASE),
            ("Lab:L_Wurth_WE-HCFT-2504", "FL1", RELAY, RELAY_CASE),
            ("Lab:Filter_Schaffner", "FL1", RELAY, RELAY_CASE),
            ("Lab:Varistor_Disc", "J1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Thing", "RV1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Fuse_PTC", "F1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Crystal_Can", "Y1", PAIR, frame(-2, -2, 7, 2)),
        ):
            self.assertIsNone(drawn(name, ref, pads, fab), (name, ref))
            self.assertIsNone(drawn(name, ref, pads, [], fab), (name, ref))
        self.assertIsNone(reconstruct(dict(component("Lab:Relay_SPDT", RELAY, "K1"), mounted=False), RELAY_CASE, []))

    def test_upright_parts_without_a_family_stay_bare(self):
        upright = [*frame(-2.46, -3.15, 7.54, 1.25), points((-2.46, -1.88), (7.54, -1.88))]
        row = holes((0, 0), (2.54, 0), (5.08, 0), size=1.9, drill=1.1)
        for name, refs in (
            ("Lab:TO-220-3_Vertical", ("J1", "S1")),
            ("Lab:Thing_Vertical", ("Q1", "U1", "D1")),
            ("Lab:Thermal_Switch_KSD-01F", ("S1",)),
            ("Lab:SW_Regulator_TO-220", ("S2",)),
        ):
            for ref in refs:
                self.assertIsNone(drawn(name, ref, row, upright), (name, ref))
                self.assertIsNone(drawn(name, ref, row, frame(-2.46, -3.15, 7.54, 1.25)), (name, ref))
                self.assertIsNone(drawn(name, ref, row, [], upright), (name, ref))
        staggered = holes((0, 0), (2.54, 3.7), (5.08, 0), (7.62, 3.7), size=1.9, drill=1.1)
        leads = [points((x, 3.7), (x, 1.2)) for x in (2.54, 7.62)]
        self.assertIsNone(drawn("Lab:TO-220-4_Vertical", "Q1", staggered, [*frame(-1.2, -3.2, 8.8, 1.2), *leads]))
        # Bent leads show where the case lies, but it still hides holes that it overlaps.
        stubs = [points((x, 0), (x, 0.7)) for x in (0, 2.54, 5.08)]
        self.assertIsNone(drawn("Lab:TO-220_Flat", "Q1", row, [*frame(-2.5, 0.3, 7.5, 13), *stubs]))
        self.assertIsNotNone(drawn("Lab:TO-220_Flat", "Q1", row, [*frame(-2.5, 0.7, 7.5, 13), *stubs]))
        lying = [*frame(-2, 0.3, 7, 4), points((0, 0), (0, 0.3)), points((5, 0), (5, 0.3))]
        self.assertIsNone(drawn("Lab:LED_Rectangular", "D1", PAIR, lying))
        self.assertIsNotNone(drawn("Lab:LED_Rectangular_Horizontal_O1.27mm", "D1", PAIR, lying))
        self.assertIsNone(drawn("Lab:C_Axial_Vertical", "C1", PAIR, [circle(0, 0, 1.3), points((0, 0), (5, 0))]))

    def test_an_axial_part_on_end_stands_on_the_lead_that_its_circle_surrounds(self):
        lead = points((0, 0), (5, 0))
        for name, ref, x, depth, rise in (
            ("Lab:R_Axial_L6.3mm_D2.6mm_Vertical", "R1", 0, 6.3, 1.3),
            ("Lab:L_Axial_L7mm_Vertical", "FB1", 5, 7, 0.3),
            ("Lab:L_Axial_L12.0mm_Vertical", "L1", 5, 12, 0.3),
            ("Lab:D_DO-41_Vertical_KathodeUp", "D_@1", 5, 5.2, 0.5),
            ("Lab:DO-41_Vertical", "D1", 5, 5.2, 0.5), ("Lab:Vendor_SOD81_Vertical", "D1", 5, 5.2, 0.5),
            ("Lab:Bead_Axial_Vertical", "L1", 5, 5.2, 0.3), ("Lab:R_Vertical", "R1", 5, 5.2, 1.3),
        ):  # fmt: skip
            for pads, turn in ((PAIR, 1), ([dict(p, x=-p["y"], y=p["x"], outline=quarter(p["outline"])) for p in PAIR], 0)):
                lines = [circle(x, 0, 1.3), lead]
                fit = drawn(name, ref, pads, lines if turn else quarter(lines))
                self.assertEqual((fit["evidence"], fit["width"], fit["depth"], fit["rise"]), ("drilled-fab-round", 2.6, depth, rise), name)
                self.assertAlmostEqual(fit["offsetX"], x if turn else 0)
                self.assertAlmostEqual(fit["offset"], 0 if turn else x)
        thick = drawn("Lab:D_5KP_Vertical", "D1", holes((0, 0), (8, 0)), [circle(0, 0, 5), points((0, 0), (8, 0))])
        self.assertEqual(thick["depth"], 9.5)

    def test_an_upright_part_stays_bare_if_its_circle_can_mean_something_else(self):
        lead, on_end = points((0, 0), (5, 0)), circle(0, 0, 1.3)
        name = "Lab:R_Axial_Vertical"
        for reason, ref, lines in (
            ("a mark on pin one", "R1", [on_end]),
            ("no axial part", "J1", [on_end, lead]),
            ("a circle beside the hole", "R1", [circle(0.6, 0, 1.3), lead]),
            ("a circle that cuts the other hole", "R1", [circle(0, 0, 4.7), lead]),
            ("a circle on each hole", "R1", [on_end, circle(5, 0, 1.3), lead]),
            ("a square", "R1", [*frame(-1.3, -1.3, 1.3, 1.3), lead]),
        ):
            self.assertIsNone(drawn(name, ref, PAIR, lines), reason)
        self.assertIsNone(drawn(name, "R1", PAIR, [], [on_end, lead]))
        for item, ref in (
            ("FuseClip_Vertical", "D1"), ("D_FuseClip_Vertical", "D1"), ("Spring_Vertical", "L1"), ("L_Spring_Vertical", "L1"),
            ("Potentiometer_Vertical", "R1"), ("R_Potentiometer_Vertical", "R1"), ("R_Trimmer_Vertical", "R1"),
            ("Conn_Vertical", "D1"), ("D_Conn_Vertical", "D1"), ("D_Photodiode_Vertical", "D1"), ("Thing_Vertical", "R1"),
            ("R_Axial_L99.9mm_Vertical", "R1"), ("R_Axial_L0.5mm_Vertical", "R1"),
        ):  # fmt: skip
            self.assertIsNone(drawn(f"Lab:{item}", ref, PAIR, [on_end, lead]), (item, ref))
        three = holes((0, 0), (5, 0), (10, 0))
        self.assertIsNone(drawn(name, "R1", three, [on_end, lead, points((5, 0), (10, 0))]))
        part = component(name, PAIR, "R1")
        self.assertIsNone(reconstruct(part, [on_end, lead], [], [], lambda case: True))

    def test_a_body_that_the_drawing_gives_stays_unless_the_name_rules_it_out(self):
        line = holes((0, 0), (2.54, 0), (5.08, 0))
        case = frame(-3, -6, 8, 2)
        banks = holes(*[(x, y * 2.54) for x in (0, 15.24) for y in range(6)])
        block = frame(-2, -2, 17.24, 14.7)
        for name, ref, pads, fab in (
            ("Lab:Converter_DCDC_RECOM_R-78E-0.5_THT", "U1", line, case),
            ("Lab:CA56-12EWA", "U1", banks, block),
            ("Lab:7SegmentLED_LTS6760", "U1", banks, block),
            ("Lab:Diode_Bridge_KBPC", "D1", RELAY, RELAY_CASE),
            ("Lab:R_Box_L13.0mm", "R1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Vishay_CNY70", "U1", RELAY, RELAY_CASE),
            ("Lab:STK672-040-E", "U1", line, case),
            ("Lab:DHT11", "U1", line, case),
            ("Lab:L_Radial", "L1", PAIR, frame(-2, -4, 7, 4)),
        ):
            self.assertEqual(drawn(name, ref, pads, fab)["evidence"], "drilled-fab", name)
            for word in ("Module Breakout Socket Holder Clip Board PCB Carrier OpenFrame Open_Frame Vertical").split():
                self.assertIsNone(drawn(f"{name}_{word}", ref, pads, fab), (name, word))
        # Two outlines leave the size open, so the outer one stays.
        self.assertEqual(drawn("Lab:Part", "U1", RELAY, [*RELAY_CASE, *frame(-1, -7, 17, 7)])["width"], 19)

    def test_a_library_nickname_never_changes_the_body(self):
        pads = holes((0, 0), (5, 0), size=1.6, drill=0.8)
        fab = frame(-1, -1.75, 6, 1.75)
        for library in (
            "Lab", "Miscellaneous", "control-board", "my_modules", "battery_charger", "Display_Driver", "Arduino_Shield",
        ):  # fmt: skip
            fit = drawn(library + ":C_Rect_L7.0mm_W3.5mm_P5.00mm", "C1", pads, fab)
            self.assertEqual(size(fit), ("drilled-fab", 7, 3.5, 2.5, 0), library)
        for library in ("Relay_THT", "TerminalBlock_Lab", "Button_Switch_THT"):
            self.assertIsNone(drawn(library + ":Part", "K1", RELAY, RELAY_CASE), library)

    def test_open_contacts_stay_bare_when_name_and_reference_disagree(self):
        ends = holes((0, 0), (20, 0))
        holder = frame(-2, -4, 22, 4)
        banks = holes(*[(x, y * 2.54) for x in (0, 15.24) for y in range(6)])
        board = frame(-2, -2, 17.24, 14.7)
        for name, ref, pads, fab in (
            ("TerminalBlock_Wuerth:Wuerth_691311400102_P7.62mm", "J1", PAIR, frame(-3, -4, 8, 4)),
            ("Lab:Button_Cell_CR2032", "BT1", ends, holder),
            ("Lab:Button_Cell_CR2032", "SW1", ends, holder),
            ("Fuse_Holders:Keystone_3512", "F1", ends, holder),
            ("Fuse_Clips:5x20mm", "F1", ends, holder),
            ("Lab:Fuse_Holder", "F1", ends, holder),
            ("Relay_Modules:SRD_2CH", "K1", ends, holder),
            ("Relay_Modules:Relay_2CH", "K1", ends, holder),
            ("Lab:SRD_2CH", "K1", ends, holder),
            ("SparkFun:Logic_Level_Converter", "J1", banks, board),
            ("Lab:Buck_Converter", "PS1", ends, holder),
            ("Lab:Relay_SPDT_Strip", "K1", banks, board),
            ("Lab:Terminal_Block_Strip_2x06_P2.54mm", "J1", banks, board),
            ("Lab:KY-040_Rotary_Encoder", "J2", banks, board),
            ("Lab:SIM_Slot_Switch", "J1", banks, board),
            ("Lab:SIM_Slot_Switch", "SW1", banks, board),
            ("Lab:RJ45_Transformer_HR911105A", "J1", banks, board),
            ("Lab:RJ45_Transformer_HR911105A", "T1", ends, holder),
        ):
            self.assertIsNone(drawn(name, ref, pads, fab), (name, ref))
            self.assertIsNone(drawn(name, ref, pads, [], fab), (name, ref))

    def test_a_heavy_or_tangled_drawing_is_refused_quickly(self):
        def fan(blades):
            tips = [points((10 * cos(i * pi / blades), 10 * sin(i * pi / blades)))[0] for i in range(2 * blades)]
            hub = dict(x=0, y=0)
            return [[hub, a, b, hub] for a, b in zip(tips[::2], tips[1::2])]

        # Every box differs, and one stray pin keeps each from holding all pads.
        side = [-1 + 0.4 * i for i in range(5)]
        around = [(x, -1) for x in side] + [(1, y) for y in side] + [(-x, 1) for x in side] + [(-1, -y) for y in side]
        boxes = [points(*[(x * r, y * r) for x, y in [*around, around[0]]]) for r in (20 + i * 5e-4 for i in range(900))]
        many = holes(*[((i % 45) * 0.8 - 18, (i // 45) * 0.8 - 18) for i in range(1989)], (28, 0), size=0.6, drill=0.3)
        begun = process_time()
        for blades in (4500, 9000):
            before = steps["left"]
            self.assertIsNone(drawn("Lab:Relay_SPDT", "K1", RELAY, [], fan(blades)))
            self.assertLessEqual(steps["left"], before - 4 * blades)
        self.assertIsNone(drawn("Lab:Relay_SPDT", "K1", many, boxes))
        dense = [points(*[(a["x"] + (b["x"] - a["x"]) * i / n, a["y"] + (b["y"] - a["y"]) * i / n) for i in range(n + 1)])
                 for n in (6000,) for line in RELAY_CASE for a, b in zip(line, line[1:])]  # fmt: skip
        self.assertIsNone(drawn("Lab:Relay_SPDT", "K1", RELAY, dense))
        # Parts share the limit, and a body that the drawing gives does not depend on it.
        ring = [points(*[(20 * cos(i * pi / 4000), 20 * sin(i * pi / 4000)) for i in range(8001)])]
        for ref in ("K1", "K2", "K3"):
            drawn("Lab:Relay_SPDT", ref, many, ring)
        self.assertLess(steps["left"], 0)
        self.assertIsNone(drawn("Lab:Relay_SPDT", "K4", RELAY, RELAY_CASE))
        self.assertEqual(drawn("Lab:CA56-12EWA", "U1", RELAY, RELAY_CASE)["width"], 19)
        self.assertEqual(drawn("Lab:R_0207", "R1", AXIAL, [])["evidence"], "drilled-pair")
        self.assertLess(process_time() - begun, 4)

    def test_open_or_competing_outlines_are_refused(self):
        for reason, fab in (
            ("open", [*RELAY_CASE[1:3], points((-1.5, 7.5), (-1.5, 0.5))]),
            ("one of two sizes ends on a contact", [*RELAY_CASE, *frame(-1.5, -7.5, 14.52, 7.5)]),
            ("only a dot", [circle(0, -3, 0.3)]),
            ("crossed", [points((-1.5, -7.5), (17.5, 7.5), (17.5, -7.5), (-1.5, 7.5), (-1.5, -7.5))]),
            ("nothing", []),
        ):  # fmt: skip
            self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", RELAY, fab), reason)

    def test_contacts_in_a_recess_of_the_case_stay_open(self):
        fab = [points((-1.5, -7.5), (17.5, -7.5), (17.5, 7.5), (12.5, 7.5), (12.5, 0), (6, 0), (6, 7.5), (-1.5, 7.5), (-1.5, -7.5))]
        self.assertEqual(size(drawn("Lab:Relay_SPDT_X", "K1", RELAY, fab)), ("drilled-fab", 19, 15, 8, 0))
        open_pin = holes((0, 0), (2, 6), (14, 6), (14, -6), (2, -6), (9, 5))
        self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", open_pin, fab))

    def test_other_lines_do_not_change_a_case_that_hides_the_same_contacts(self):
        for reason, extra in (
            ("a second size", frame(-1.2, -7.2, 17.2, 7.2)),
            ("a second part", frame(20, -5, 28, 5)),
            ("an open frame around it", frame(-4, -10, 20, 10)[1:3]),
            ("a long stray line", [points((20, -9), (20, 9))]),
            ("many dots", [circle(-3, y, 0.3) for y in range(-7, 0)]),
        ):
            fit = drawn("Lab:Relay_SPDT_X", "K1", RELAY, [*RELAY_CASE, *extra])
            self.assertEqual(size(fit), ("drilled-fab", 19, 15, 8, 0), reason)

    def test_small_marks_do_not_change_the_case(self):
        dots = [circle(-3, y, 0.3) for y in (-7, -5)]
        self.assertEqual(drawn("Lab:Relay_SPDT_X", "K1", RELAY, [*RELAY_CASE, *dots])["width"], 19)

    def test_every_hole_needs_support_from_the_case(self):
        for reason, extra in (("outside", (20, 0)), ("across the wall", (17.5, 0)), ("touching", (17.1, 0))):
            pads = holes((0, 0), (2, 6), (14, 6), (14, -6), (2, -6), extra)
            self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", pads, RELAY_CASE), reason)
        # A lead drawn to one pad says that the part does not sit over all of them.
        led = [*RELAY_CASE, points((17.5, 0), (20, 0))]
        self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", [*RELAY, *holes((20, 0))], led))
        slot = dict(land(17, 0, 1, 3, 0.8, "6"), slot=points((15.6, -0.4), (18.4, -0.4), (18.4, 0.4), (15.6, 0.4)))
        self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", [*RELAY, slot], RELAY_CASE))
        one_end = holes((0, 0), (0, 2), size=1.4, drill=0.7)
        self.assertIsNone(drawn("Lab:Part", "K1", one_end, frame(3, -1, 9, 3)))
        uneven = holes((0, 0), (14, 0), size=1.6, drill=0.8)
        self.assertIsNone(drawn("Lab:Part", "F1", uneven, AXIAL_CASE))

    def test_drawn_leads_carry_a_part_lying_beside_its_holes(self):
        pads = holes((0, 0), (2.54, 0), (5.08, 0))
        case = [*frame(-2.5, 4, 7.5, 13), points((-2.5, 13), (-2.5, 19), (7.5, 19), (7.5, 13))]
        leads = [points((x, 0), (x, 4)) for x in (0, 2.54, 5.08)]
        fit = drawn("Lab:TO-220_Flat", "Q1", pads, [*case, *leads])
        self.assertEqual(size(fit), ("drilled-fab", 10, 15, 2.5, 11.5))
        self.assertIsNone(drawn("Lab:TO-220_Flat", "Q1", pads, [*case, *leads[1:]]))
        corners = [points((x, 0), (x, 4)) for x in (0, 10)]
        fit = drawn("Lab:Flat", "Q1", holes((0, 0), (10, 0)), [*frame(0, 4, 10, 13), *corners])
        self.assertEqual(size(fit), ("drilled-fab", 10, 9, 5, 8.5))

    def test_round_parts_use_their_circle(self):
        for name, ref, fab in (
            ("Lab:C_Round", "C1", [circle(2.5, 0, 4)]),
            ("Lab:C_Round", "C1", [circle(2.5, 0, 4), circle(-3, -4, 0.2)]),
            ("Lab:Buzzer_D8", "BZ1", [circle(2.5, 0, 4), *POLARITY]),
        ):
            fit = drawn(name, ref, PAIR, fab)
            self.assertEqual((fit["evidence"], fit["offsetX"], fit["offset"]), ("drilled-fab-round", 2.5, 0))
            self.assertAlmostEqual(fit["width"], 8, delta=0.01)
        for reason, fab in (
            ("marks only", POLARITY),
            ("too small", [circle(2.5, 0, 2)]),
            ("one pin", [circle(0, 0, 2)]),
            ("two sizes", [circle(2.5, 0, 4), circle(2.5, 0, 2.95)]),
        ):
            self.assertIsNone(drawn("Lab:Buzzer_D8", "BZ1", PAIR, fab), reason)

    def test_axial_parts_leave_out_their_leads(self):
        fit = drawn("Lab:R_0207", "R1", AXIAL, [*AXIAL_CASE, *LEADS])
        self.assertEqual(size(fit), ("drilled-fab", 6, 2.4, 6, 0))
        for ref in ("J1", "X1"):
            self.assertIsNone(drawn("Lab:Thing", ref, AXIAL, [*AXIAL_CASE, *LEADS]), ref)

    def test_a_distance_between_holes_only_suggests_an_axial_part(self):
        for name, ref in (("Lab:R_0207", "R1"), ("Lab:D_DO-41", "D1"), ("Lab:Cap", "C1"), ("Lab:Coil", "L1")):
            self.assertEqual(drawn(name, ref, AXIAL, [])["evidence"], "drilled-pair", name)
        for name, ref in (("Lab:R_Vertical", "R1"), ("Lab:LED_D5.0mm", "D1"), ("Lab:TO-220-2", "D1"), ("Lab:Thing", "F1")):
            self.assertIsNone(drawn(name, ref, AXIAL, []), name)

    def test_a_case_that_meets_its_pin_rows_lies_between_them(self):
        pins = holes(*[(x, y * 2.54) for x in (0, 7.62) for y in range(4)], size=1.6, drill=0.8)
        self.assertEqual(drawn("Lab:Narrow", "K1", pins, frame(0.63, -1.27, 6.99, 8.89))["width"], 6.36)
        self.assertEqual(drawn("Lab:Narrow", "K1", pins, frame(0.25, -1.27, 7.37, 8.89))["width"], 7.12)
        self.assertIsNone(drawn("Lab:Narrow", "K1", pins, frame(-0.1, -1.27, 7.72, 8.89)))
        self.assertEqual(drawn("Lab:SW_DIP_x04", "SW1", pins, frame(-1.5, -1.5, 9.1, 9.1))["width"], 10.6)

    def test_silkscreen_needs_a_matching_package_type(self):
        self.assertEqual(drawn("Lab:Relay_SPDT_X", "K1", RELAY, [], RELAY_CASE)["evidence"], "drilled-silk")
        self.assertEqual(drawn("Lab:Buzzer_D8", "BZ1", PAIR, [], [circle(2.5, 0, 4)])["evidence"], "drilled-silk-round")
        self.assertEqual(drawn("Lab:R_0207", "R1", AXIAL, [], AXIAL_CASE)["evidence"], "drilled-silk")
        gapped = [*AXIAL_CASE, points((1.1, 0), (3, 0)), points((10.9, 0), (9, 0))]
        self.assertEqual(drawn("Lab:R_0207", "R1", AXIAL, [], gapped)["width"], 6)
        for reason, name, ref, pads, silk in (
            ("open", "Lab:Relay_SPDT_X", "K1", RELAY, RELAY_CASE[1:3]),
            ("unknown chip", "Lab:Thing", "U1", RELAY, RELAY_CASE),
            ("upright pair", "Lab:D_DO-41_Vertical", "D1", PAIR, [circle(2.5, 0, 4)]),
            ("leads drawn", "Lab:Relay_SPDT_X", "K1", AXIAL, [*frame(1, -2, 11, 2), points((-1, 0), (1, 0)), points((13, 0), (11, 0))]),
        ):
            self.assertIsNone(drawn(name, ref, pads, [], silk), reason)

    def test_circle_on_silkscreen_is_the_can_of_a_capacitor(self):
        can = circle(2.5, 0, 4)
        fit = drawn("Lab:E5-8", "C1", PAIR, [], [can, *POLARITY])
        self.assertEqual((fit["evidence"], fit["offsetX"], fit["depth"]), ("radial-can", 2.5, 8))
        stubs = [points((-0.5, 0), (0.1, 0)), points((5.5, 0), (4.9, 0))]
        for reason, name, ref, pads, silk in (
            ("another part", "Lab:E5-8", "J1", PAIR, [can]),
            ("off the middle", "Lab:E5-8", "C1", PAIR, [circle(2, 0, 4)]),
            ("three pins", "Lab:E5-8", "C1", holes((-5, 0), (0, 0), (5, 0)), [circle(0, 0, 9)]),
            ("holes across the wall", "Lab:E5-8", "C1", PAIR, [circle(2.5, 0, 2.4), *stubs]),
            ("a square", "Lab:E5-8", "C1", PAIR, frame(-1.5, -4, 6.5, 4)),
            ("a circle on the board", "Lab:E5-8", "C1", PAIR, [circle(2.5, 0, 14)]),
            ("upright", "Lab:E5-8_Vertical", "C1", PAIR, [can]),
        ):
            self.assertNotEqual((drawn(name, ref, pads, [], silk) or {}).get("evidence"), "radial-can", reason)
        # KiCad draws its widest can for this lead spacing 13 mm wide.
        close = holes((0, 0), (0, 2.5), size=1.6, drill=0.8)
        self.assertEqual(drawn("Lab:E2-13", "C1", close, [], [circle(0, 1.25, 6.62)])["evidence"], "radial-can")
        part = component("Lab:E5-8", PAIR, "C1")
        near = reconstruct(part, [], [], [can], lambda case: True)
        self.assertNotEqual((near or {}).get("evidence"), "radial-can")

    def test_a_drawing_of_leads_leaves_room_for_silkscreen(self):
        part = component("Lab:E5-8", PAIR, "C1")
        stubs = [points((0.6, 0), (1.2, 0)), points((3.8, 0), (4.4, 0))]
        self.assertEqual(case_drawing(part, stubs), [])
        self.assertEqual(case_drawing(part, []), [])
        for reason, fab in (
            ("one lead", stubs[:1]),
            ("a case", [*stubs, *frame(1.2, -1, 3.8, 1)]),
            ("a line between the lands", [*stubs, points((0, 0), (5, 0))]),
            ("a mark off the lands", [*stubs, points((2.4, 3), (2.6, 3))]),
        ):
            self.assertEqual(case_drawing(part, fab), fab, reason)
        # The body of a power part can be smaller than the land under its tab.
        tab = component("Lab:TO-252-2", [land(-5, -2.3, 2.2, 1.2), land(-5, 2.3, 2.2, 1.2), land(1.3, 0, 7, 7)], "U1")
        fab = [*frame(-3, -3.3, 3, 3.3), points((-3.1, -2.3), (-5.8, -2.3))]
        self.assertEqual(case_drawing(tab, fab), fab)
        # Every line is one lead, but only the first check of this board may take its time.
        with mock.patch.dict(steps, left=1):
            self.assertEqual(case_drawing(part, stubs), stubs)
        self.assertEqual(case_drawing(dict(part, pads=[]), stubs), stubs)

    def test_a_dot_beside_the_part_leaves_room_for_silkscreen(self):
        lands = [land(-2, 0, 1.8, 1.6), land(2, 0, 1.8, 1.6)]
        beside, on_land = circle(-2.6, 1.4, 0.06), circle(-2, 0, 0.3)
        for pads, marks in ((lands, [beside]), (lands, [on_land]), (lands, [beside, on_land])):
            part = component("Lab:Part", pads, "D1")
            self.assertEqual(case_drawing(part, marks), [])
            turned = dict(part, pads=[dict(p, x=-p["y"], y=p["x"], outline=quarter(p["outline"])) for p in pads])
            self.assertEqual(case_drawing(turned, quarter(marks)), [])
        part = component("Lab:Part", lands, "D1")
        for reason, fab in (
            ("a round case over the middle", [circle(0, 0, 0.8)]),
            ("a circle larger than a land", [circle(-2.6, 1.4, 1)]),
            ("a square", frame(-2.7, 1.3, -2.5, 1.5)),
            ("a flat ring", [[dict(p, y=p["y"] * 0.8) for p in circle(-2.6, 1.4, 0.3)]]),
            ("a case", [beside, *frame(-1.5, -1, 1.5, 1)]),
            ("a small case on one land and a dot", [*frame(-2.8, -0.7, -1.2, 0.7), beside]),
        ):
            self.assertEqual(case_drawing(part, fab), fab, reason)

    def test_no_body_is_narrower_than_the_smallest_chip(self):
        self.assertIsNone(fit("chip", "fabrication", (0, 0, 1, 0.19)))
        self.assertIsNone(fit("chip", "fabrication", (0, 0, 0.19, 1)))
        self.assertIsNotNone(fit("chip", "fabrication", (0.1, 0.1, 0.5, 0.3)))

    def test_a_row_of_wire_terminals_keeps_its_case_at_header_pitch(self):
        row = holes(*[(2.54 * i, 0) for i in range(6)])
        case = frame(-1.5, -3, 14.2, 3.2)
        for name in ("Lab:TerminalBlock_X_1x06_P2.54mm", "Lab:1X06_SCREW", "Lab:1x06_2.54_ScrewTerm", "Lab:1X06-SCREW-TERMINAL"):
            self.assertEqual(size(drawn(name, "J2", row, [], case)), ("drilled-silk", 15.7, 6.2, 6.35, 0.1), name)
        for name, ref in (
            ("Lab:1X06", "J2"), ("Lab:1X06_SCREW", "U2"), ("Lab:1X06_SCREW_HOLES", "J2"), ("Lab:1X06_SCREWLESS", "J2"),
            ("Lab:1X06_SCREW_BOARD", "J2"), ("Lab:SCREW", "J2"),
        ):  # fmt: skip
            self.assertIsNone(drawn(name, ref, row, [], case), (name, ref))

    def test_only_even_rows_at_header_pitch_can_carry_another_board(self):
        for pitch, middle, kept in ((2.54, 2.54, False), (2, 2, False), (3.5, 3.5, True), (2.54, 2, True)):
            along = (0, pitch, pitch + middle, 2 * pitch + middle)
            pads = holes(*[(x, y) for x in (0, 10) for y in along], size=1.5, drill=0.8)
            fit = drawn("Lab:Relay_DPDT", "K1", pads, frame(-2, -2, 12, along[-1] + 2))
            self.assertEqual(fit is not None, kept, (pitch, middle))

    def test_courtyard_limits_a_case_and_never_supplies_one(self):
        part = component("Lab:Relay_SPDT_X", RELAY, "K1")
        self.assertIsNone(reconstruct(part, [], frame(-2, -8, 18, 8)))
        self.assertIsNone(reconstruct(part, RELAY_CASE, frame(-1, -7, 17, 7)))
        self.assertIsNotNone(reconstruct(part, RELAY_CASE, frame(-2, -8, 18, 8)))

    def test_turning_a_footprint_keeps_its_local_case(self):
        for angle in (37, 90, 217.5):
            part = rotated(component("Lab:Relay_SPDT_X", RELAY, "K1"), angle)
            self.assertEqual(size(reconstruct(part, RELAY_CASE, [])), ("drilled-fab", 19, 15, 8, 0), angle)

    def test_only_a_case_by_family_gives_way_to_a_neighbour(self):
        part = component("Lab:Relay_SPDT_X", RELAY, "K1")
        fit = reconstruct(part, RELAY_CASE, [])
        self.assertTrue(crowded(part, fit, [(-90, 0, 1), (8, 2, 1), (90, 0, 1)], 0))
        self.assertFalse(crowded(part, fit, [(8, 2, 0)], 0))
        with mock.patch.dict(steps, left=1):
            self.assertTrue(crowded(part, fit, [(8, 9, 1), (8, 10, 1)], 0))
        self.assertFalse(crowded(part, fit, [(8, 8, 1), (18, 0, 1)], 0))
        self.assertFalse(crowded(dict(part, angle=90), fit, [(8, 2, 1)], 0))
        disc = drawn("Lab:C_Round", "C1", PAIR, [circle(2.5, 0, 4)])
        can = component("Lab:C_Round", PAIR, "C1")
        self.assertTrue(crowded(can, disc, [(2.5, 3.5, 1)], 0))
        self.assertFalse(crowded(can, disc, [(5.6, 3.1, 1)], 0))
        for name, ref, pads, fab, kept in (
            ("Lab:Relay_SPDT_X", "K1", RELAY, RELAY_CASE, False),
            ("Lab:CA56-12EWA", "U1", RELAY, RELAY_CASE, True),
            ("Lab:C_Round", "C1", PAIR, [circle(2.5, 0, 4)], True),
            ("Lab:C_Round", "C1", PAIR, [circle(2.5, 0, 3)], True),
            ("Lab:R_0207", "R1", AXIAL, [*AXIAL_CASE, *LEADS], True),
            ("Lab:R_0207", "R1", AXIAL, [], True),
        ):
            part = component(name, pads, ref)
            alone = reconstruct(part, fab, [])
            self.assertIsNotNone(alone, name)
            self.assertEqual(reconstruct(part, fab, [], (), lambda case: True), alone if kept else None, name)


class FamilyTest(unittest.TestCase):
    """Parts whose family stands over its own contacts, and the lookalikes that leave them open."""

    def setUp(self):
        fresh = mock.patch.dict(steps)
        fresh.start()
        self.addCleanup(fresh.stop)

    def test_a_family_hides_its_own_contacts(self):
        row = holes((0, 0), (2.54, 0), (5.08, 0))
        strip = holes(*[(2.54 * i, 0) for i in range(4)])
        for names, refs, pads, case in (
            ("Phoenix_Contact_X_5-2 Vendor_Phoenix-Contact_X", "J1 X2", BLOCK, (-3, -5, 13, 6)),
            ("IDC-Header_2x02 Box_Header_2x02_Straight Shrouded-Header_X IDC-Header_2x02_Vertical", "J1 CN2", GRID, GRID_CASE),
            ("SPDT_8.5x3.7mm SW_CK_OS_DPDT SW_Slide_X SW_Push_X SW_TH_Tactile_X SW_3PDT", "SW1 S2", row, (-2, -2, 7, 2)),
            ("Potentiometer_X_Vertical Trimmer_X Vendor_Trimpot_3296W", "RV1 R2 VR3", row, (-2, -3, 7, 2)),
            ("Varistor_X RV_Disc_D12mm RV_Rect_L7mm", "RV1 VDR2", PAIR, (-2, -2, 7, 2)),
            ("R_Array_SIP3 Resistor_Array_SIP3", "RN1 R2", row, (-1.5, -1.3, 6.5, 1.3)),
            ("LED_Rectangular LED_D5.0mm_Clear Vendor_LED_5mm", "D1 LED2", PAIR, (-2, -2, 7, 2)),
            ("TO-220-3_Vertical TO-220 TO-92_Inline Vendor_TO247", "Q1 U2 T3", row, (-2.5, -3, 7.5, 1.5)),
            ("TO-220-4 TO-247-4_Vertical", "Q1 U2", strip, (-2.5, -3, 10, 1.5)),
            ("Varistor_X", "RV1", strip, (-2.5, -3, 10, 1.5)),
            ("LED_RGB", "D1", strip, (-2.5, -3, 10, 1.5)),
            ("IDC-Header_1x04", "J1", strip, (-2.5, -3, 10, 1.5)),
        ):
            size_of = ("drilled-fab", case[2] - case[0], case[3] - case[1])
            for name in names.split():
                for ref in refs.split():
                    fit = drawn(f"Lab:{name}", ref, pads, frame(*case))
                    self.assertEqual(fit and size(fit)[:3], size_of, (name, ref))
                    self.assertEqual(drawn(f"Lab:{name}", ref, pads, [], frame(*case))["evidence"], "drilled-silk", name)
                for library in ("Connector_Lab", "Socket_Lab"):
                    self.assertIsNotNone(drawn(f"{library}:{name}", ref, pads, frame(*case)), (library, name))
                # The body needs a designator of the family, and it must be a fitted part.
                self.assertIsNone(drawn(f"Lab:{name}", "TP1", pads, frame(*case)), name)
                part = dict(component(f"Lab:{name}", pads, ref), mounted=False)
                self.assertIsNone(reconstruct(part, frame(*case), []), name)
                for word in ("Holder", "Module", "Board"):
                    self.assertIsNone(drawn(f"Lab:{name}_{word}", ref, pads, frame(*case)), (name, word))

    def test_only_a_whole_word_of_the_footprint_name_states_a_family(self):
        case = frame(-2, -2, 7, 2)
        for name, ref in (
            ("Potentiometer_THT:Part", "RV1"), ("Phoenix_Contact_Lab:Part", "J1"), ("Button_Switch_THT:Part", "SW1"),
            ("Lab:DINKLE_5", "J1"), ("Lab:DIN41612_X", "J1"), ("Lab:DIN-5", "J1"), ("Lab:MiniDIN-6_Vertical", "J1"),
            ("Lab:tactile_switch_6mm", "SW1"), ("Lab:Push_X", "SW1"), ("Lab:SW_CK_Push_X", "SW1"),
            ("Lab:Varistors_Tray", "RV1"), ("Lab:TOOL-5", "T1"),
            ("Lab:Pushrod", "SW1"), ("Lab:IDC_Headers_Tray", "J1"), ("Lab:R_Array", "RN1"), ("Lab:TO-92_Socket", "Q1"),
            ("Lab:LED_Connector", "D1"),
        ):  # fmt: skip
            self.assertIsNone(drawn(name, ref, PAIR, case), (name, ref))

    def test_a_connector_library_opens_the_way_only_for_a_family(self):
        for ref in ("U1", "C1", "J1"):
            fit = drawn("Connector_DIN:DIN41612_R_1x02_Female_Horizontal_THT", ref, PAIR, frame(-2, -2, 7, 2))
            self.assertIsNone(fit, ref)

    def test_contacts_outside_the_drawn_case_stay_open(self):
        row = holes((0, 0), (2.54, 0), (5.08, 0))
        for name, ref in (
            ("Lab:Potentiometer_X_Vertical", "RV1"), ("Lab:TO-220_Vertical", "Q1"), ("Lab:SW_Push_X", "SW1"),
            ("Lab:IDC-Header_1x03", "J1"), ("Lab:R_Array_SIP3", "RN1"),
        ):  # fmt: skip
            for reason, fab in (
                ("behind the wall", frame(-2, 1.2, 7, 6)),
                ("across the wall", frame(-2, -0.2, 7, 6)),
                ("one outside", frame(-2, -2, 4, 2)),
                ("flat", frame(-2, 0, 7, 0)),
                ("empty", []),
                ("one point", [points((0, 0))]),
                ("no length", [points((0, 0), (0, 0))]),
                ("no size", frame(1, 1, 1, 1)),
            ):
                self.assertIsNone(drawn(name, ref, row, fab), (name, reason))
                self.assertIsNone(drawn(name, ref, row, [], fab), (name, reason))

    def test_lying_versions_keep_their_holes_open(self):
        row = holes((0, 0), (2.54, 0), (5.08, 0))
        over = frame(-2.5, -3, 7.5, 6)
        for word in ("Horizontal", "Angled", "Right_Angle", "Lying", "Flat", "Side"):
            for name, ref in (("TO-220", "Q1"), ("IDC-Header_1x03", "J1")):
                self.assertIsNone(drawn(f"Lab:{name}_{word}", ref, row, [*over[:3], *frame(-1, -1, 6, 1)[:2]]), (name, word))
                self.assertIsNone(drawn(f"Lab:{name}_{word}", ref, row, over), (name, word))

    def test_a_transistor_that_is_deeper_across_its_leads_lies_down(self):
        row = holes((0, 0), (2.5, 0), (5, 0))
        tab = land(2.5, 17, 6.4, 6.4, 3.6, "2")
        for pads in (row, [*row, tab], [*row[:2], land(1.25, 17, 6.4, 6.4, 3.6, "2")]):
            case = frame(-1.2, -1.1, 6.2, 20.5)
            for art in ((case, ()), ([], case)):
                self.assertIsNone(drawn("Lab:TO-220_HRZ", "Q1", pads, *art), len(pads))
        self.assertIsNotNone(drawn("Lab:TO-92", "Q1", row, frame(-1.2, -3.7, 6.2, 3.7)), "as deep as wide")

    def test_a_transistor_with_staggered_leads_lies_down_by_the_same_rule(self):
        for count, pitch, tabbed in ((3, 2.54, True), (5, 1.7, False), (5, 1.7, True), (7, 1.27, True)):
            middle = (count - 1) * pitch / 2
            leads = holes(*[(i * pitch, -3.7 * (i % 2)) for i in range(count)], size=1.5, drill=0.9)
            pads = [*leads, land(middle, 17, 6.4, 6.4, 3.6, "2")] if tabbed else leads
            case = frame(middle - 5.2, -4.9, middle + 5.2, 20.5)
            for art in ((case, ()), ([], case)):
                self.assertIsNone(drawn(f"Lab:TO-220-{count}_HRZ", "Q1", pads, *art), (count, tabbed))
        for count, pitch in ((3, 3.4), (5, 1.7)):
            leads = holes(*[(i * pitch, -1.8 * (i % 2)) for i in range(count)], size=1.5, drill=0.9)
            fit = drawn(f"Lab:TO-220-{count}", "Q1", leads, frame(-1.8, -3, 8.6, 1.6))
            self.assertEqual(size(fit), ("drilled-fab", 10.4, 4.6, 3.4, -0.7), count)
        # The leads of a round can tie in both directions.
        can = holes((0, 0), (2.54, -2.54), (5.08, 0), (2.54, 2.54), size=1.2, drill=0.7)
        fit = drawn("Lab:TO-39-4", "Q1", can, [circle(2.54, 0, 4.6)])
        self.assertEqual(size(fit), ("drilled-fab-round", 9.2, 9.2, 2.54, 0))

    def test_only_a_transistor_lies_down_by_its_depth(self):
        pins = holes((0, 0), (2.5, 0), (5, 0))
        fit = drawn("Lab:Potentiometer_X", "RV1", pins, frame(-2, -2, 7, 10))
        self.assertEqual(size(fit), ("drilled-fab", 9, 12, 2.5, 4))

    def test_a_neighbour_that_rules_out_a_family_leaves_the_body_that_the_drawing_gives(self):
        part = component("Lab:Potentiometer_X", PAIR, "R1")
        fit = reconstruct(part, frame(-2, -2, 7, 2), [], (), lambda fit: True)
        self.assertEqual(size(fit), ("drilled-fab", 9, 4, 2.5, 0))

    def test_a_designator_of_another_family_keeps_the_body_that_the_drawing_gives(self):
        pins = holes((0, 0), (2.5, 0), (5, 0))
        tabs = [land(x, 7, 2.5, 2.5, 1.5, str(i)) for i, x in ((4, -2), (5, 7))]
        case = frame(-4, 1.2, 9, 12)
        self.assertEqual(size(drawn("Lab:Potentiometer_X", "R1", [*pins, *tabs], case)), ("drilled-fab", 13, 10.8, 2.5, 6.6))
        self.assertIsNone(drawn("Lab:Potentiometer_X", "RV1", [*pins, *tabs], case))

    def test_a_number_before_to_is_no_package(self):
        row = holes((0, 0), (2.54, 0), (5.08, 0))
        for name in ("Lab:Level_3to5", "Lab:HX711_24to5"):
            self.assertIsNone(drawn(name, "U1", row, frame(-2.5, -3, 7.5, 1.5)), name)

    def test_a_lying_part_is_as_wide_as_its_case_and_not_its_leads(self):
        leads = [frame(-0.25, 0, 0.25, 3), frame(4.75, 0, 5.25, 3)]
        case = frame(0.5, 3, 4.5, 8)
        fit = drawn("Lab:LED_D4.0mm_Horizontal_O3.0mm", "D1", PAIR, [*case, *sum(leads, [])])
        self.assertEqual(size(fit), ("drilled-fab", 4, 5, 2.5, 5.5))
        # A thin mark that touches no hole belongs to the part.
        fit = drawn("Lab:LED_D4.0mm_Horizontal_O3.0mm", "D1", PAIR, [*case, *sum(leads, []), points((0.5, 9), (4.5, 9))])
        self.assertEqual(size(fit), ("drilled-fab", 4, 6, 2.5, 6))
        # A case that starts at the holes covers them, so it is not the part beside them.
        close = [*frame(0.5, 0.2, 4.5, 8), *sum(leads, [])]
        pair = [*close, *frame(0.5, 9, 4.5, 12)]
        self.assertGreater(drawn("Lab:LED_D4.0mm_Horizontal_O3.0mm", "D1", PAIR, pair)["height"], 11)
        self.assertIsNone(drawn("Lab:TO-220_Flat", "Q1", PAIR, [*frame(-2, 0.5, 7, 8), points((0, 0), (0, 0.5))]))
        self.assertNotEqual(drawn("Lab:LED_D4.0mm_Horizontal_O3.0mm", "D1", PAIR, close)["height"], 7.8)
        strokes = [points((0, 0), (0, 3)), points((5, 0), (5, 3))]
        fit = drawn("Lab:LED_D4.0mm_Horizontal_O3.0mm", "D1", PAIR, [*case, *strokes])
        self.assertEqual(size(fit), ("drilled-fab", 4, 5, 2.5, 5.5))

    def test_a_curved_case_with_a_flat_side_has_the_size_of_its_drawing(self):
        def stroke(radius, pen, half):
            angles = [half + i * (2 * pi - 2 * half) / 40 for i in range(41)]
            rim = [[(r * sin(a), -r * cos(a)) for a in angles] for r in (radius + pen, radius - pen)]
            return points(*rim[0], *rim[1][::-1], rim[0][0])

        row = holes((-1.27, 0), (0, 0), (1.27, 0), size=1.1, drill=0.75)
        fit = drawn("Lab:TO-92_Inline", "Q1", row, [stroke(2.4, 0.05, 0.7)])
        self.assertEqual(fit["evidence"], "drilled-fab")
        self.assertAlmostEqual(fit["width"], 4.8, delta=0.06)
        self.assertIsNone(drawn("Lab:TO-92_Inline", "Q1", row, [stroke(2.4, 0.05, 1.2)]), "half a ring")
        beyond = [stroke(2.4, 0.05, 0.7), points((-4, 3), (4, 3))]
        self.assertIsNone(drawn("Lab:TO-92_Inline", "Q1", row, beyond), "part of the drawing")
        wide = holes((-2.5, 0), (0, 0), (2.5, 0), size=1.1, drill=0.75)
        self.assertIsNone(drawn("Lab:TO-92_Wide", "Q1", wide, [stroke(2.4, 0.05, 0.7)]), "holes outside")

    def test_a_case_can_stand_on_its_tabs_in_front_of_its_pins(self):
        pins = holes((0, 0), (2.5, 0), (5, 0))
        tabs = [land(x, 7, 2.5, 2.5, 1.5, number) for x, number in ((-2, "MP"), (7, "MP"))]
        case = frame(-4, 1.2, 9, 12)
        fit = drawn("Lab:Potentiometer_X_Vertical", "RV1", [*pins, *tabs], case)
        self.assertEqual(size(fit), ("drilled-fab", 13, 10.8, 2.5, 6.6))
        unnumbered = [dict(t, number="") for t in tabs]
        self.assertIsNotNone(drawn("Lab:Potentiometer_X_Vertical", "RV1", [*pins, *unnumbered], case))
        for reason, pads in (
            ("one tab", [*pins, tabs[0]]),
            ("tabs that are pins", [*pins, *(dict(t, number=str(i)) for i, t in enumerate(tabs, 4))]),
            ("a pin across the wall", [*pins, *tabs, land(2.5, 1.2, 1.8, 1.8, 1, "4")]),
            ("a tab outside", [*pins, tabs[0], dict(land(12, 7, 2.5, 2.5, 1.5, "MP"))]),
        ):
            self.assertIsNone(drawn("Lab:Potentiometer_X_Vertical", "RV1", pads, case), reason)

    def test_a_surface_switch_shows_the_toe_of_every_contact(self):
        feet = [land(x, y, 1.5, 1, 0, str(i)) for i, (x, y) in enumerate(((-3, -2), (3, -2), (-3, 2), (3, 2)), 1)]
        case = frame(-3, -3, 3, 3)
        expected = ("case-frame", 6, 6, 0, 0)
        for name, ref, kind in (
            ("Lab:SWITCH_6X6", "S1", "neutral"), ("Lab:KSR_TACTILE_SWITCH", "SW1", "switch"),
            ("Lab:DIP_Slide_Switch", "SW1", "neutral"), ("Lab:Push-Button_X", "SW1", "switch"),
        ):  # fmt: skip
            fit = drawn(name, ref, feet, case)
            self.assertEqual((size(fit), fit["kind"]), (expected, kind), name)
        for name, ref in (("Lab:SWITCH_6X6", "U1"), ("Lab:SWITCHER_6X6", "S1"), ("Lab:Relay_Switch", "S1"), ("Lab:Thing", "S1")):
            self.assertNotEqual((drawn(name, ref, feet, case) or {}).get("evidence"), "case-frame", (name, ref))
        for reason, fab in (("hides a contact", frame(-4, -3, 4, 3)), ("misses a contact", frame(-2, -3, 2, 3))):
            self.assertNotEqual((drawn("Lab:SWITCH_6X6", "S1", feet, fab) or {}).get("evidence"), "case-frame", reason)
        near = [land(x, 0, 1.5, 0.6, 0, str(i)) for i, x in ((1, -1), (2, 1))]
        self.assertNotEqual((drawn("Lab:SWITCH_X", "S1", near, frame(-0.6, -0.4, 0.6, 0.4)) or {}).get("evidence"), "case-frame")
        self.assertNotEqual((drawn("Lab:SWITCH_6X6", "S1", feet[:1], case) or {}).get("evidence"), "case-frame")
        part = component("Lab:SWITCH_6X6", feet, "S1")
        self.assertEqual(reconstruct(part, case, frame(-4, -3.2, 4, 3.2))["evidence"], "case-frame")
        self.assertNotEqual((reconstruct(part, case, frame(-2.5, -2.5, 2.5, 2.5)) or {}).get("evidence"), "case-frame")
        self.assertNotEqual((reconstruct(part, case, [], (), lambda fit: True) or {}).get("evidence"), "case-frame")

    def test_the_courtyard_and_a_neighbour_limit_every_family(self):
        for name, ref in (("Lab:LED_D5.0mm", "D1"), ("Lab:Varistor_X", "RV1"), ("Lab:TO-92", "Q1"), ("Lab:SW_Push_X", "SW1")):
            part = component(name, PAIR, ref)
            case = frame(-2, -2, 7, 2)
            # The first outline is open, so the case comes from the frame of its broken lines.
            broken = [*case[:3], points((-2, 2), (-2, -0.5))]
            self.assertIsNotNone(reconstruct(part, broken, frame(-2.2, -2.2, 7.2, 2.2)), name)
            self.assertIsNone(reconstruct(part, broken, frame(-1.5, -1.5, 6.5, 1.5)), name)
            for fab in (case, broken):
                self.assertIsNone(reconstruct(part, fab, [], (), lambda fit: True), name)

    def test_only_a_push_button_states_its_type(self):
        case = frame(-2, -2, 7, 2)
        for name, ref, kind in (
            ("SW_PUSH_6mm_H5mm", "SW1", "switch"), ("SW_Tactile_Straight_X", "S2", "switch"),
            ("SW_Tactile_Angled_X", "SW1", "through"), ("SW_Slide_X", "SW1", "through"), ("SW_DIP_x01", "SW1", "through"),
            ("SW_SPDT_X", "SW1", "through"), ("Relay_SPST_Push", "K1", "through"), ("LED_Push", "D1", "through"),
        ):  # fmt: skip
            fit, silk = drawn(f"Lab:{name}", ref, PAIR, case), drawn(f"Lab:{name}", ref, PAIR, [], case)
            self.assertEqual((fit["kind"], silk["kind"], size(fit)[1:]), (kind, kind, (9, 4, 2.5, 0)), name)
        self.assertEqual(drawn("Lab:SW_PUSH_X", "SW1", PAIR, [circle(2.5, 0, 4)])["kind"], "through")
        # The pins of this button stay clear of its case.
        beside = holes((0, 0), (9, 0), (0, 5), (9, 5), size=1.6, drill=0.8)
        self.assertEqual(drawn("Lab:SW_PUSH_12mm", "SW1", beside, frame(1.5, -2, 7.5, 7))["kind"], "switch")

    def test_pins_centred_on_the_walls_give_the_same_result_on_both_faces(self):
        for sign in (1, -1):
            pads = holes((0, 0), (sign * 10, -2.5), (0, -5), size=2.3, drill=1.3)
            for slip in (0, 1e-9, -1e-9):
                left, right = sorted((0, sign * 10))
                case = frame(left + slip, -7.4, right - slip, 2.4)
                self.assertIsNone(drawn("Lab:Potentiometer_X_Vertical", "RV1", pads, case), (sign, slip))

    def test_two_drawings_never_join_into_one_case(self):
        fit = drawn("Lab:IDC-Header_2x02", "J1", GRID, [*frame(*GRID_CASE), *frame(8, -3, 13, 5)])
        self.assertEqual(size(fit)[1:3], (GRID_CASE[2] - GRID_CASE[0], GRID_CASE[3] - GRID_CASE[1]))

    def test_a_turned_family_part_keeps_its_case(self):
        for angle in (37, 90, 180, 217.5):
            for name, ref in (("Lab:LED_Rectangular", "D1"), ("Lab:Varistor_X", "RV1")):
                part = rotated(component(name, PAIR, ref), angle)
                self.assertEqual(size(reconstruct(part, frame(-2, -2, 7, 2), [])), ("drilled-fab", 9, 4, 2.5, 0), angle)

    def test_a_heavy_drawing_of_any_family_is_refused(self):
        dense = [points(*[(-2 + 9 * i / 20000, y) for i in range(20001)]) for y in (-2, 2)]
        for name, ref in (("Lab:LED_D5.0mm", "D1"), ("Lab:Varistor_X", "RV1"), ("Lab:IDC-Header_1x02", "J1")):
            with mock.patch.dict(steps, left=30_000):
                self.assertIsNone(drawn(name, ref, PAIR, [*dense, *frame(-2, -2, 7, 2)]), name)
                self.assertLess(steps["left"], 0, name)
            self.assertIsNotNone(drawn(name, ref, PAIR, frame(-2, -2, 7, 2)), name)


class ShieldTest(unittest.TestCase):
    """Shells of ports: only a drawing gives their size, and leads in front of them are no part of it."""

    TABS = [land(x, y, 1.6, 2.4, 0.8, "SH") for x in (-4.3, 4.3) for y in (1, 5)]
    ROW = [land(-3 + i, 0, 0.6, 1.4, 0, str(i + 1)) for i in range(7)]

    def test_shield_tabs_alone_give_no_size(self):
        self.assertIsNone(drawn("Lab:HDMI_X", "J1", [*self.ROW, *self.TABS], []))
        self.assertIsNone(drawn("Lab:Micro-USB_X", "J1", [*self.ROW, *self.TABS], []))
        fit = drawn("Lab:HDMI_X", "J1", [*self.ROW, *self.TABS], frame(-4.6, 0.2, 4.6, 8))
        self.assertEqual((fit["evidence"], fit["width"], fit["height"]), ("shield-fab", 9.2, 7.8))

    def test_leads_in_front_of_a_shell_stay_open(self):
        row = [dict(p, outline=land(p["x"], -1, 0.6, 1.8)["outline"], y=-1) for p in self.ROW]
        leads = [line for p in row for line in frame(p["x"] - 0.2, -1.8, p["x"] + 0.2, 0.2)]
        fit = drawn("Lab:USB_A_X", "J1", [*row, *self.TABS], [*frame(-4.6, 0.2, 4.6, 8), *leads])
        self.assertEqual((fit["evidence"], fit["width"], fit["height"]), ("shield-fab", 9.2, 7.8))


def segment(a, b, layer):
    return f'(fp_line (start {a[0]} {a[1]}) (end {b[0]} {b[1]}) (stroke (width 0.1) (type solid)) (layer "{layer}"))'


def footprint(name, ref, place, spots, box=None, disc=None, back=False, extra=""):
    side = "B" if back else "F"
    # A rear footprint stores its pads and drawings mirrored along Y.
    m = -1 if back else 1
    x, y, angle = place
    shapes = ""
    if box:
        a, b, c, d = box
        corners = [(a, b * m), (c, b * m), (c, d * m), (a, d * m)]
        shapes = "".join(segment(p, q, side + ".Fab") for p, q in zip(corners, corners[1:] + corners[:1]))
    if disc:
        u, v, r = disc
        shapes += (f'(fp_circle (center {u} {v * m}) (end {u + r} {v * m}) (stroke (width 0.1) (type solid))'
                   f' (fill none) (layer "{side}.Fab"))')  # fmt: skip
    pads = "".join(
        f'(pad "{i}" thru_hole circle (at {u} {v * m} {angle}) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))'
        for i, (u, v) in enumerate(spots, 1)
    )
    return (f'(footprint "{name}" (layer "{side}.Cu") (at {x} {y} {angle}) {extra}'
            f'(property "Reference" "{ref}" (at 0 0) (layer "{side}.SilkS")) {shapes} {pads})')  # fmt: skip


HEADER = """(kicad_pcb (version 20241229) (generator "check") (general (thickness 1.6)) (paper "A4")
(layers (0 "F.Cu" signal) (2 "B.Cu" signal) (5 "F.SilkS" user) (7 "B.SilkS" user) (1 "F.Mask" user) (3 "B.Mask" user)
(25 "Edge.Cuts" user) (31 "F.CrtYd" user) (29 "B.CrtYd" user) (35 "F.Fab" user) (33 "B.Fab" user))
(gr_rect (start 0 0) (end 200 120) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))"""


class OpenLedTest(unittest.TestCase):
    def test_led_of_a_stated_size_needs_only_arcs_around_its_leads(self):
        leads = holes((0, 0), (2.54, 0), size=1.8, drill=0.8)
        rim = [arc(1.27, 0, 1.9, 200, 330), arc(1.27, 0, 1.9, 30, 150)]
        for name, ref in (("LED-3MM", "D1"), ("Vendor_LED_3mm", "LED2"), ("LED_D3.0mm_Clear", "D1"), ("LED_3mm_Bright_1.90", "D1")):
            for turn in (0, 90, 180, 270):
                a, b = [(1.27, 0), (0, 1.27), (-1.27, 0), (0, -1.27)][turn // 90]
                pads = holes((0, 0), (2 * a, 2 * b), size=1.8, drill=0.8)
                fit = drawn(f"Lab:{name}", ref, pads, [], [turned(line, turn) for line in rim])
                self.assertEqual(size(fit), ("drilled-silk-round", 3, 3, a, b), (name, turn))
        self.assertEqual(drawn("Lab:LED_5mm", "D1", leads, [], [arc(1.27, 0, 2.9, 0, 200)])["width"], 5)
        near = [arc(1.27, 0, 1.55, 190, 270), arc(1.27, 0, 1.9, 190, 290)]
        for name, ref, pads, silk in (
            ("LED-3MM", "D1", leads, []),
            ("LED-3MM", "D1", leads, rim[:1]),
            ("LED-3MM", "D1", leads, near),
            ("LED-3MM", "D1", leads, [arc(1.27, 0, 2.4, 200, 330), arc(1.27, 0, 2.4, 30, 150)]),
            ("LED-3MM", "D1", leads, [arc(1.27, 0, 1.1, 200, 330), arc(1.27, 0, 1.1, 30, 150)]),
            ("LED-3MM", "D1", leads, [arc(0, 0, 1.9, 200, 330), arc(0, 0, 1.9, 30, 150)]),
            ("LED-3MM", "D1", holes((-1, 0), (3.54, 0), size=1.8, drill=0.8), rim),
            ("LED-3MM", "D1", holes((0, 0), (2.54, 0), (1.27, 0), size=1, drill=0.6), rim),
            ("LED-3MM", "J1", leads, rim),
            ("LED-3MM_Holder", "D1", leads, rim),
            ("LED", "D1", leads, rim),
            ("LED_3mm_RightAngle", "D1", leads, rim),
            ("LED_3mm_Side", "D1", leads, rim),
            ("LED-3MM_SideView", "D1", leads, rim),
            ("LED-3MM-90", "D1", leads, rim),
            ("LED_3mm_90deg", "D1", leads, rim),
            ("LED_3mm_Spacer", "D1", leads, rim),
            ("LED_3mm_Lightpipe", "D1", leads, rim),
            ("LED_3mm_Light-Pipe", "D1", leads, rim),
            ("LED_3mm_Adapter", "D1", leads, rim),
            ("Lens_3mm_Vertical", "D1", leads, rim),
        ):
            self.assertIsNone(drawn(f"Lab:{name}", ref, pads, [], silk), (name, ref, silk))
        for name in ("LED-3MM_Horizontal", "Lens_3mm"):
            self.assertEqual(drawn(f"Lab:{name}", "D1", leads, [], rim)["evidence"], "drilled-pair", name)


class DrilledImportTest(unittest.TestCase):
    def test_kicad_keeps_the_case_on_both_faces_and_beside_neighbours(self):
        spots = [(0, 0), (2, 6), (14, 6), (14, -5), (2, -6)]
        relay = dict(spots=spots, box=(-1.5, -7.5, 17.5, 8.5))
        single = [(0, 0)]
        parts = [
            footprint("Lab:Relay_SPDT", "K1", (20, 20, 0), **relay),
            footprint("Lab:Relay_SPDT", "K2", (60, 30, 37), **relay),
            footprint("Lab:Relay_SPDT", "K3", (100, 20, 0), **relay, back=True),
            footprint("Lab:Relay_SPDT", "K4", (140, 30, 37), **relay, back=True),
            footprint("Lab:Relay_SPDT", "K5", (20, 60, 0), **relay),
            footprint("Lab:Thing", "X5", (28, 62, 0), single),
            footprint("Lab:Relay_SPDT", "K6", (60, 60, 0), **relay),
            footprint("Lab:Thing", "X6", (68, 62, 0), single, extra="(attr dnp)"),
            footprint("Lab:Relay_SPDT", "K7", (100, 60, 0), **relay, extra="(attr dnp)"),
            footprint("Lab:Relay_SPDT", "K8", (140, 60, 0), **relay),
            footprint("Lab:Thing", "X8", (148, 62, 0), single, back=True),
            footprint("Lab:Round", "C1", (20, 100, 90), [(0, 0), (5, 0)], disc=(2.5, 0, 4)),
        ]
        for i, (angle, back) in enumerate((a, b) for a in (0, 37, 90) for b in (False, True)):
            lead = segment((0, 0), (5, 0), "B.Fab" if back else "F.Fab")
            stands = dict(spots=[(0, 0), (5, 0)], disc=(5, 0, 1.3), back=back, extra=lead)
            parts.append(footprint("Lab:D_DO-41_Vertical", f"D{i}", (40 + 20 * i, 100, angle), **stands))
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "board.kicad_pcb").write_text(HEADER + "\n".join(parts) + ")")
            run = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], check=True, capture_output=True)
        board = json.loads(run.stdout)["board"]
        front = {p["reference"]: p for p in board["parts"]}
        rear = {p["reference"]: p for p in board["back"]["parts"]}
        for ref, face, other in (("K1", front, rear), ("K2", front, rear), ("K3", rear, front), ("K4", rear, front)):
            fit = face[ref]["fit"]
            self.assertEqual((fit["evidence"], fit["width"], fit["height"]), ("drilled-fab", 19, 16), ref)
            for (x, y, _, _), (u, v) in zip(pad_geometry(face[ref]), spots):
                apart = hypot(x - fit["offsetX"], y - fit["offset"])
                self.assertAlmostEqual(apart, hypot(u - 8, v - 0.5), places=3)
            self.assertNotIn("fit", other[ref])
            self.assertEqual([p["id"] for p in face[ref]["pads"]], [p["id"] for p in other[ref]["pads"]])
            self.assertEqual([p["drill"] for p in face[ref]["pads"]], [0.8] * 5)
        for ref, covered in (("K5", False), ("K6", True), ("K7", False), ("K8", False)):
            self.assertEqual("openings" not in front[ref].get("fit", {"openings": []}), covered, ref)
        for ref, near in (("K5", "X5"), ("K7", "K7"), ("K8", "X8")):
            self.assertTrue(leaves_open(front[ref], [front[near]]), ref)
        for i in range(6):
            part = (rear if i % 2 else front)[f"D{i}"]
            fit, (stem, other) = part["fit"], [p[:2] for p in pad_geometry(part)][::-1]
            self.assertEqual(fit["evidence"], "drilled-fab-round", i)
            self.assertAlmostEqual(fit["width"], 2.6, delta=0.03)
            self.assertLess(hypot(fit["offsetX"] - stem[0], fit["offset"] - stem[1]), 0.01, i)
            self.assertGreater(hypot(fit["offsetX"] - other[0], fit["offset"] - other[1]), 4.9, i)
        fit = front["C1"]["fit"]
        self.assertEqual((fit["evidence"], fit["offset"]), ("drilled-fab-round", 0))
        self.assertAlmostEqual(fit["width"], 8, delta=0.03)
        self.assertAlmostEqual(fit["offsetX"], 2.5, places=3)

    def test_kicad_never_takes_the_dot_beside_a_part_as_its_case(self):
        def diode(ref, place, back):
            side, m = ("B", -1) if back else ("F", 1)
            pads = "".join(
                f'(pad "{i}" smd rect (at {x} 0 {place[2]}) (size 1.8 1.6) (layers "{side}.Cu" "{side}.Mask"))'
                for i, x in ((1, -2), (2, 2))
            )
            corners = [(-2.2, -1.3 * m), (2.2, -1.3 * m), (2.2, 1.3 * m), (-2.2, 1.3 * m)]
            ink = "".join(segment(p, q, side + ".SilkS") for p, q in zip(corners, corners[1:] + corners[:1]))
            shape = footprint("Lab:SMA_L4.4-W2.6", ref, place, [], disc=(-2.7, 1.6, 0.03), back=back)
            return shape[:-1] + pads + ink + ")"

        places = [(angle, back) for back in (False, True) for angle in (0, 90, 37)]
        parts = [diode(f"D{i}", (20 + 20 * i, 20, angle), back) for i, (angle, back) in enumerate(places)]
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "board.kicad_pcb").write_text(HEADER + "\n".join(parts) + ")")
            run = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], check=True, capture_output=True)
        board = json.loads(run.stdout)["board"]
        for i, (angle, back) in enumerate(places):
            face = board["back"] if back else board
            fits = {p["reference"]: p.get("fit") for p in face["parts"]}
            body = fits[f"D{i}"]
            self.assertIsNotNone(body, (angle, back))
            for key, value in dict(width=4.4, height=2.6, offsetX=0, offset=0).items():
                self.assertAlmostEqual(body[key], value, delta=0.02, msg=(angle, back, key))

    def test_kicad_keeps_an_led_that_is_drawn_open_on_both_faces(self):
        parts, places = [], [(angle, back) for back in (False, True) for angle in (0, 90, 37)]
        for i, (angle, back) in enumerate(places):
            m, side = (-1, "B") if back else (1, "F")
            ink = ""
            for start in (20, 200):
                ends = [(1.27 + 1.9 * cos(radians(start + a)), 1.9 * m * sin(radians(start + a))) for a in (0, 65, 130)]
                spots = " ".join(f"({word} {x} {y})" for word, (x, y) in zip(("start", "mid", "end"), ends))
                ink += f'(fp_arc {spots} (stroke (width 0.1) (type solid)) (layer "{side}.SilkS"))'
            parts.append(footprint("Lab:LED-3MM", f"D{i}", (20 + 20 * i, 20, angle), [(0, 0), (2.54, 0)], back=back, extra=ink))
        # The second lead of a neighbour under the flange shows that the LED does not lie there.
        lone = footprint("Lab:LED-3MM", "D9", (20, 60, 0), [(0, 0), (2.54, 0)], extra=ink.replace("B.SilkS", "F.SilkS"))
        parts += [lone, footprint("Lab:Thing", "X9", (21.27, 61.2, 0), [(0, 0)])]
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "board.kicad_pcb").write_text(HEADER + "\n".join(parts) + ")")
            run = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], check=True, capture_output=True)
        board = json.loads(run.stdout)["board"]
        for i, (angle, back) in enumerate(places):
            fits = {p["reference"]: p.get("fit") for p in (board["back"] if back else board)["parts"]}
            evidence, *actual = size(fits[f"D{i}"])
            self.assertEqual(evidence, "drilled-silk-round")
            for a, b in zip(actual, (3, 3, -1.27 if back else 1.27, 0)):
                self.assertAlmostEqual(a, b, delta=0.01, msg=(angle, back))
        self.assertIsNone({p["reference"]: p for p in board["parts"]}["D9"].get("fit"))

    def test_a_neighbour_never_removes_a_body_that_the_drawing_gives(self):
        def smd(number, x, y, size=1.0, back=False):
            layers = '"B.Cu" "B.Mask"' if back else '"F.Cu" "F.Mask"'
            return f'(pad "{number}" smd rect (at {x} {y}) (size {size} {size}) (layers {layers}))'

        def drilled(number, x, y, kind="thru_hole", drill=0.6):
            return f'(pad "{number}" {kind} circle (at {x} {y}) (size 0.6 0.6) (drill {drill}) (layers "*.Cu" "*.Mask"))'

        def slotted(number, x, y, width, height, angle=0):
            size = f"(size {width + 0.4} {height + 0.4}) (drill oval {width} {height})"
            return f'(pad "{number}" thru_hole oval (at {x} {y} {angle}) {size} (layers "*.Cu" "*.Mask"))'

        thermal = smd(9, 0, 0, 3, back=True) + drilled(9, -0.5, 0) + drilled(9, 0.5, 0) + smd(1, 2.5, 0, back=True)
        peg = drilled("", 0, 0, "np_thru_hole") + smd(1, 1.5, 0, back=True)
        chip = smd(1, -0.9, 0) + smd(2, 0.9, 0)
        shell = smd("SH", 0, 2, back=True) + drilled("SH", 0, 0) + smd(1, 1.5, 0, back=True)
        # An ESP32 module has its thermal land in nine parts, with a small via between each two of them.
        parted = "".join(smd(39, 1.4 * i, 1.4 * j, 0.9, back=True) for i in (-1, 0, 1) for j in (-1, 0, 1))
        parted += "".join(drilled(39, 1.4 * i, 0.7 * j, drill=0.2) for i in (-1, 0, 1) for j in (-1, 1))
        beside = smd(1, 0, 2, back=True)
        display = dict(spots=[(x, y) for y in (0, 15) for x in (0, 2.5, 5, 7.5)], box=(-3, -5, 11, 20))
        dip = dict(spots=[(x, y) for x in (0, 15) for y in (0, 2.5, 5, 7.5)], box=(0.3, -2, 14.7, 9.5))
        relay = dict(spots=[(0, 0), (2, 6), (14, 6), (14, -5), (2, -6)], box=(-1.5, -7.5, 17.5, 8.5))
        header = [(0, 0), (2.54, 0)]
        kept = [
            ("Lab:CA56-12EWA", "U", display, (3, 7), dict(spots=header)),
            ("Lab:CA56-12EWA", "U", display, (3, 7), dict(spots=header, back=True)),
            ("Lab:CA56-12EWA", "U", display, (3, 7), dict(spots=[], back=True, extra=thermal)),
            ("Lab:CA56-12EWA", "U", display, (3, 7), dict(spots=[], back=True, extra=peg)),
            ("Lab:DIP-8_W15mm", "U", dip, (7, 4), dict(spots=[], extra=chip)),
            ("Lab:R_Axial", "R", dict(spots=[(0, 0), (12, 0)]), (6, 0), dict(spots=[], extra=chip)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=thermal)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=peg)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=parted)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=beside + slotted(1, 0, 0, 1.3, 0.3, 37))),
        ]
        bare = [
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], extra=chip)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=header, back=True)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=shell)),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=beside + drilled(1, 0, 0, drill=0.4))),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=beside + slotted(1, 0, 0, 0.45, 1.3, 37))),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=beside + drilled(2, 0, 0, drill=0.3))),
            ("Lab:Relay_SPDT", "K", relay, (8, 0), dict(spots=[], back=True, extra=smd(1, 0, 0, 3, back=True) + drilled(2, 0, 0))),
        ]
        parts, expected = [], {}
        for i, (name, letter, shape, (dx, dy), other) in enumerate(kept + bare):
            for back in (False, True):
                ref = f"{letter}{100 + 2 * i + back}"
                x, y = 20 + 45 * (i % 4), 20 + 45 * (i // 4) + 190 * back
                other_back = other.get("back", False) != back
                extra = other.get("extra", "")
                if back:
                    extra = extra.replace('"F.', '"#.').replace('"B.', '"F.').replace('"#.', '"B.')
                parts.append(footprint(name, ref, (x, y, 0), **shape, back=back))
                neighbour = footprint("Lab:Thing", f"X{ref}", (x + dx, y + (-dy if back else dy), 0), other["spots"], back=other_back)
                parts.append(neighbour[:-1] + extra + ")")
                expected[ref] = i < len(kept)
        for order in (parts, parts[::-1]):
            with tempfile.TemporaryDirectory() as folder:
                header_text = HEADER.replace("(end 200 120)", "(end 220 400)")
                Path(folder, "board.kicad_pcb").write_text(header_text + "\n".join(order) + ")")
                run = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], check=True, capture_output=True)
            board = json.loads(run.stdout)["board"]
            faces = [{p["reference"]: p for p in face["parts"]} for face in (board, board["back"])]
            for ref, covered in expected.items():
                (face,) = (f for f in faces if f[ref]["mounted"])
                self.assertEqual("openings" not in face[ref].get("fit", {"openings": []}), covered, ref)
                self.assertTrue(covered or leaves_open(face[ref], [face[f"X{ref}"]]), ref)


if __name__ == "__main__":
    unittest.main()
