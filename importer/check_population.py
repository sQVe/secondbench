"""Explicit unpopulated markers and footprint names that disagree with the pads they carry."""

import hashlib
import json
from math import cos, radians, sin
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from check_packages import component, turned
from check_trial import frame, land
from reconstruct import part_role, reconstruct, unpopulated

SOURCE = tools.parent / "boards" / "bme280" / "board.kicad_pcb"


def grid(columns, rows, pitch=2.54, drill=1.0):
    spots = [(x * pitch, y * pitch) for y in range(rows) for x in range(columns)]
    return [land(x, y, 1.7, 1.7, drill, str(i)) for i, (x, y) in enumerate(spots, 1)]


def rotated(part, angle):
    """Turn the pads as KiCad does, to whole nanometres. The importer undoes this with the part's own angle."""
    c, s = cos(radians(angle)), sin(radians(angle))

    def turn(p):
        return p | dict(x=round(c * p["x"] + s * p["y"], 6), y=round(c * p["y"] - s * p["x"], 6))

    pads = [turn(p) | dict(outline=[[turn(q) for q in ring] for ring in p["outline"]]) for p in part["pads"]]
    return dict(part, angle=angle, pads=pads)


def dsub(pin="0"):
    bank = [land(x * 2.77 + y * 1.385, y * 2.84, 1.6, 1.6, 1, str(5 * y + x + 1)) for y in (0, 1) for x in range(5 - y)]
    return [*bank, *(land(x, 1.42, 4, 4, 3.2, pin) for x in (-6.96, 18.04))]


class PopulationTest(unittest.TestCase):
    def test_only_an_unmistakable_marker_counts(self):
        for value in ("DNP", " dnp\t", "(DNP)", "[dnp]", "Do Not Populate", "do-not-populate", "DO_NOT_POPULATE"):
            self.assertEqual(unpopulated(value, []), "value", value)
        for value in (
            "", " ", "N/C", "NC", "NP", "10k DNP", "DNP 10k", "10k/DNP", "DNP?", "!DNP", "-DNP", "not DNP", "non-DNP",
            "DNP100", "XDNP", "DNPCON", "${DNP}", "(DNP", "Do not populate R4", "Optional", "Header", "TestPoint",
        ):  # fmt: skip
            self.assertIsNone(unpopulated(value, []), value)

    def test_only_an_affirmed_field_counts(self):
        for name, text in (("DNP", "1"), (" dnp ", "YES"), ("Do not populate", "true"), ("do_not_populate", "DNP")):
            self.assertEqual(unpopulated("10k", [(name, text)]), "field", (name, text))
        for name, text in (
            ("DNP", ""), ("DNP", "  "), ("DNP", "0"), ("DNP", "no"), ("DNP", "False"), ("DNP", "not DNP"),
            ("DNP", "${DNP}"), ("DNP", "variant B"), ("DNP", "x"), ("DNP connector", "yes"), ("Not DNP", "yes"),
            ("DNPCON", "1"), ("Exclude from BOM", "yes"), ("Description", "DNP"), ("Paste", "no"), ("N/C", "yes"),
        ):  # fmt: skip
            self.assertIsNone(unpopulated("10k", [(name, text)]), (name, text))

    def test_conflicting_markers_leave_the_part_fitted(self):
        for value, fields in (
            ("DNP", [("DNP", "no")]),
            ("DNP", [("Do not populate", "0")]),
            ("DNP", [("DNP", "variant B")]),
            ("DNP", [("Populate", "yes")]),
            ("10k", [("DNP", "yes"), ("dnp", "no")]),
            ("10k", [("DNP", "1"), ("Fitted", "TRUE")]),
        ):
            self.assertIsNone(unpopulated(value, fields), (value, fields))
        for fields in ([("DNP", "")], [("Populate", "")], [("Fitted", "no")], [("DNP", "yes")]):
            self.assertIsNotNone(unpopulated("DNP", fields), fields)

    def test_a_positive_field_that_repeats_the_marker_agrees_with_it(self):
        for name in ("Fitted", "Populate", " POPULATED "):
            for text in ("DNP", "(dnp)", "Do not populate"):
                self.assertEqual(unpopulated("DNP", [(name, text)]), "value", (name, text))
                self.assertEqual(unpopulated("10k", [("DNP", "yes"), (name, text)]), "field", (name, text))
                self.assertIsNone(unpopulated("10k", [(name, text)]), (name, text))
                self.assertIsNone(unpopulated("DNP", [(name, text), ("DNP", "no")]), (name, text))
            for text in ("1", "TRUE", " y ", "Yes"):
                self.assertIsNone(unpopulated("DNP", [(name, text)]), (name, text))
                self.assertIsNone(unpopulated("10k", [("DNP", "yes"), (name, text)]), (name, text))
                self.assertIsNone(unpopulated("DNP", [(name, "DNP"), ("Fitted", text)]), (name, text))

    def test_only_a_clear_no_or_the_marker_itself_in_a_positive_field_keeps_the_estimate(self):
        evidence = (("DNP", [], "value"), ("10k", [("DNP", "yes")], "field"), ("DNP", [("dnp", "1"), ("DNP", "Yes")], "field"))
        for name in ("Fitted", "populate", " POPULATED\t"):
            for value, fields, source in evidence:
                for text in ("", "  ", "0", "false", " No ", "N", "DNP", "[dnp]", "do_not_populate"):
                    for order in ([*fields, (name, text)], [(name, text), *fields]):
                        self.assertEqual(unpopulated(value, order), source, (value, order))
                for text in (
                    "fitted", "on", "off", "x", "maybe", "?", "-", "2", "${FITTED}", "${DNP}", "variant B", "N/C", "no?",
                    "not DNP", "DNP?", "yes", "1", " TRUE ",
                ):  # fmt: skip
                    for order in ([*fields, (name, text)], [(name, text), *fields], [*fields, (name, "no"), (name, text)]):
                        self.assertIsNone(unpopulated(value, order), (value, order))
            for text in ("no", "0", "false", "DNP"):
                self.assertIsNone(unpopulated("10k", [(name, text)]), (name, text))

    def test_pin_header_geometry_outranks_a_jumper_designator(self):
        for count, rows in ((1, 2), (1, 3), (2, 3)):
            for name in ("PinHeader_{}x{:02}_P2.54mm_Vertical", "PinHeader_{}x{:02}_P2.54mm_Horizontal",
                         "PinSocket_{}x{:02}_P2.54mm_Vertical"):  # fmt: skip
                part = component("Lab:" + name.format(count, rows), grid(count, rows), "JP7")
                for angle in (0, 37, 90, 180, 270):
                    self.assertEqual(part_role(rotated(part, angle)), "unknown", (count, rows, name, angle))
        part = component("Jumper:PinHeader_1x03_P2.54mm_Vertical", grid(1, 3), "JP7")
        fab = frame(-1.27, -1.27, 1.27, 6.35)
        self.assertEqual(reconstruct(part, fab, [])["kind"], "header")
        self.assertEqual(reconstruct(rotated(part, 90), fab, [])["kind"], "header")

    def test_solder_jumpers_and_unproven_headers_keep_their_role(self):
        name = "Lab:PinHeader_1x03_P2.54mm_Vertical"
        pads = grid(1, 3)
        for package, lands, reference in (
            ("Jumper:SolderJumper-3_P2.54mm_Open", pads, "JP1"),
            ("Jumper:SolderJumper-3_P2.54mm_Open", grid(1, 3, drill=0), "J1"),
            ("Lab:Link_3", pads, "JP1"),
            ("Lab:PinHeader_1x03_P2.54mm", pads, "JP1"),
            (name, [pads[0], pads[1], dict(pads[2], slot=pads[2]["outline"][0])], "JP1"),
            ("Lab:PinHeader_1x03_P2.54mm_Vertical_SolderJumper", pads, "JP1"),
            (name, grid(1, 3, drill=0), "JP1"),
            (name, pads[:2], "JP1"),
            (name, grid(1, 3, 2.0), "JP1"),
            (name, [pads[0], pads[1], dict(pads[2], number="2")], "JP1"),
            (name, [pads[0], pads[1], dict(pads[2], drill=0)], "JP1"),
            (name, [], "JP1"),
        ):
            part = component(package, lands, reference)
            self.assertEqual(part_role(part), "jumper", (package, len(lands), reference))
            self.assertIsNone(reconstruct(part, frame(-1.27, -1.27, 1.27, 6.35), []))

    def test_header_geometry_does_not_erase_other_designators(self):
        for reference, role in (("TP3", "test-point"), ("FID3", "fiducial")):
            part = component("Lab:PinHeader_1x03_P2.54mm_Vertical", grid(1, 3), reference)
            self.assertEqual(part_role(part), role)

    def test_a_connector_with_mounting_holes_is_not_a_mounting_hole(self):
        for name in (
            "Connector_Dsub:DSUB-9_Socket_Vertical_P2.77x2.84mm_MountingHoles",
            "Lab:DSUB-9_Pins_Horizontal_Housed_MountingHolesOffset11.32mm",
            "MountingHole:D-Sub_9_WithMountingHoles",
            "Connector:Maker_Series9_MountingHole",
        ):
            part = component(name, dsub(), "J3")
            for placed in (part, turned(part), rotated(part, 45), rotated(part, 180)):
                self.assertEqual(part_role(placed), "unknown", name)
        part = component("Connector_Lab:DSUB-9_Pins_Housed_MountingHoles", dsub(), "J3")
        case = frame(-10, 0.4, 21, 12)
        plain = dict(part, package="Connector_Lab:DSUB-9_Pins_Housed")
        self.assertIsNotNone(reconstruct(plain, case, []))
        self.assertEqual(reconstruct(part, case, []), reconstruct(plain, case, []))

    def test_real_mounting_holes_and_unproven_connectors_stay_mechanical(self):
        single = [land(0, 0, 6, 6, 3.2, "1"), *(land(x, 0, 0.8, 0.8, 0.5, "1") for x in (-2.4, 2.4))]
        plate = [land(x, y, 6, 6, 3.2, str(i)) for i, (x, y) in enumerate(((0, 0), (20, 0), (0, 20), (20, 20)))]
        for name, pads in (
            ("MountingHole:MountingHole_3.2mm_M3_Pad_Via", single),
            ("Connector_Lab:MountingHole_3.2mm_M3_Pad", single),
            ("Connector_Lab:MountingHole_DSUB-9", dsub()),
            ("Connector_Lab:Bracket_MountingHoles", plate),
            ("Connector_Lab:DSUB-9_MountingHoles", []),
            ("Connector_Lab:DSUB-9_MountingHoles", dsub()[9:]),
            ("Connector_Lab:DSUB-9_MountingHoles", dsub()[:2]),
            ("Connector_Lab:DSUB-9_MountingHoles", [dict(p, number="1") for p in dsub()]),
            ("Lab:Carrier_WithMountingHoles", dsub()),
            ("Connector_Lab:DSUB-9_Standoff_MountingHoles", dsub()),
        ):
            for reference in ("H1", "J1"):
                part = component(name, pads, reference)
                self.assertEqual(part_role(part), "mechanical", (name, len(pads)))
                self.assertIsNone(reconstruct(part, frame(-10, -2, 21, 12), []))
        part = component("Connector_Lab:DSUB-9_MountingHoles_TestPoint", dsub(), "J1")
        self.assertEqual(part_role(part), "test-point")


def footprint(reference, value, position, *, side="F", package="Lab:R_0603", attributes="smd", fields=()):
    """Give a resistor, or a two-pin header when the package says so, as KiCad stores it."""
    header = "PinHeader" in package
    x, y, angle = position
    texts = [("Reference", reference), ("Value", value), *fields]
    lines = [f'(property "{name}" "{text}" (at 0 0) (layer "{side}.Fab"))' for name, text in texts]
    corners = (-1.27, -1.27, 1.27, 3.81) if header else (-0.8, -0.4, 0.8, 0.4)
    lines.append('(fp_rect (start {} {}) (end {} {}) (stroke (width 0.1) (type solid)) (fill none) (layer "{}.Fab"))'
                 .format(*corners, side))
    for number, offset in ((1, 0), (2, 2.54)) if header else ((1, -0.8), (2, 0.8)):
        at = f"0 {offset}" if header else f"{offset} 0"
        kind, layers = ("thru_hole circle", '"*.Cu" "*.Mask"') if header else ("smd rect", f'"{side}.Cu" "{side}.Mask"')
        hole = " (drill 1)" if header else ""
        lines.append(f'(pad "{number}" {kind} (at {at} {angle}) (size 0.8 0.8){hole} (layers {layers})'
                     f' (uuid "00000000-0000-0000-{number:04}-{int(x * 100):012}"))')
    return (f'(footprint "{package}" (layer "{side}.Cu") (uuid "00000000-0000-0000-0000-{int(x * 100):012}")'
            f' (at {x} {y} {angle}) (attr {attributes}) {" ".join(lines)})\n')


def imported(*footprints):
    source = SOURCE.read_text()
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "board.kicad_pcb").write_text(source.replace("(footprint ", "".join(footprints) + "(footprint ", 1))
        run = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], check=True, capture_output=True)
    job = json.loads(run.stdout)
    faces = (job["board"], job["board"]["back"])
    parts = {p["reference"]: p for face in faces for p in face["parts"] if "layout" in p}
    return faces, parts, {fp["reference"]: fp for fp in job["inventory"]}


class PopulationImportTest(unittest.TestCase):
    def test_a_marked_part_loses_its_body_and_nothing_else(self):
        cases = {
            "R81": ("DNP", dict()),
            "R82": ("10k", dict(fields=[("DNP", "yes")])),
            "R83": ("10k", dict(attributes="smd dnp", fields=[("DNP", "no")])),
            "R84": ("10k", dict()),
            "R85": ("DNP", dict(fields=[("DNP", "no")])),
            "R86": ("10k", dict(fields=[("DNP", "")])),
            "R88": ("DNP", dict(fields=[("Fitted", "DNP")])),
            "R89": ("DNP", dict(fields=[("Fitted", "${ASSEMBLY}")])),
            "R90": ("10k", dict(fields=[("DNP", "yes"), ("Populate", "maybe")])),
            "R91": ("10k", dict(fields=[("DNP", "yes"), ("Populate", "No")])),
            "R87": ("N/C", dict(attributes="smd exclude_from_bom exclude_from_pos_files")),
        }
        for side, angle in (("F", 0), ("B", 90)):
            with self.subTest(side=side):
                def place(blank):
                    return [
                        footprint(ref, "10k" if blank else value, (101 + 1.5 * i, 101, angle), side=side,
                                  **({} if blank else options))
                        for i, (ref, (value, options)) in enumerate(cases.items())
                    ]  # fmt: skip

                faces, parts, inventory = imported(*place(False))
                plain_faces, plain, _ = imported(*place(True))
                for reference, flagged in (("R81", False), ("R82", False), ("R83", True), ("R88", False), ("R91", False)):
                    part = parts[reference]
                    self.assertEqual((part["mounted"], part["layout"]["dnp"]), (False, flagged), reference)
                    self.assertNotIn("fit", part)
                    self.assertEqual(inventory[reference]["dnp"], flagged)
                expected = dict.fromkeys(cases) | dict(R81="value", R82="field", R88="value", R91="field")
                self.assertEqual({ref: parts[ref]["layout"].get("dnpEvidence") for ref in cases}, expected)
                self.assertEqual({ref: inventory[ref].get("dnpEvidence") for ref in cases}, expected)
                for reference in ("R84", "R85", "R86", "R87", "R89", "R90"):
                    part = parts[reference]
                    self.assertEqual((part["mounted"], part["layout"]["dnp"]), (True, False), reference)
                    self.assertEqual(part["fit"]["kind"], "resistor")
                for reference in cases:
                    for key in ("pads", "footprintId", "x", "y", "angle"):
                        self.assertEqual(parts[reference][key], plain[reference][key])
                for face, other in zip(faces, plain_faces):
                    for key in ("copper", "openings", "vias"):
                        self.assertEqual(face[key], other[key])

    def test_a_marked_part_never_hides_one_that_repeats_its_id(self):
        marked, fitted = footprint("R81", "DNP", (101, 101, 0)), footprint("R82", "10k", (103, 101, 0))
        ids = [text.partition('(uuid "')[2].partition('"')[0] for text in (marked, fitted)]
        self.assertNotEqual(*ids)
        _, parts, _ = imported(marked, fitted.replace(ids[1], ids[0], 1))
        self.assertEqual([parts[ref]["mounted"] for ref in ("R81", "R82")], [False, True])
        self.assertIn("fit", parts["R82"])

    def test_a_private_preview_says_where_the_estimate_comes_from(self):
        parts = [footprint(ref, value, (x, 101, 0), fields=fields, attributes=attributes) for ref, value, x, fields, attributes in (
            ("R81", "DNP", 101, (), "smd"), ("R82", "10k", 103, [("DNP", "1")], "smd"), ("R83", "DNP", 105, (), "smd dnp"))]
        source = SOURCE.read_text().replace("(footprint ", "".join(parts) + "(footprint ", 1)
        run = subprocess.run(["sh", tools / "import.sh", "-", "preview"], input=source.encode(), check=True, capture_output=True)
        layouts = {p["reference"]: p["layout"] for p in json.loads(run.stdout)["parts"] if "layout" in p}
        seen = {ref: (layouts[ref]["dnp"], layouts[ref].get("dnpEvidence")) for ref in ("R81", "R82", "R83")}
        self.assertEqual(seen, dict(R81=(False, "value"), R82=(False, "field"), R83=(True, None)))

    def test_a_marked_part_in_a_reviewed_pack_loses_its_step_model(self):
        source = tools.parent / "boards" / "gm702b"
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder, "pack")
            shutil.copytree(source, pack, ignore=shutil.ignore_patterns("reports"))
            layout = pack / "board.kicad_pcb"

            def run():
                job = subprocess.run(["sh", tools / "import.sh", pack, "enriched"], check=True, capture_output=True)
                job = json.loads(job.stdout)
                parts = [p for face in (job["board"], job["board"]["back"]) for p in face["parts"] if "layout" in p]
                return parts, {fp["id"]: fp for fp in job["inventory"]}, job["board"]

            before, _, plain = run()
            chosen = next(p for p in before if p["models"] and sum(q["models"] == p["models"] for q in before) == 1)
            text = layout.read_text()
            start = text.index(chosen["footprintId"])
            start = text.index('(property "Value" "', start) + len('(property "Value" "')
            layout.write_text(text[:start] + "DNP" + text[text.index('"', start):])
            details = json.loads((pack / "pack.json").read_text())
            details["sha256"] = hashlib.sha256(layout.read_bytes()).hexdigest()
            (pack / "pack.json").write_text(json.dumps(details))
            after, inventory, board = run()

        part = next(p for p in after if p["footprintId"] == chosen["footprintId"])
        self.assertEqual((part["models"], part["mounted"], part["layout"]["dnpEvidence"]), ([], False, "value"))
        self.assertEqual({m["status"] for m in inventory[part["footprintId"]]["models"]}, {"dnp-estimated"})
        self.assertEqual(len(board["meshes"]), len(plain["meshes"]) - 1)
        self.assertEqual([p["pads"] for p in after], [p["pads"] for p in before])
        self.assertEqual([p["mounted"] for p in after].count(False), [p["mounted"] for p in before].count(False) + 1)

    def test_a_reviewed_pack_refuses_a_repeated_footprint_id(self):
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder, "pack")
            shutil.copytree(tools.parent / "boards" / "bme280", pack, ignore=shutil.ignore_patterns("reports"))
            layout = pack / "board.kicad_pcb"
            repeated = footprint("R98", "1k", (103, 103, 0))
            extra = repeated + repeated.replace("R98", "R99")
            layout.write_text(layout.read_text().replace("(footprint ", extra + "(footprint ", 1))
            details = json.loads((pack / "pack.json").read_text())
            details["sha256"] = hashlib.sha256(layout.read_bytes()).hexdigest()
            (pack / "pack.json").write_text(json.dumps(details))
            run = subprocess.run(["sh", tools / "import.sh", pack, "publish"], capture_output=True, text=True)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn("Repeated footprint ID.", run.stderr)

    def test_a_header_with_a_jumper_designator_keeps_its_plated_pins(self):
        name = "Lab:PinHeader_1x02_P2.54mm_Vertical"
        for side, angle in (("F", 90), ("B", 0)):
            with self.subTest(side=side):
                options = dict(side=side, package=name, attributes="through_hole")
                faces, parts, _ = imported(
                    footprint("JP8", "Optional", (103, 103, angle), **options),
                    footprint("JP9", "DNP", (109, 103, angle), **options),
                )
                self.assertEqual(parts["JP8"]["layout"]["role"], "unknown")
                self.assertEqual(parts["JP8"]["fit"]["kind"], "header")
                self.assertFalse(parts["JP9"]["mounted"])
                for reference in ("JP8", "JP9"):
                    sides = [[(p["id"], p["drill"]) for part in face["parts"] if part["reference"] == reference
                              for p in part["pads"]] for face in faces]  # fmt: skip
                    self.assertEqual(sides[0], sides[1])
                    self.assertEqual([drill for _, drill in sides[0]], [1, 1])


if __name__ == "__main__":
    unittest.main()
