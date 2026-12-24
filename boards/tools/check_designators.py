"""Check which hand-written references count as a kind of part, and which bodies only they give."""

from pathlib import Path
import sys
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_key_socket import LANDS, RINGS
from check_key_socket import written as socketed
from check_key_switch import CONTACTS, MIDDLE, mirrored
from check_key_switch import written as soldered
from check_leadless import imported, land, leaves_open, placed, points, rectangle, written
from check_other_side import by_name, model
from check_other_side import case as case_below
from check_other_side import imported as previewed
from check_other_side import written as on_both_faces
from designators import designator
from families import family, relabelled, texts
from reconstruct import reconstruct

AXIAL = "Lab:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal"
WIDE = [land(1, 0, 0, 1.6, 1.6, 0.8), land(2, 7.62, 0, 1.6, 1.6, 0.8)]
# A case that leaves both holes free, with its leads.
FREE = [*rectangle(0.66, -1.25, 6.96, 1.25), [(0, 0), (0.66, 0)], [(7.62, 0), (6.96, 0)]]
# A clip that holds one end of a battery, drawn as KiCad does.
CLIP = [land(1, x, y, 2.6, 2.6, 1.8) for x, y in ((0, 0), (7.62, -2.54), (7.62, 2.54))]
OUTLINE = [[(-3.6, -4.4), (-0.1, -4.4), (-0.1, -5.6), (9.4, -5.6), (9.4, 5.6), (-0.1, 5.6), (-0.1, 4.4), (-3.6, 4.4), (-3.6, -4.4)]]
LETTERS = ("U", "IC", "R", "RN", "C", "D", "LED", "Q", "L", "K", "RL", "SW", "F", "T", "Y", "BZ", "LS")


def lands(points, width, height, drill=0):
    return [land(n, x, y, width, height, drill) for n, (x, y) in enumerate(points, 1)]


SMA = "Diode_SMD:D_SMA", [land(1, -2, 0, 2.5, 1.8), land(2, 2, 0, 2.5, 1.8)]
CORNERS = [(-0.85, 0.65), (0.85, 0.65), (0.85, -0.65), (-0.85, -0.65)]
SWITCH = lands([(-4.305, -1.27), (-4.305, 1.27), (4.305, 1.27), (4.305, -1.27)], 2.44, 1.12)
SLIDES = [
    [(-3.89, -3.63), (4.89, -3.63), (4.89, 3.63), (-4.89, 3.63), (-4.89, -2.63), (-3.89, -3.63)],
    *(line for y in (-1.27, 1.27) for line in rectangle(-2.03, y - 0.635, 2.03, y + 0.635)),
]
DUAL = lands([(x, y) for x in (-1.4, 1.4) for y in (-0.975, -0.325, 0.325, 0.975)], 0.8, 0.35)
# Parts with a body that the rules for what the label stands for would change, with that body.
KEPT = (
    ("Q_XTAL", "Oscillator:Oscillator_SMD_SeikoEpson_SG210-4Pin_2.5x2.0mm", lands(CORNERS, 1.1, 0.9), rectangle(-1.25, -1, 1.25, 1), [], ("crystal", None, 2.5, 2)),
    ("U_BTN", "Lab:SW_DIP_SPSTx02_Slide_9.78x7.26mm_W8.61mm_P2.54mm", SWITCH, SLIDES, [], ("neutral", None, 9.78, 7.26)),
    ("U_REG", "Lab:Zed", DUAL, rectangle(-1.5, -1.5, 1.5, 1.5), [], ("neutral", None, 3, 3)),
)


def drawn(lines, side="F"):
    """Write the fabrication drawing of a part, as KiCad stores it."""
    flip = -1 if side == "B" else 1
    return "".join(
        f'(fp_line (start {a} {flip * b}) (end {c} {flip * d}) (stroke (width 0.1) (type solid)) (layer "{side}.Fab"))'
        for line in lines for (a, b), (c, d) in zip(line, line[1:])
    )  # fmt: skip


def labelled(part, description="", models=()):
    part.setdefault("layout", dict(role="unknown"))
    return relabelled(part, texts(part["reference"], part["package"], "", description, "", list(models), []))


def read(reference, name, *details):
    found = labelled(placed(name, [], ref=reference), *details)
    return found and found[0]["reference"]


def body(reference, name, pads, fab=(), silk=()):
    """Fit a body by the drawn rules under what a label stands for, or under a reference that is none."""
    part = placed(name, pads, ref=reference)
    part = (labelled(part) or [part])[0]
    return reconstruct(part, points(fab), [], points(silk))


class DesignatorTest(unittest.TestCase):
    def test_a_label_after_the_letters_leaves_the_kind(self):
        for reference, kind in (
            ("R_Q1_GATE_1", "R1"), ("D_ESC_1", "D1"), ("D_@1", "D1"), ("R?", "R1"), ("FB__3V3", "FB1"), ("IC_µC", "IC1"), ("RV_VOL", "RV1"),
            *((f"{letters}_A", f"{letters}1") for letters in LETTERS),
        ):  # fmt: skip
            self.assertEqual(designator(reference), kind)

    def test_other_references_stay_as_they_are(self):
        for reference in (
            "R1", "R12_A", "TP_GND", "J_OUT", "H_PLATE", "MH_1", "JP_1", "S_CLK", "MX_ESC", "RE_3_1", "REF**", "G***", "U$1", "D-SUB",
            "U-BLOX", "R 10k", "R", "R_", "R_*", "R?1", "r_1", "USB_C", "RESET", "LOGO_1", "10k", "",
        ):  # fmt: skip
            self.assertEqual(designator(reference), reference)
            self.assertIsNone(read(reference, "Lab:Zed"), reference)

    def test_names_that_state_another_type_leave_a_label_no_meaning(self):
        for reference, name, kind in (
            ("R_ENC", "Rotary_Encoder:RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm", "switch"),
            ("L_LED", "LED_THT:LED_D3.0mm", "led"),
            ("L_JACK_X", "Connector_Audio:Jack_3.5mm_CUI_SJ-3523-SMT_Horizontal", "socket"),
            ("R_BTN_X", "Button_Switch_SMD:SW_SPST_TL3342", "switch"),
            ("L_BTN_X", "Button_Switch_THT:SW_PUSH_6mm", "switch"),
            ("U_FL", "Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical", "socket"),
            ("C_BAT", "Battery:BatteryClip_Keystone_54_D16-19mm", "socket"),
        ):
            self.assertIsNone(read(reference, name), reference)
            said = family(texts(reference, name, "", "", "", [], []))
            self.assertEqual(said.kind, kind, reference)
        # The name of the only model counts as well.
        self.assertIsNone(read("R_ENC", "Lab:Zed", "", ["Rotary_Encoder.step"]))

    def test_names_that_allow_the_letters_leave_them(self):
        for reference, name in (
            ("D_TVS", "Diode_SMD:D_SMA"), ("LED_A", "LED_SMD:LED_0603_1608Metric"), ("U_ESP", "Lab:Module_Zed"),
            ("RL_1", "Lab:Relay_SPDT_Zed"), ("Q_1", "Package_TO_SOT_THT:TO-92_Inline"), ("R_ENC", "Resistor_SMD:R_0603_1608Metric"),
        ):  # fmt: skip
            self.assertEqual(read(reference, name), reference.partition("_")[0] + "1", reference)
        # Descriptions often mention what a part works with.
        self.assertEqual(read("U_USB", "Lab:Zed", "USB to serial converter"), "U1")


class BodyTest(unittest.TestCase):
    def test_every_letter_lets_a_drawing_give_the_case(self):
        for letters in LETTERS:
            named = body(f"{letters}_A", "Lab:Zed", WIDE, FREE)
            self.assertIsNotNone(named, letters)
            self.assertEqual(named, body(f"{letters}1", "Lab:Zed", WIDE, FREE), letters)
        for reference in ("TP_1", "J_1", "H_1", "MH_1", "LOGO_1", "S_1"):
            self.assertIsNone(body(reference, AXIAL, WIDE, FREE), reference)

    def test_the_letters_without_such_a_case_have_their_own_use(self):
        chip = [land(1, -0.825, 0, 0.8, 0.95), land(2, 0.825, 0, 0.8, 0.95)]
        self.assertEqual(body("FB_3V3", "Lab:R0603", chip)["kind"], "inductor")
        pins = [land(1, 0, 0, 1.4, 1.4, 0.8), land(2, 2.5, 2.5, 1.4, 1.4, 0.8), land(3, 5, 0, 1.4, 1.4, 0.8)]
        around = rectangle(-2, -2, 7, 5)
        self.assertEqual(body("RV_VOL", "Lab:Potentiometer_Zed", pins, around)["width"], 9)
        self.assertIsNone(body("VOL", "Lab:Potentiometer_Zed", pins, around))

    def test_two_holes_under_a_label_are_no_part(self):
        holes = [land(1, 0, 0, 1.6, 1.6, 0.8), land(2, 5.08, 0, 1.6, 1.6, 0.8)]
        for letters in "RCLD":
            self.assertEqual(body(f"{letters}1", "Lab:Zed", holes)["evidence"], "drilled-pair")
            for name in ("Lab:Zed", ""):
                self.assertIsNone(body(f"{letters}_MOTOR", name, holes), letters)

    def test_two_lands_under_a_label_without_a_name_are_no_part(self):
        lands = [land(1, -0.825, 0, 0.8, 0.95), land(2, 0.825, 0, 0.8, 0.95)]
        self.assertIsNotNone(body("R1", "", lands))
        self.assertIsNone(body("R_OUT", "", lands))

    def test_a_jumper_in_the_label_keeps_its_role(self):
        part = placed(AXIAL, WIDE, ref="R_JUMPER")
        part["layout"] = dict(role="jumper")
        self.assertIsNone(labelled(part))

    def test_a_part_on_the_other_face_is_read_the_same_way(self):
        pads = [dict(p, at=(p["at"][0] - 3.81, p["at"][1])) for p in WIDE]
        lines = [[(x - 3.81, y) for x, y in line] for line in FREE]
        self.assertIsNone(case_below("Lab:Zed", pads, fab=lines, ref="R_GATE"))
        found = case_below("Lab:Zed", pads, fab=lines, ref="R_GATE", labelled=True)
        self.assertIsNotNone(found)
        self.assertEqual(found, case_below("Lab:Zed", pads, fab=lines, ref="R1"))
        self.assertIsNone(case_below("Lab:Zed", pads, fab=lines, ref="R1", labelled=True))


class ImportTest(unittest.TestCase):
    def test_a_label_gives_a_body_where_nothing_else_does(self):
        parts = []
        for i, back in enumerate((False, True)):
            y = 12 + 24 * i
            holes = [WIDE[0], land(2, 5.08, 0, 1.6, 1.6, 0.8)]
            parts += [
                written(AXIAL, f"R_GATE_{i}", WIDE, FREE, [], (10, y), 0, back), written(AXIAL, f"GATE_{i}", WIDE, FREE, [], (30, y), 0, back),
                written("Lab:Zed", f"D_IN_{i}", holes, [], [], (50, y), 0, back), written(SMA[0], f"D_TVS_{i}", SMA[1], [], [], (70, y), 0, back),
                written("Lab:BatteryClip_Zed", f"C_BAT_{i}", CLIP, OUTLINE, [], (90, y), 0, back),
            ]  # fmt: skip
        board = imported(parts)
        for i in (0, 1):
            fit = {ref: board[f"{ref}_{i}"][0].get("fit") for ref in ("R_GATE", "GATE", "D_IN", "D_TVS", "C_BAT")}
            self.assertEqual((fit["R_GATE"]["width"], fit["R_GATE"]["height"]), (6.3, 2.5))
            self.assertEqual(fit["D_TVS"]["evidence"], "standard-size")
            self.assertEqual((fit["D_IN"], fit["C_BAT"]), (None, None))
            self.assertTrue(leaves_open(board[f"GATE_{i}"][0]))

    def test_a_label_changes_no_body_that_the_part_has_without_it(self):
        board = imported([written(name, ref, pads, fab, silk, (15 + 25 * i, 15), 0, False) for i, (ref, name, pads, fab, silk, _) in enumerate(KEPT)])
        for ref, *_, wanted in KEPT:
            fit = board[ref][0]["fit"]
            self.assertEqual((fit["kind"], fit.get("type"), round(fit["width"], 2), round(fit["height"], 2)), wanted, ref)

    def test_the_holes_of_a_key_go_before_its_label(self):
        holes, around = (MIDDLE, *RINGS), drawn(rectangle(-7, -7, 7, 7))
        for letters in ("SW", "U", "KEY"):
            board = previewed([
                socketed(f"{letters}_A", (20, 20), holes, extra=around),
                socketed(f"{letters}_B", (50, 20), mirrored(holes), below=False, lands=mirrored(LANDS), extra=around),
            ])  # fmt: skip
            front, rear = by_name(board), by_name(board["back"])
            for near, far, ref in ((rear, front, f"{letters}_A"), (front, rear, f"{letters}_B")):
                self.assertEqual((near[ref]["mounted"], near[ref]["fit"]["type"]), (True, "socket"), ref)
                self.assertIsNone(far.get(ref, {}).get("fit"), ref)

    def test_two_places_for_one_key_stay_empty_under_a_label(self):
        keys = [soldered(ref, (x, 20), (MIDDLE, *CONTACTS)) for ref, x in (("SW_A", 20), ("SW_B", 34), ("SW_C", 60))]
        front = by_name(previewed(keys))
        self.assertEqual([ref for ref in ("SW_A", "SW_B", "SW_C") if "fit" in front[ref]], ["SW_C"])

    def test_a_label_gives_a_body_on_the_face_that_the_model_shows(self):
        chip = [land(1, -0.85, 0, 0.9, 0.95), land(2, 0.85, 0, 0.9, 0.95)]
        parts = [
            on_both_faces(ref, (20 + 20 * i, 20), 0, False, chip, [(model(), "offset")], "Lab:R0603")
            for i, ref in enumerate(("R_GATE", "R1", "GATE"))
        ]
        ref, name, pads, fab, _, (kind, _, width, height) = KEPT[0]
        parts.append(on_both_faces(ref, (80, 20), 0, False, pads, [(model(), "offset")], name, drawn(fab) + drawn(fab, "B")))
        board = previewed(parts)
        front, rear = by_name(board), by_name(board["back"])
        self.assertIsNotNone(rear["R_GATE"]["fit"])
        self.assertEqual(rear["R_GATE"]["fit"], rear["R1"]["fit"])
        self.assertNotIn("fit", rear["GATE"])
        self.assertEqual([rear[ref]["fit"][key] for key in ("kind", "width", "height")], [kind, width, height])
        for ref in ("R_GATE", "R1", "GATE"):
            self.assertEqual((front[ref]["mounted"], front[ref].get("fit")), (False, None), ref)


if __name__ == "__main__":
    unittest.main()
