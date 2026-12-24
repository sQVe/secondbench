"""Check the types that words give to plain cases, from invented names that do and do not state a family."""

from pathlib import Path
import sys
from time import perf_counter
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from check_leadless import imported, land, placed, points, quad, rectangle, written
from families import family, landed, suggested, texts, typed
from reconstruct import pad_geometry


def stated(reference, name="X1", value="", description="", tags="", models=(), fields=()):
    return texts(reference, f"Lab:{name}", value, description, tags, list(models), list(fields))


def said(*arguments, **options):
    return family(stated(*arguments, **options))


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
    def test_weak_signs_only_suggest_a_type(self):
        for reference, name, board, kind in (
            ("U2", "TRRS-PJ-320A", False, "socket"), ("L4", "LED_D3.0mm", False, "led"), ("J4", "1770940", False, "socket"),
            ("L4", "XFL4020", False, "inductor"), ("SW4", "CJS-1200", False, "switch"), ("Y4", "QX14", False, "crystal"),
            ("U4", "Pico", True, "module"), ("J4", "Pico", True, "socket"),
        ):  # fmt: skip
            self.assertEqual(suggested(texts(reference, f"Lab:{name}", "", "", "", [], []), board).kind, kind, name)
        for reference, name in (("U4", "Zed"), ("K4", "Zed"), ("Q4", "Zed"), ("U4", "USB_Switch")):
            self.assertIsNone(suggested(texts(reference, f"Lab:{name}", "", "", "", [], [])), name)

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
            ("J4", "1X08_SCREW_PLUG"), ("J4", "TerminalBlock_Zed_Pin_Header"), ("J4", "BoxHeader_USB"), ("J4", "DSUB-9_Male_Female"), ("J4", "DSUB-9"),
            ("U3", "SOT-23_QFN"), ("U3", "5X6", "", "", "PQFN DFN SON LFPAK SOT669"), ("U3", "DIP-14", "", "SOIC-14"),
            ("U3", "DIP-8_Socket"), ("U3", "Zed", "", "LGA module"), ("X1", "Oscillator_Socket"),
        ):  # fmt: skip
            self.assertIsNone(said(*arguments), arguments)

    def test_name_for_a_terminal_block_outweighs_a_symbol_for_a_pin_header(self):
        for name in ("Header_1x04_Screw_Lock", "Header_Screw_Hole", "Header_Screw_Flange", "Header_Screw-Mount"):
            self.assertNotEqual((said("J4", name, "", "male pin header") or ("", ""))[1], "socket", name)
        self.assertEqual(kind("J4", "DSUB-9_Screw_Hole", "", "Male"), "header")
        for name in ("1X08_SCREW", "TerminalBlock_Zed_1x02", "Zed_ScrewTerminal"):
            for words in (("", "PIN HEADER"), ("Male",), ("", "", "plug")):
                self.assertEqual(said("J4", name, *words)[:2], ("terminal", "socket"), (name, words))
        # Only the footprint's own name proves this, and only for contacts that hold a wire.
        for arguments in (
            ("J4", "Zed", "Screw terminal", "PIN HEADER"), ("J4", "Zed_Screwdriver", "Screw terminal", "PIN HEADER"),
            ("J4", "RJ45_Zed", "", "Male"), ("J4", "USB_JST_Zed", "", "PIN HEADER"),
        ):  # fmt: skip
            self.assertIsNone(said(*arguments), arguments)
        self.assertIsNone(said("J4", "Zed", "", "PIN HEADER", models=["TerminalBlock_Zed.step"]))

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

    def test_card_socket_numbered_as_a_chip_needs_its_own_name(self):
        for name in ("SDCARD_Zed", "MicroSD_Zed", "Nano-SIM_Zed", "Zed_Card_Socket"):
            self.assertEqual(said("U4", name)[:2], ("card", "socket"), name)
        for arguments in (
            ("U4", "Zed", "SD card"), ("U4", "Zed", "", "SD card reader"), ("U4", "SD_Card_Module"),
            ("U4", "SD_Card_QFN-32"), ("R4", "SD_Card"), ("UN4", "SD_Card"), ("U4", "USB_Zed"),
        ):  # fmt: skip
            self.assertIsNone(said(*arguments), arguments)
        self.assertIsNone(said("U4", models=["SD_Card.step"]))

    def test_slot_for_an_expansion_card_is_a_card_socket(self):
        for name in ("PCIESOCKET-X1", "PCIe_x16_Slot", "Zed_PCI_Express_Connector"):
            self.assertEqual(said("J4", name)[:2], ("card", "socket"), name)
        for arguments in (("J4", "PCIE_Zed"), ("U4", "Zed", "PCIe switch"), ("J4", "Zed", "PCIe signals")):
            self.assertIsNone(said(*arguments), arguments)

    def test_designator_that_states_no_kind_leaves_it_to_the_names(self):
        for expected, *arguments in (
            ("through", "VO", "Potentiometer_Zed"), ("chip", "STM32", "LQFP-48"), ("switch", "RESET", "SW_Push"),
            ("socket", "USB-C1", "USB_C_Receptacle"), ("led", "VD1", "LED_D5.0mm"), ("through", "BC337", "TO-92"),
            ("header", "DEBUG", "Box_Header_2x05"),
        ):  # fmt: skip
            self.assertEqual(kind(*arguments), expected, arguments)
        self.assertEqual(kind("VO", models=["a/Potentiometer_Zed.step"]), "through")
        self.assertEqual(kind("J4", "Audio_Jack_Header"), "socket")
        for arguments in (
            ("ID0", "Zed", "", "dip switch"), ("RESET", "Zed", "Push button"), ("DEBUG", "PinHeader_1x04", "", "male"),
            ("RESET", "Relay_SPST", "", "LED"), ("LINE", "Jack_Zed", "", "male"), ("LINE", "DSUB-9", "", ""),
            ("VO", "Potentiometer_Zed", "", "knob with LED"), ("VO", "Potentiometer_Socket"),
            ("BUZZER", "Buzzer_Header_1x02"), ("STATUS", "LED_Headers_1x03"), ("VO", "Potentiometer_Wires"),
            ("LINE", "Audio_Jack_Cable"), ("STATUS", "LED_Strip"), ("CARD", "MicroSD_Breakout"), ("VO", "Potentiometer_Wire"),
        ):  # fmt: skip
            self.assertIsNone(said(*arguments), arguments)
        # A usual designator that names another kind still refuses.
        for reference in ("U3", "J4", "R4", "C4", "SW3", "FL1", "GPS1", "HS1", "TP1", "l2", "mh1", "FID1", "JP1", "NT1", "ANT1", "H1"):
            self.assertIsNone(said(reference, "Zed_Buzzer"), reference)
        self.assertEqual(kind("BUZZ", "Zed_Buzzer"), "through")

    def numbered(self, *words, reference="J4", pads=None, **more):
        part = placed("Lab:Zed", pads or [land(i + 1, 3.81 * i, 0, 2, 2, 1) for i in range(4)])
        return family(stated(reference, *words, **more), pad_geometry(part), part["pads"])

    def test_known_part_number_whose_pins_agree_names_a_terminal_block(self):
        block = ("terminal", "socket")
        number = "691321300004"
        for words in (
            (number,), ("Zed", number), ("Zed", f"Wuerth {number}, 4 pins"), (f"J_Wurth_WR-TBL_{number}",),
            (f"Wuerth_{number}_P3.81mm", number), ("691322310004B",), ("691412320004MB",),
        ):  # fmt: skip
            self.assertEqual(self.numbered(*words)[:2], block, words)
        self.assertEqual(self.numbered(models=[f"a/{number}.step"])[:2], block)
        for turn in (lambda x, y: (y, x), lambda x, y: (-x, -y)):
            turned = [land(i + 1, *turn(3.81 * i, 1), 2, 2, 1) for i in range(4)]
            self.assertEqual(self.numbered(number, pads=turned)[:2], block)
        closed = [land(i + 1, 7.62 * i, 0, 2, 2, 1) for i in range(2)]
        self.assertEqual(self.numbered("691311400102", pads=closed)[:2], block)

    def test_each_part_number_states_its_own_pitch(self):
        numbers = {
            "691382000003": 2.5, "691321100003": 3.5, "691412220003": 7, "691321300003": 3.81, "691311400003": 7.62,
            "691311500003": 5.08, "691416600003": 10.16, "691311700003": 5, "691102810003": 10, "691242910003": 7.5,
        }  # fmt: skip
        for number, own in numbers.items():
            for pitch in numbers.values():
                pads = [land(i + 1, 0, pitch * i, 2, 2, 1) for i in range(3)]
                self.assertEqual(self.numbered(number, pads=pads) is not None, pitch == own, (number, pitch))

    def test_part_number_without_proof_names_nothing(self):
        for name in (
            "WR-TBL_Zed", "691361300004", "691381300004", "691399900004", "691900310004", "691329300004",
            "691321399004", "691321300204", "691321300", "6913213000040", "1691321300004", "x691321300004",
            "691321300004x", "691321300003", "691322110004", "61300411121", "691321300004_691322310004",
            "691321300004_691361300004",
        ):  # fmt: skip
            self.assertIsNone(self.numbered(name), name)
        number = "691321300004"
        self.assertIsNone(said("J4", number))
        self.assertIsNone(self.numbered(number, reference="U4"))
        self.assertIsNone(self.numbered(number, "", "Plug"))
        self.assertIsNone(self.numbered(f"{number}_Adapter"))
        self.assertIsNone(self.numbered("Zed", "", f"Mates with {number}"))
        self.assertIsNone(self.numbered("Zed", "", "", number))
        self.assertIsNone(self.numbered(fields=[("Manufacturer 1", number), ("MPN", number)]))

    def test_contacts_must_be_the_pins_that_a_part_number_promises(self):
        def row(count, pitch, drill=1, numbers=None):
            return [land(numbers[i] if numbers else i + 1, pitch * i, 0, 2, 2, drill) for i in range(count)]

        for pads in (
            row(3, 3.81), row(5, 3.81), row(4, 3.5), row(4, 3.81, 0), row(4, 3.81, 1, [1, 2, 3, 3]),
            [*row(4, 3.81), land("", 20, 0, 2, 2, 1)], [*row(3, 3.81), land(4, 7.62, 3.81, 2, 2, 1)],
        ):  # fmt: skip
            self.assertIsNone(self.numbered("691321300004", pads=pads), pads)
        single = [land(1, 0, 0, 2, 2, 1)]
        self.assertIsNone(self.numbered("691321300001", pads=single))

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
        hostile += ("691321300004 " * 40_000, "691" * 90_000, "6" * 500_000)
        part = placed("Lab:Zed", [land(i, 0.01 * i, 0, 2, 2, 1) for i in range(5_000)])
        crowd, lands = pad_geometry(part), part["pads"]
        start = perf_counter()
        for text in hostile:
            for reference in ("J4", "U3", "SW3"):
                read = texts(reference, text, text, text, text, [text], [("Description", text)] * 5_000)
                self.assertLess(sum(map(len, read.names + read.words)), 2_500)
                family(read, crowd, lands)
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


FLAT = case("neutral", 4.4, 4.4, "fabrication")


class LandsTest(unittest.TestCase):
    def seen(self, pads=None, fit=FLAT, reference="U3", drawing=(), **words):
        part = placed("Lab:Zed", pads or quad(count=6), ref=reference)
        return landed(stated(reference, **words), fit, pad_geometry(part), part["pads"], points(drawing))

    def test_lands_alone_name_a_leadless_chip(self):
        for reference in ("U3", "IC3", "q3"):
            self.assertEqual(self.seen(reference=reference)[:2], ("", "leadless"), reference)
        # Several long lands for heat beside the middle belong to a chip with power stages.
        split = [p for p in quad(count=6) if p["size"][0] < 2 or p["size"][1] < 2]
        split += [land(f"H{i}", 0.8 * i, 0, 1, 2.6) for i in (-1, 1)]
        self.assertEqual(self.seen(split).kind, "leadless")

    def test_lands_that_fit_another_part_name_nothing(self):
        leads = [land(i, x, 0.5 * i - 1.25, 1.4, 0.3) for i in range(6) for x in (-2.85, 2.85)]
        for pads in (
            quad(count=6, thermal=1), [p for p in quad(count=6) if max(p["size"]) < 1], [*leads, land("H", 0, 0, 2, 2)],
            quad(count=4, pitch=0.8), quad(count=1), quad(count=3)[:3], [land("H", 0, 0, 2, 2)], quad(reach=2.2, count=6),
            [dict(p, drill=0.2) if i == 0 else p for i, p in enumerate(quad(count=6))],
        ):  # fmt: skip
            self.assertIsNone(self.seen(pads), pads)

    def test_pitch_between_most_lands_must_be_fine(self):
        self.assertEqual(self.seen(quad(count=5, pitch=0.74)).kind, "leadless")
        self.assertIsNone(self.seen(quad(count=5, pitch=0.76)))
        # Two lands close together do not make the others fine.
        wide = quad(count=5, pitch=0.8)
        wide[0]["at"] = (wide[0]["at"][0], wide[0]["at"][1] + 0.3)
        self.assertIsNone(self.seen(wide))

    def test_drawn_leads_show_a_leaded_chip(self):
        body = rectangle(-1.5, -1.5, 1.5, 1.5)
        self.assertEqual(self.seen(drawing=rectangle(-2.2, -2.2, 2.2, 2.2)).kind, "leadless")
        self.assertIsNone(self.seen(drawing=[*rectangle(-2.2, -2.2, 2.2, 2.2), *body]))

    def test_other_parts_can_have_the_lands_of_a_chip(self):
        for options in (
            dict(name="Module_Zed"), dict(value="Zed module"), dict(description="WiFi module"), dict(tags="radio"),
            dict(reference="J3"), dict(reference="L3"), dict(fit=None), dict(fit=dict(FLAT, kind="chip")),
        ):  # fmt: skip
            self.assertIsNone(self.seen(**options), options)
        self.assertIsNone(landed(stated("U3"), FLAT, None, []))


class KicadTest(unittest.TestCase):
    def test_import_types_a_chip_by_its_lands(self):
        for name, expected in (("Lab:Zed", "leadless"), ("Lab:Zed_Module", "neutral")):
            part = imported([written(name, "U3", quad(count=6), rectangle(-2.2, -2.2, 2.2, 2.2), [], (20, 20), 0, False)])
            fit = part["U3"][0]["fit"]
            self.assertEqual((fit["kind"], fit["width"], fit["height"]), (expected, 4.4, 4.4), name)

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
