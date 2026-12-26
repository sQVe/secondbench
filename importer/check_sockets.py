"""Check which DIP sockets show a chip, and that the chip changes no contact of the socket beneath it."""

import json
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
from baseline import measure
from check_leadless import land, placed, points, rectangle, turn, written
from families import family, names_chip, texts, typed
from reconstruct import pad_geometry, reconstruct

tools = Path(__file__).resolve().parent
PITCH = 2.54


def rows(count=14, spacing=7.62, size=(2.4, 1.6), drill=0.8):
    """Number the pads of a DIP counterclockwise. The first one is at the origin."""
    half = count // 2
    left = [land(i + 1, 0, i * PITCH, *size, drill) for i in range(half)]
    return left + [land(half + i + 1, spacing, (half - 1 - i) * PITCH, *size, drill) for i in range(half)]


def frames(count=14, seats=7.62, middle=3.81, width=6.35, bevel=1, short=0):
    """Draw the socket and, between its rows, the chip with its pin-one bevel."""
    end = (count // 2 - 1) * PITCH
    left, right, top, bottom = middle - width / 2, middle + width / 2, short - 1.27, end + 1.27 - short
    corners = [(left + bevel, top), (right, top), (right, bottom), (left, bottom), (left, top + bevel)]
    chip = [list(ends) for ends in zip(corners, corners[1:] + corners[:1])]
    edge = seats / 2 + 1.27
    return [*rectangle(middle - edge, -1.33, middle + edge, end + 1.33), *chip]


def fitted(value="TL074", name="Lab:DIP-14_W7.62mm_Socket", pads=None, fab=None, ref="U1", court=(), **changes):
    part = dict(placed(name, pads or rows(), ref=ref), value=value, **changes)
    return reconstruct(part, points(frames() if fab is None else fab), points(court))


class ValueTest(unittest.TestCase):
    def test_numbers_of_chips_that_are_sold_in_a_dip(self):
        for value in (
            "TL074", "TL072", "TL084CN", "TL494", "TL7705", "TL7660", "TLC555", "TLC2272", "LM358N", "LM358P",
            "LM324N", "LM741CN", "LM386N-1", "LM3914", "LM13700", "LM311P", "LM393N", "LF353N", "LF412", "LMC6482",
            "LMC555", "NE555", "NE555P", "NE5532", "NE5534AN", "NE602", "NE566", "uA741", "uA723", "OP07", "OP07CP",
            "OP27", "OP27GP", "OP37", "OP177", "OP275", "OP297", "OPA2134PA", "OPA604", "OPA134", "INA128", "INA134",
            "AD633JNZ", "AD620", "AD823", "AD7528", "CA3080", "CA3046", "CA3140E", "RC4558P", "JRC4558D", "NJM4558D",
            "BA4558", "TDA2822M", "TDA7052", "TDA1543", "PT2399", "PT2262", "XR2206", "XR-2206", "ICM7555",
            "ICM7218", "V2164", "V2164D", "V3320", "V3340", "SSM2164", "CEM3340", "AS3340", "AS3320", "YM2149",
            "YM3812", "AY-3-8910", "AY-3-8912", "SN76489", "SN76489AN", "SN7400", "SN7407", "SN74LS00N",
            "SN74HC595N", "CD74HC4067E", "MC74HC595", "MM74HC14N", "DM74LS04", "HD74LS00", "74HC595", "74HCT245",
            "74LS138", "74F00", "74ALS04", "74AHCT125", "54LS02J", "74C922", "CD4017", "CD4017BE", "CD40106BE",
            "CD4051", "HEF4017", "HCF4060", "MC14017", "MC14017BCP", "MC1458", "MC1488", "MC33063AP", "MC34063A",
            "MC68000", "MC6809", "MC68B09", "SN75176BP", "SN754410", "MAX232", "MAX232CPE+", "MAX485", "MAX7219",
            "MAX3232ECPE", "MCP3008", "MCP3008-I/P", "MCP2515", "MCP4922", "MCP41010", "MCP23017", "MCP23S17-E/SP",
            "MCP602", "MCP6002-I/P", "ULN2003", "ULN2003A", "ULN2803A", "L293", "L293D", "L297", "L272", "IR2110",
            "IR2104", "IRS2092", "TC4420", "TC4427", "PCF8574", "PCF8583", "DS1307", "DS1307+", "DS1302", "ADC0804",
            "ADC0808", "DAC0808", "DAC0800", "LT1054", "LT1013CN8#PBF", "LTC1044", "ICL7660", "ICL8038", "ICL7107",
            "UC3842", "UC3843AN", "SG3525A", "SG3524", "4N25", "4N35", "6N137", "6N139", "6N138", "MOC3021",
            "MOC3041", "PC817", "PC817C", "EL817", "HCPL-3120", "HCPL2630", "TLP521", "TLP250", "CNY17-3", "CNY17",
            "LTV-817", "ATmega328P", "ATmega328P-PU", "ATMEGA328-PU", "ATmega8", "ATmega16-16PU", "ATtiny85",
            "ATtiny85-20PU", "ATTINY13A", "AT89C51", "AT89S52-24PU", "AT89C2051", "PIC16F84A", "PIC16F84A-04/P",
            "PIC16F628A", "PIC16F877A-I/P", "PIC18F4550-I/P", "PIC18F2550-ISP", "PIC12F675", "PIC16C54",
            "PIC24FJ64GA002", "PIC10F200", "dsPIC30F4011", "MSP430G2553", "MSP430G2553IN20", "P8255A-5", "P80C31",
            "P8051AH", "D8749H", "P8085A", "Z80", "Z80A", "Z84C0006PEC", "W65C02", "R65C02P2", "TMS9918A", "TMS4164",
            "HM6116", "HM62256", "HY62256", "AS6C62256", "24C02", "24LC256", "24LC256-I/P", "AT24C32", "CAT24C08",
            "25LC256", "27C256", "27C64", "M27C256B", "AT28C256", "AT28C256-15PU", "28C64", "W27C512", "AM29F040",
            "AM27C256", "93C46", "93LC46", "GAL16V8", "GAL22V10D-15LP", "ATF16V8B-15PU", "PAL16L8", "LM723_DIP14",
            "LM358N/NOPB", " TL074 ", "tl074", "Ne555", "RC4136", "KA4558", "M74HC595", "N74F00", "74L00", "74S04",
            "74H00", "74AS04", "74AC14", "74ACT245", "74AHC14", "74LV14", "74LVC245", "74ABT245", "74BCT244", "CNY74",
            "PIC12CE518", "PIC18LF2550", "PIC16HV616", "KM6264", "TMS27C256", "X28C256", "24AA256", "PALCE22V10",
        ):  # fmt: skip
            self.assertTrue(names_chip(value), value)

    def assertNoChip(self, *values):
        for value in values:
            self.assertFalse(names_chip(value), value[:40])

    def test_order_codes_of_sockets_name_no_chip(self):
        self.assertNoChip(
            "SA143000", "SA083000", "SA143040", "DS1009-14AT1NX", "DS1009-08AT1NX", "DS1002-01", "DS1021", "DS1129",
            "ED3014-ND", "ED14DT", "ED281DT", "ED90032-ND", "AE9986-ND", "AE8914", "A100204-ND", "AR14-HZL-TT",
            "A08-LC-TT", "ICS-314-T", "ICA-314-S-TT", "ICA314STT", "ICM-314-1-GT-HT", "IC14", "DILB14P-223TLF",
            "110-87-314-41-001101", "1-2199298-3", "390261-4", "4808-3000-CP", "D2814-42", "W30514TT", "14-3518-10",
            "214-3339", "XR2A-1401-N", "XR2A1401", "CA-14S-2DIP", "SPC15494", "MC-2227-14", "TMS-114-01", "BU140Z",
            "C8414", "SKT28C64", "DIP28C600",
        )  # fmt: skip

    def test_modules_and_other_parts_name_no_chip(self):
        self.assertNoChip(
            "STM32F103", "STM32F103C8T6", "WEMOS100", "XIAO100", "WROOM32", "ESP8266", "NRF24L01", "RP2040",
            "PICO2040", "TEENSY41", "NANO328", "HC-05", "SIM800L", "RFM95", "LTS4301", "HDSP5501", "G2R1000",
            "SOMC1603", "MDP1403", "JST100", "HDR100", "SLOT100", "TBD100", "LCD1602", "TM1637", "GPIO100", "CONN14",
            "MODULE100", "REV100", "RELAY100", "A4988", "DRV8825", "2N3904", "1N4148", "U100", "TP100", "SW100",
            "RN100", "Conn_01x14",
        )  # fmt: skip

    def test_a_number_without_its_prefix_or_with_the_wrong_length_names_no_chip(self):
        self.assertNoChip(
            "4017", "7400", "555", "8255", "62256", "L7805", "L200", "L29D", "P100", "V1000A", "Z100", "TL07",
            "TL0741", "TL14", "LM14", "MAX10", "MAX30102", "MC14", "MC100", "CD14", "CD401", "SN14", "SN1234",
            "TC100", "OP7", "OP1234", "AD100", "AD1234", "UA100", "PC100", "DS100", "NE55", "NE1000", "74", "74HC",
        )  # fmt: skip

    def test_quantities_name_no_chip(self):
        self.assertNoChip(
            "10k", "4k7", "100nF", "4n7", "4n25", "6n137", "24V", "24C", "24F20", "27F10", "28F", "74R100", "74K100",
            "74UH100", "54MM100", "3V3", "16MHz", "12VDC24",
        )  # fmt: skip

    def test_more_than_a_number_names_no_chip(self):
        self.assertNoChip(
            "TL074-DNP", "TL074-NC", "NE555_Socket", "SOCKET_LM324", "LM324SOCKET", "MAX485BOARD", "MAX7219MODULE",
            "TL074/TL084", "TL074-", "TL074++", "-TL074", "TL074;", "TL074*", "TL074-1234", "TL074_DIP123",
            "LM324-SKT", "TL-074", "DIP14", "DIP-14", "DIP-14_W7.62mm_Socket", "SOIC8", "ZIF-28",
            "", " ", "~", "+", "TL074 socket", "Socket for TL074", "TL074 or LM324",
        )  # fmt: skip

    def test_number_of_a_chip_that_is_not_fitted_names_no_chip(self):
        self.assertNoChip(
            *(f"LM358{word}" for word in ("DNP", "DNF", "DNI", "DNM", "NC", "NF", "NM", "NP", "NU", "NO", "NOT", "NONE", "OPEN", "OMIT", "SKIP")),
            "TL074-14DNP", "TL074-1NC", "TL074DNP1", "tl074dnp",
        )  # fmt: skip

    def test_odd_text_names_no_chip(self):
        self.assertNoChip(
            "TL074\n", "TL074\u00a0", "TL074\u200b", "TL\x00074", "ТL074", "TL０74", "TL07٤", "µA741", "TLC\u017f555", "<b>TL074</b>",
            "${TL074}", "../TL074", "TL074" * 20_000, "T" * 100_000, "1" * 100_000, "TL" + "0" * 100_000, "74" * 50_000,
        )  # fmt: skip


class SocketTest(unittest.TestCase):
    def assertEmpty(self, case, reason=None):
        self.assertEqual((case["kind"], case["evidence"], "seat" in case), ("socket", "vertical-grid", False), reason)

    def test_value_puts_the_drawn_chip_on_the_whole_socket(self):
        empty, chip = fitted(""), fitted()
        self.assertEmpty(empty)
        self.assertEqual((chip["kind"], chip["evidence"], chip["rows"]), ("through", "inline-rows", 2))
        self.assertEqual(chip["seat"], empty)
        for got, wanted in zip((chip["offsetX"], chip["offset"], chip["width"], chip["height"]), (3.81, 7.62, 6.35, 17.78)):
            self.assertAlmostEqual(got, wanted)

    def test_chip_has_the_size_and_place_of_the_same_chip_without_a_socket(self):
        for count, spacing, width in ((4, 7.62, 6.35), (8, 7.62, 6.35), (22, 10.16, 9.14), (40, 15.24, 13.73), (64, 25.4, 23.89)):
            pads, middle = rows(count, spacing), spacing / 2
            drawing = frames(count, spacing, middle, width)
            name = f"Lab:DIP-{count}_W{spacing}mm"
            chip = fitted(name=name + "_Socket", pads=pads, fab=drawing)
            soldered = fitted(name=name, pads=pads, fab=drawing[4:])
            self.assertEqual({key: chip[key] for key in soldered}, soldered, name)
            self.assertEqual(set(chip) - set(soldered), {"seat"})

    def test_wide_sockets_show_the_case_that_kicad_draws(self):
        for count, spacing, width in ((28, 15.24, 14.73), (64, 22.86, 22.35), (40, 25.4, 24.89)):
            chip = fitted(
                name=f"Package_DIP:DIP-{count}_W{spacing}mm_Socket",
                pads=rows(count, spacing, (1.6, 1.6)),
                fab=frames(count, spacing, spacing / 2, width),
            )
            self.assertAlmostEqual(chip["width"], width)
            self.assertEqual(chip["seat"]["spacing"], spacing)

    def test_surface_socket_holds_the_chip_between_its_mouths(self):
        pads = rows(spacing=8.89, size=(3.1, 1.6), drill=0)
        chip = fitted(name="Lab:DIP-14_W8.89mm_SMDSocket_LongPads", pads=pads, fab=frames(middle=4.445))
        self.assertEqual((chip["evidence"], chip["spacing"], chip["seat"]["spacing"]), ("inline-rows", 7.62, 7.62))

    def test_socket_stays_empty_without_one_clear_chip(self):
        for value in ("", "SA143000", "DS1009-14AT1NX", "STM32F103", "DIP-14", "IC socket", "NC", "10k", "Conn_01x14", "TL074 or LM324"):
            self.assertEmpty(fitted(value), value)
        for ref in ("J1", "X1", "P1", "CN1", "RN1", "SW1", "A1", "USB1", "REF**", ""):
            self.assertEmpty(fitted(ref=ref), ref)
        for name in ("Socket_ZIF", "Socket_Textool", "Socket_Lever"):
            self.assertEmpty(fitted(name="Lab:DIP-14_W7.62mm_" + name), name)
        self.assertEmpty(fitted(models=["M0"]))
        strip = fitted(name="Lab:PinSocket_2x07_P2.54mm_Vertical", pads=rows(spacing=PITCH, size=(1.7, 1.7), drill=1), fab=rectangle(-1.27, -1.27, 3.81, 16.51))
        self.assertEqual((strip["kind"], "spacing" in strip, "seat" in strip), ("socket", False, False))

    def test_socket_stays_empty_without_one_drawn_chip_between_its_rows(self):
        socket = frames()[:4]
        for drawing in (
            [], frames(width=7.3), frames(width=3.5), frames(count=12)[4:], frames(middle=4.0)[4:], frames(short=1)[4:],
            [*frames()[4:], *frames(width=5)[4:]], frames()[4:-1],
        ):  # fmt: skip
            self.assertEmpty(fitted(fab=[*socket, *drawing]), drawing)
        # The walls of a chip this wide would touch the legs in the mouths.
        self.assertIn("seat", fitted(fab=frames(width=7.1)))
        self.assertEmpty(fitted(fab=frames(width=7.15)))
        self.assertIn("seat", fitted(fab=frames(width=3.9)))
        self.assertEmpty(fitted(fab=frames(width=3.8)))

    def test_wrong_pads_or_a_part_that_is_not_fitted_show_no_chip(self):
        pads = rows()
        for changed in (pads[1:], [*pads, land(15, 3.81, 3, 1.6, 1.6, 0.8)], [*pads[:-1], land(13, 7.62, 0, 2.4, 1.6, 0.8)]):
            self.assertNotIn("seat", fitted(pads=changed) or {})
        self.assertIsNone(fitted(mounted=False))
        # The socket itself crosses this courtyard.
        self.assertIsNone(fitted(court=rectangle(0, -1.3, 7.62, 16.6)))

    def test_a_soldered_chip_keeps_its_case(self):
        chip = fitted(name="Lab:DIP-14_W7.62mm", fab=frames()[4:])
        self.assertNotIn("seat", chip)

    def test_words_never_turn_the_chip_into_a_socket(self):
        for ref in ("U1", "IC1"):
            part = dict(placed("Lab:DIP-14_W7.62mm_Socket", rows(), ref=ref), value="TL074")
            chip = reconstruct(part, points(frames()), [])
            said = family(texts(ref, part["package"], "TL074", "14-lead DIP socket", "DIP socket", (), ()))
            self.assertEqual(typed(part, chip, said, pad_geometry(part)), chip)


def chips(value):
    """Lay out sockets of each kind on both faces and at each angle."""
    kinds = [
        ("DIP-14_W7.62mm_Socket", rows(14), frames(14)),
        ("DIP-24_W15.24mm_Socket", rows(24, 15.24, (1.6, 1.6)), frames(24, 15.24, 7.62, 14.73)),
        ("DIP-8_W8.89mm_SMDSocket", rows(8, 8.89, (3.1, 1.6), 0), frames(8, 7.62, 4.445)),
    ]
    found = []
    for back in (False, True):
        for i, angle in enumerate((0, 90, 180, 37)):
            for j, (name, pads, fab) in enumerate(kinds):
                at = 40 + 45 * i + 200 * back, 40 + 45 * j
                ref = f"U{len(found) + 1}"
                text = written("Lab:" + name, ref, pads, fab, [], at, angle, back)
                side = "B" if back else "F"
                found.append(text.replace("(property", f'(property "Value" "{value}" (at 0 0) (layer "{side}.Fab")) (property', 1))
    return found


def imported(footprints):
    layers = '(0 "F.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (5 "F.SilkS" user)'
    layers += ' (7 "B.SilkS" user) (25 "Edge.Cuts" user) (35 "F.Fab" user) (33 "B.Fab" user)'
    head = f'(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (layers {layers})'
    edge = '(gr_rect (start 0 0) (end 420 170) (stroke (width 0.1) (type solid)) (fill no) (layer "Edge.Cuts"))'
    source = "\n".join([head, *footprints, edge, ")\n"])
    done = subprocess.run(["sh", tools / "import.sh", "-", "preview"], input=source.encode(), check=True, capture_output=True)
    return json.loads(done.stdout)


class KicadTest(unittest.TestCase):
    def test_import_draws_each_chip_without_changing_a_contact(self):
        empty, full = imported(chips("")), imported(chips("TL074"))
        shown = 0
        for bare, faces in ((empty, full), (empty["back"], full["back"])):
            for socket, part in zip(bare["parts"], faces["parts"], strict=True):
                self.assertEqual(dict(part, fit=0, value=0, footprintId=0, pads=0), dict(socket, fit=0, value=0, footprintId=0, pads=0))
                if part["mounted"]:
                    self.assertEqual(part["fit"]["seat"], socket["fit"])
                    shown += 1
        self.assertEqual(shown, 24)

        def rays(board):
            probes = []
            for back, face in ((False, board), (True, board["back"])):
                for part in face["parts"]:
                    middle = turn(3.81, 3.81, part["angle"])
                    probes.append(dict(x=part["x"] + middle[0], y=part["y"] + middle[1], back=back, padId=None))
                    for pad in part["pads"]:
                        xs, ys = zip(*((p["x"], p["y"]) for ring in pad["outline"] for p in ring))
                        for i in range(5):
                            for j in range(5):
                                x = min(xs) + (max(xs) - min(xs)) * (i + 0.5) / 5
                                y = min(ys) + (max(ys) - min(ys)) * (j + 0.5) / 5
                                probes.append(dict(x=x, y=y, back=back, padId=None))
            measured, audit = measure(board, probes)
            names = {pad["id"]: (part["reference"], pad["number"]) for face in (board, board["back"]) for part in face["parts"] for pad in part["pads"]}
            return measured, [names.get(ray["actual"]) for ray in audit["rays"]], [ray["elevation"] for ray in audit["rays"]]

        (before, contacts, _), (after, same, heights) = rays(empty), rays(full)
        self.assertEqual(contacts, same)
        self.assertGreater(len(set(contacts)), 200)
        # The chip stands on a socket of 4 mm.
        self.assertGreater(max(height for height in heights if height), 7.5)
        for key, (part, result) in after.items():
            sides = len(part["pads"]) // 2
            self.assertEqual((result["family"], sorted(result["bends"])), ("through", [-1] * sides + [1] * sides))
        self.assertEqual({result["family"] for _, result in before.values()}, {"socket"})


class MeasureTest(unittest.TestCase):
    """Check what the trial counts as a drawn lead."""

    def measured(self, *parts):
        bare = dict(vias=[], copper=[], silk=[], openings=[])
        board = json.loads((tools.parent / "boards" / "bme280/board.json").read_bytes()) | bare
        board |= dict(meshes={}, mounts=[], parts=parts, back=board["back"] | bare | dict(parts=[]))
        return measure(board, [])[0]["a"][1]

    def part(self, key, pads, fit=None, x=0, **changes):
        def pad(number, across, along, drill=0):
            corners = [(-0.3, -0.3), (0.3, -0.3), (0.3, 0.3), (-0.3, 0.3)]
            place = dict(x=30 + across, y=30 + along)
            outline = [[dict(x=place["x"] + dx, y=place["y"] + dy) for dx, dy in corners]]
            size = dict(width=0.6, height=0.6, drill=drill, outline=outline)
            return dict(place, id=f"{key}{number}", number=str(number), net="", **size)

        fitted = dict(offsetX=0, offset=0, **fit) if fit else None
        whole = dict(footprintId=key, reference=key, package="Lab:Any", value="", models=[], x=30 + x, y=30, angle=0)
        whole |= dict(mounted=fit is not None, pads=[pad(*spot) for spot in pads]) | changes
        return whole | (dict(fit=fitted) if fitted else {})

    def test_a_wire_left_out_for_a_neighbour_is_not_counted(self):
        body = dict(kind="through", evidence="drilled-fab", width=6, height=3)
        axial = self.part("a", [(1, -5, 0, 0.8), (2, 5, 0, 0.8)], body)
        self.assertEqual(self.measured(axial)["bends"], [1, 0])
        self.assertEqual(self.measured(axial, self.part("b", [(1, -3.8, 0)], x=-3.8))["bends"], [0])

    def test_pins_inside_an_upward_socket_are_counted_apart(self):
        grid = dict(kind="socket", evidence="vertical-grid", axis=0, rows=1, pitch=2.54, spacing=0, depth=8)
        pins = [(1, 0, -1.27, 1), (2, 0, 1.27, 1)]
        found = self.measured(self.part("a", pins, grid | dict(width=2.54, height=5.08)))
        self.assertEqual((found["bends"], found["bendsWithSocketPins"]), ([], [0, 0]))


if __name__ == "__main__":
    unittest.main()
