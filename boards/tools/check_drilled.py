"""Cases of drilled parts, from invented drawings that do and do not support a body."""

import json
from math import cos, hypot, pi, sin
from pathlib import Path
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
from reconstruct import case_drawing, crowded, pad_geometry, reconstruct


def holes(*spots, size=1.8, drill=1.0):
    return [land(x, y, size, size, drill, str(i)) for i, (x, y) in enumerate(spots, 1)]


def drawn(name, ref, pads, fab, silk=()):
    return reconstruct(component(name, pads, ref), fab, [], silk)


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
            ("Lab:Varistor_Disc", "RV1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Fuse_PTC", "F1", PAIR, frame(-2, -2, 7, 2)),
            ("Lab:Crystal_Can", "Y1", PAIR, frame(-2, -2, 7, 2)),
        ):
            self.assertIsNone(drawn(name, ref, pads, fab), (name, ref))
            self.assertIsNone(drawn(name, ref, pads, [], fab), (name, ref))
        self.assertIsNone(reconstruct(dict(component("Lab:Relay_SPDT", RELAY, "K1"), mounted=False), RELAY_CASE, []))

    def test_upright_parts_stay_bare_in_every_family(self):
        upright = [*frame(-2.46, -3.15, 7.54, 1.25), points((-2.46, -1.88), (7.54, -1.88))]
        row = holes((0, 0), (2.54, 0), (5.08, 0), size=1.9, drill=1.1)
        for name, refs in (
            ("Lab:TO-220-3_Vertical", ("Q1", "U1", "D1")),
            ("Lab:TO-220AB", ("Q1", "U1", "D1")),
            ("Lab:Thermal_Switch_KSD-01F", ("S1",)),
            ("Lab:SW_Regulator_TO-220", ("S2",)),
            ("Lab:SW_Push_TO-220", ("S2",)),
            ("Lab:Relay_SPDT_Vertical", ("K1",)),
            ("Lab:TerminalBlock_X_1x03_P2.54mm_Vertical", ("J1",)),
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
        self.assertIsNone(drawn("Lab:LED_D5.0mm", "D1", PAIR, [circle(2.5, 0, 4)]))
        lying = [*frame(-2, 0.3, 7, 4), points((0, 0), (0, 0.3)), points((5, 0), (5, 0.3))]
        self.assertIsNone(drawn("Lab:LED_Rectangular", "D1", PAIR, lying))
        self.assertIsNotNone(drawn("Lab:LED_Rectangular_Horizontal_O1.27mm", "D1", PAIR, lying))
        for name, ref in (("Lab:R_Axial_Vertical", "R1"), ("Lab:D_DO-41_Vertical", "D1"), ("Lab:C_Axial_Vertical", "C1")):
            self.assertIsNone(drawn(name, ref, PAIR, [circle(0, 0, 1.3), points((0, 0), (5, 0))]), name)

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
            for word in ("Module Breakout Socket Holder Clip Board PCB Carrier OpenFrame Open_Frame Vertical TO-220").split():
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
        inner = frame(-1.2, -7.2, 17.2, 7.2)
        for reason, fab in (
            ("open", RELAY_CASE[1:]),
            ("two sizes", [*RELAY_CASE, *inner]),
            ("neighbour", [*RELAY_CASE, *frame(20, -5, 28, 5)]),
            ("open frame around it", [*RELAY_CASE, *frame(-4, -10, 20, 10)[1:]]),
            ("long stray line", [*RELAY_CASE, points((20, -9), (20, 9))]),
            ("only a dot", [circle(0, -3, 0.3)]),
            ("deep recess", [points((-1.5, -7.5), (17.5, -7.5), (17.5, 7.5), (12.5, 7.5), (12.5, 0), (6, 0), (6, 7.5),
                                    (-1.5, 7.5), (-1.5, -7.5))]),
            ("crossed", [points((-1.5, -7.5), (17.5, 7.5), (17.5, -7.5), (-1.5, 7.5), (-1.5, -7.5))]),
            ("nothing", []),
        ):  # fmt: skip
            self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", RELAY, fab), reason)

    def test_small_marks_do_not_change_the_case(self):
        dots = [circle(-3, y, 0.3) for y in (-7, -5)]
        self.assertEqual(drawn("Lab:Relay_SPDT_X", "K1", RELAY, [*RELAY_CASE, *dots])["width"], 19)
        many = [circle(-3, y, 0.3) for y in range(-7, 0)]
        self.assertIsNone(drawn("Lab:Relay_SPDT_X", "K1", RELAY, [*RELAY_CASE, *many]))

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
            ("two sizes", [circle(2.5, 0, 4), circle(2.5, 0, 5)]),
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
            ("open", "Lab:Relay_SPDT_X", "K1", RELAY, RELAY_CASE[1:]),
            ("unknown chip", "Lab:Thing", "U1", RELAY, RELAY_CASE),
            ("upright pair", "Lab:LED_D8", "D1", PAIR, [circle(2.5, 0, 4)]),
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
            self.assertEqual("fit" in front[ref], covered, ref)
        fit = front["C1"]["fit"]
        self.assertEqual((fit["evidence"], fit["offset"]), ("drilled-fab-round", 0))
        self.assertAlmostEqual(fit["width"], 8, delta=0.03)
        self.assertAlmostEqual(fit["offsetX"], 2.5, places=3)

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
            found = {p["reference"]: "fit" in p for p in [*board["parts"], *board["back"]["parts"]] if p["mounted"]}
            self.assertEqual({ref: found[ref] for ref in expected}, expected)


if __name__ == "__main__":
    unittest.main()
