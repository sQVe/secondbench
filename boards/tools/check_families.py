"""Check the types that words give to plain cases, from invented names that do and do not state a family."""

from pathlib import Path
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from check_leadless import imported, land, placed, points, rectangle, written
from families import family, texts, typed
from reconstruct import pad_geometry


def said(reference, name="X1", value="", description="", tags="", models=(), fields=()):
    return family(texts(reference, f"Lab:{name}", value, description, tags, list(models), list(fields)))


def kind(*arguments, **options):
    found = said(*arguments, **options)
    return found and found.kind


def case(shape="through", width=8, height=6, evidence="drilled-fab"):
    return dict(kind=shape, evidence=evidence, width=width, height=height, offsetX=0, offset=0)


def give(pads, fit, *arguments, **options):
    """Type a case of a part that has these pads."""
    reference, name = arguments[0], arguments[1] if len(arguments) > 1 else "X1"
    part = placed(f"Lab:{name}", pads, ref=reference)
    return typed(part, fit, said(*arguments, **options), pad_geometry(part))


PINS = [land(1, -2.5, 0, 1.8, 1.8, 1), land(2, 2.5, 0, 1.8, 1.8, 1)]
# The leads of this chip leave through its left and right walls.
WINGS = [land(1, -2, -1, 1, 0.6), land(2, -2, 1, 1, 0.6), land(3, 2, 0, 1, 0.6)]
WING_CASE = case("neutral", 2.6, 3, "fabrication")
ENDS = [land(1, -1, 0, 0.8, 1), land(2, 1, 0, 0.8, 1)]
END_CASE = case("neutral", 2, 1.2, "fabrication")


class WordsTest(unittest.TestCase):
    def test_words_name_a_type(self):
        for expected, *arguments in (
            ("socket", "J4", "TerminalBlock_Zed_1x02_P5.00mm"), ("socket", "J4", "1X04_SCREW"),
            ("socket", "J4", "Phoenix_Contact_ZED_5"), ("header", "J4", "Box_Header_2x05"),
            ("socket", "BT1", "BatteryHolder_Zed_1x2032"), ("socket", "J4", "Zed", "RJ45"),
            ("through", "K2", "Relay_SPST_Zed"), ("switch", "SW3", "SPDT_9x4mm"), ("switch", "S3", "SW_Zed"),
            ("led", "D9", "LED_D5.0mm"), ("chip", "D9", "D_SOT-23_Zed"), ("chip", "U3", "SOT223"),
            ("chip", "Q3", "D-PAK_TO252AA"), ("through", "Q3", "TO-220-3"), ("leadless", "U3", "Zed_VQFN"),
            ("crystal", "Y1", "Zed", "", "Miniature Clock Oscillator"), ("inductor", "FB2", "Zed", "", "Ferrite bead"),
            ("module", "U3", "Converter_ACDC_Zed"), ("socket", "J4", "DSUB-9_Female"), ("header", "J4", "Zed", "DE9_Plug"),
            ("plug", "J4", "USB_A_Plug"), ("leadless", "MK1", "Zed", "", "MEMS microphone"),
        ):  # fmt: skip
            self.assertEqual(kind(*arguments), expected, arguments)

    def test_only_whole_words_count(self):
        for reference, name in (
            ("J4", "Terminalblocker"), ("J4", "Screwdriver"), ("SW3", "Swamp"), ("SW3", "Buttonwood"), ("D9", "Sealed"),
            ("D9", "Ledge"), ("U3", "Person-8"), ("U3", "Masot-23"), ("K2", "Relayed"), ("Y1", "Crystalline"),
            ("J4", "Prusb"), ("J4", "Bncd"), ("U3", "Modular"), ("U3", "Stop-8"), ("U3", "Auto-220"),
        ):  # fmt: skip
            self.assertIsNone(said(reference, name), name)

    def test_contacts_of_a_relay_do_not_make_it_a_switch(self):
        self.assertEqual(said("K2", "Relay_SPST")[:2], ("relay", "through"))
        self.assertEqual(kind("X9", "Relay_SPST"), None)
        self.assertEqual(kind("SW3", "SPST_Zed"), "switch")

    def test_words_that_name_two_types_give_none(self):
        for arguments in (
            ("J4", "1X08_SCREW", "", "PIN HEADER"), ("J4", "BoxHeader_USB"), ("J4", "DSUB-9_Male_Female"), ("J4", "DSUB-9"),
            ("U3", "SOT-23_QFN"), ("U3", "5X6", "", "", "PQFN DFN SON LFPAK SOT669"), ("U3", "DIP-14", "", "SOIC-14"),
            ("U3", "DIP-8_Socket"), ("U3", "Zed", "", "LGA module"), ("X1", "Oscillator_Socket"),
        ):  # fmt: skip
            self.assertIsNone(said(*arguments), arguments)

    def test_oscillator_in_a_chip_package_is_no_crystal_can(self):
        for name in ("TSOT-23-5", "SOT-23-5"):
            self.assertIsNone(said("Y1", name, "", "Silicon oscillator"), name)

    def test_families_of_one_type_give_the_type_without_a_name(self):
        self.assertEqual(said("J4", "USB_JST")[:2], ("", "socket"))

    def test_designator_must_allow_the_type(self):
        for reference, *words in (
            ("U3", "Zed", "LED driver"), ("J4", "Zed", "LED"), ("U3", "Zed", "", "USB switch"), ("R4", "Zed", "USB"),
            ("J4", "Zed", "SWITCH"), ("J4", "Zed", "Relay"), ("C4", "Zed", "BNC"), ("U3", "Zed", "", "crystal oscillator"),
            ("FL1", "Zed", "", "Common mode choke for USB data lines"), ("GPS1", "Zed", "", "GPS receiver, USB"),
            ("FL1", "Zed", "", "filter for a switch"),
        ):  # fmt: skip
            self.assertIsNone(said(reference, *words), words)

    def test_side_remarks_do_not_name_a_part(self):
        self.assertEqual(kind("U3", "SOT-223", "", "module CMS SOT223 4 pins"), "chip")
        self.assertIsNone(said("U3", "Zed", "", "Buck converter module"))
        self.assertIsNone(said("J4", "Zed", "", "holes for the mounting screw"))
        self.assertIsNone(said("J4", "PhoenixContact_ZED", "", "Phoenix Contact connector"))
        self.assertIsNone(said("U3", "Adapter_SOT-23"))
        self.assertIsNone(said("J4", "Zed", "", "see https://example.com/usb/jack.html www.usb.example terminal_block.pdf"))
        self.assertIsNone(family(texts("J4", "USB_Jack:Zed", "", "", "", [], [])))

    def test_only_a_single_model_names_the_part(self):
        self.assertEqual(kind("U3", models=[r"${LIB}\zed.3dshapes\QFN_Zed.STEP"]), "leadless")
        self.assertEqual(kind("U3", models=["a/QFN_Zed.step.gz"]), "leadless")
        self.assertIsNone(said("U3", models=["a/zed.wrl", "a/QFN-28.wrl"]))
        self.assertIsNone(said("U3", models=["QFN-28/zed.wrl"]))

    def test_stated_fields_count_by_their_name(self):
        for name in ("Description", "Description_1", "CATEGORY", "Manufacturer", "MF", "Package", "Case/Package"):
            self.assertEqual(kind("U3", fields=[(name, "VQFN-32")]), "leadless", name)
        for name in ("Note", "Datasheet", "Alternative Description", "Descriptions", "Field4"):
            self.assertIsNone(said("U3", fields=[(name, "VQFN-32")]), name)
        self.assertIsNone(said("U3", "SOT-223", fields=[("Description", "QFN-20")]))

    def test_only_a_push_button_is_pushed(self):
        for name in ("SW_Push_SPST", "Button_4x3", "Tactile_Zed"):
            self.assertTrue(said("SW3", name).pushed, name)
        for name in ("SW_SPDT_Slide", "Button_Slide", "SW_Push_DPDT", "Tactile_Horizontal", "SW_Zed", "Joystick_Button"):
            self.assertFalse(said("SW3", name).pushed, name)

    def test_long_text_is_cut_and_stays_cheap(self):
        self.assertIsNone(said("J4", "Zed", "", "x " * 100 + "terminal block"))
        self.assertIsNone(said("U3", fields=[("Note", "")] * 64 + [("Package", "QFN")]))
        hostile = ("a" * 500_000, "terminal-" * 50_000, "micro_" * 50_000, "- _" * 90_000, "\\" * 90_000, "a.b" * 90_000)
        start = perf_counter()
        for text in hostile:
            for reference in ("J4", "U3", "SW3"):
                read = texts(reference, text, text, text, text, [text], [("Description", text)] * 5_000)
                self.assertLess(sum(map(len, read.names + read.words)), 2_500)
                family(read)
        self.assertLess(perf_counter() - start, 1)


class ShapeTest(unittest.TestCase):
    def test_drilled_parts_keep_their_plain_shape(self):
        for expected, *arguments in (
            ("socket", "J4", "TerminalBlock_Zed"), ("switch", "SW3", "SW_Push"), ("led", "D9", "LED_D5.0mm"),
            ("header", "J4", "Box_Header"), ("crystal", "Y1", "HC-49"), ("module", "U3", "Converter_ACDC"),
        ):  # fmt: skip
            self.assertEqual(give(PINS, case(), *arguments), dict(case(), type=expected), arguments)

    def test_slide_switch_keeps_its_plain_shape_and_a_button_gets_its_cap(self):
        plain = case("neutral", 7, 3, "case-frame")
        self.assertEqual(give(ENDS, plain, "SW3", "SW_SPDT_Slide"), dict(plain, type="switch"))
        self.assertEqual(give(ENDS, plain, "SW3", "Button_7x3"), dict(plain, kind="switch"))

    def test_flat_part_takes_the_shape_that_its_lands_prove(self):
        self.assertEqual(give(WINGS, WING_CASE, "U3", "SOT-223"), dict(WING_CASE, kind="chip", axis=0))
        turned = [dict(p, at=p["at"][::-1], size=p["size"][::-1]) for p in WINGS]
        upright = case("neutral", 3, 2.6, "fabrication")
        self.assertEqual(give(turned, upright, "D9", "SOT23-3"), dict(upright, kind="chip", axis=1))
        self.assertEqual(give(ENDS, END_CASE, "FB2", "Ferrite"), dict(END_CASE, kind="inductor", axis=0))
        self.assertEqual(give(ENDS, END_CASE, "Y1", "Crystal"), dict(END_CASE, kind="crystal"))

    def test_lands_that_disagree_leave_the_shape_plain(self):
        under = [*WINGS, land(4, 0, 0, 1, 1)]
        beside = [*WINGS, land(4, 0, 2, 0.6, 1)]
        single = [p for p in WINGS if p["at"][0] < 0]
        for pads in (under, beside, single):
            self.assertEqual(give(pads, WING_CASE, "U3", "SOT-223"), dict(WING_CASE, type="chip"))
        away = [land(1, -3, 0, 0.8, 1), land(2, 3, 0, 0.8, 1)]
        for reference, name, expected in (("U3", "QFN", "leadless"), ("FB2", "Ferrite", "inductor"), ("Y1", "Crystal", "crystal")):
            self.assertEqual(give(away, END_CASE, reference, name), dict(END_CASE, type=expected))

    def test_viewer_keeps_a_package_that_it_draws_from_its_name(self):
        self.assertEqual(give(WINGS, WING_CASE, "Q3", "SOT23-3"), dict(WING_CASE, type="chip"))
        self.assertEqual(give(WINGS, WING_CASE, "D9", "D_SOT-23_Zed")["kind"], "chip")

    def test_mounting_must_allow_the_type(self):
        for reference, name in (("U3", "SOT-223"), ("U3", "QFN-8"), ("L3", "Inductor")):
            self.assertEqual(give(PINS, case(), reference, name), case(), name)
        self.assertEqual(give(WINGS, WING_CASE, "K2", "Relay"), WING_CASE)

    def test_known_types_and_missing_cases_stay(self):
        self.assertIsNone(give(PINS, None, "J4", "TerminalBlock_Zed"))
        known = case("socket")
        self.assertEqual(give(PINS, known, "J4", "Box_Header"), known)
        self.assertEqual(give(PINS, case(), "J4", "Zed"), case())
        rows = case("neutral", evidence="module-rows")
        self.assertEqual(give(ENDS, rows, "U3", "Module_Zed"), rows)


class KicadTest(unittest.TestCase):
    def test_import_reads_every_source_and_keeps_text_and_metal(self):
        frame = rectangle(-4, -3, 4, 3)
        secret = "LED for the attic lamp"

        def stating(reference, x, text):
            plain = written("Lab:Zed", reference, PINS, frame, [], (x, 20), 0, False)
            return plain.replace("(pad ", f"{text}\n(pad ", 1)

        hidden = f'(property "Description" "{secret}" (at 0 0) (layer "F.Fab") (hide yes))'
        stated = ("", f'(descr "{secret}")', '(tags "Blue LED")', hidden)
        parts = imported([stating(f"D{i + 1}", 20 + 20 * i, text) for i, text in enumerate(stated)])
        plain, *typed_parts = (parts[f"D{i + 1}"][0] for i in range(len(stated)))

        self.assertNotIn("type", plain["fit"])
        for part in typed_parts:
            self.assertEqual(part["fit"], dict(plain["fit"], type="led"), part["reference"])
        self.assertNotIn("attic", str(parts))


if __name__ == "__main__":
    unittest.main()
