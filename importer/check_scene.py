"""Cross-check KiCad, model matching and physical raycasts on the same rear placement."""

import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from baseline import measure
from placement import model_origin

tools = Path(__file__).resolve().parent
fixture = tools.parent / "boards" / "rear-test"


def load(mode):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        shutil.copyfile(fixture / "board.kicad_pcb", root / "board.kicad_pcb")
        if mode == "enriched":
            shutil.copyfile(fixture / "fixture.json", root / "pack.json")
            shutil.copyfile(fixture / "LICENSE", root / "LICENSE")
            models = root / "models"
            models.mkdir()
            for name in ("sources.json", "diode.step.gz"):
                shutil.copyfile(fixture / name, models / name)
        data = subprocess.check_output(["sh", tools / "import.sh", root, mode])
        return json.loads(data)["board"]


class SceneTest(unittest.TestCase):
    def test_description_size_reaches_the_rotated_rear_body_without_sending_the_description(self):
        source = (fixture / "board.kicad_pcb").read_bytes()
        note = '(descr "Sample part, body 0.8 × 1.6 × 0.29 mm, https://example.invalid/private")'
        data = source.replace(b"(attr smd)", note.encode() + b" (attr smd)")
        result = subprocess.check_output(["sh", tools / "import.sh", "-", "preview"], input=data)
        self.assertNotIn(b"Sample part", result)
        self.assertNotIn(b"example.invalid", result)
        probes = json.loads((fixture / "probes.json").read_text())
        _, audit = measure(json.loads(result), probes)
        self.assertEqual([ray["actual"] for ray in audit["rays"]], [p["padId"] for p in probes])
        self.assertAlmostEqual(audit["rays"][2]["elevation"], 0.325, places=3)

    def test_slot_crossing_edge_cuts_never_adds_board_material(self):
        source = (fixture / "board.kicad_pcb").read_bytes()
        layout = source.replace(b"(at 22 12)", b"(at 20.25 12)")
        board = json.loads(subprocess.check_output(
            ["sh", tools / "import.sh", "-", "preview"], input=layout))
        self.assertAlmostEqual(board["mounts"][0]["x"], 0.25)
        probes = [dict(x=x, y=2, back=back, padId=None)
                  for back in (False, True) for x in (-0.25, 0.4, 1.4)]
        _, audit = measure(board, probes)
        self.assertEqual([r["elevation"] for r in audit["rays"]], [None, None, 0] * 2)

    def test_polarity_and_offset(self):
        probes = json.loads((fixture / "probes.json").read_text())
        for mode in ("standalone", "enriched"):
            with self.subTest(mode=mode):
                board = load(mode)
                part = next(p for p in board["back"]["parts"] if p["reference"] == "D1")
                self.assertEqual(part["angle"], 270)
                self.assertEqual(
                    {p["net"]: p["id"] for p in part["pads"]},
                    {"K": probes[0]["padId"], "A": probes[1]["padId"]},
                )
                center = model_origin(part["x"], part["y"], 90, True, (0.2, 0.5, 0))
                self.assertAlmostEqual(center[0], probes[2]["x"])
                self.assertAlmostEqual(center[1], probes[2]["y"])
                if mode == "enriched":
                    self.assertEqual(len(part["models"]), 1)
                    self.assertEqual(
                        {t["padId"] for t in part["estimatedTerminals"]},
                        {probes[0]["padId"], probes[1]["padId"]},
                    )
                else:
                    self.assertEqual((part["fit"]["offsetX"], part["fit"]["offset"]), (-0.2, -0.5))
                _, audit = measure(board, probes)
                self.assertEqual([ray["actual"] for ray in audit["rays"]], [p["padId"] for p in probes])
                self.assertEqual(audit["rays"][2]["reference"], "D1")
                if mode == "enriched":
                    # The stripe is raised on the cathode end only.
                    self.assertAlmostEqual(audit["rays"][-2]["elevation"], 0.75, places=3)
                    self.assertAlmostEqual(audit["rays"][-1]["elevation"], 0.7, places=3)
                self.assertEqual(audit["back"], dict(collisions=[], overhangs=[]))

    def test_wrong_contact_and_miss_are_distinct(self):
        board = load("standalone")
        cathode, anode, body, *_ = json.loads((fixture / "probes.json").read_text())
        swapped = dict(cathode, padId=anode["padId"])
        blocked = dict(anode, padId=None)
        missed = dict(body, padId=cathode["padId"])
        _, audit = measure(board, [swapped, blocked, missed])
        self.assertEqual((audit["falseContacts"], audit["missedContacts"]), (2, 1))

    def test_overlap_candidates(self):
        board = load("standalone")
        parts = board["back"]["parts"]
        part = next(p for p in parts if p["reference"] == "D1")
        for dx, collision in ((0.79, True), (0.8, False)):
            with self.subTest(dx=dx):
                twin = dict(part, reference="D2", footprintId="copy", x=part["x"] + dx, pads=[])
                board["back"]["parts"] = [*parts, twin]
                _, audit = measure(board, [])
                self.assertEqual(audit["back"]["collisions"], ["D1 / D2"] if collision else [])
        twin["x"] = part["x"]
        twin["y"] = part["y"] + 0.4
        _, audit = measure(board, [])
        self.assertEqual(audit["back"]["overhangs"], ["D2 / " + part["pads"][0]["id"]])

    def test_only_pins_inside_a_socket_that_opens_upward_are_left_out_of_the_count(self):
        board = load("standalone")

        def bends(kind, evidence, back=False, angle=0, xs=(0, 2.54), **changes):
            pads = [dict(id=f"{x}/{i}", number="", net="", x=0, y=0, width=1.6, height=1.6, drill=1, outline=[]) for x in xs for i in range(3)]
            for pad, (x, y) in zip(pads, ((x, 2.54 * i) for x in xs for i in range(3))):
                lean = math.radians(-angle)
                u, v = (math.cos(lean) * x - math.sin(lean) * y, math.sin(lean) * x + math.cos(lean) * y)
                pad.update(x=20 + u, y=20 + v)
            case = dict(kind=kind, evidence=evidence, width=5.08, height=7.62, offsetX=1.27, offset=2.54, axis=0, pitch=2.54, rows=2)
            part = dict(footprintId="J1", reference="J1", package="Lab:Zed", value="", x=20, y=20, angle=angle, mounted=True, models=[], pads=pads, fit=case | changes)
            faces = dict(parts=[] if back else [part], back=dict(board["back"], parts=[part] if back else []))
            measured, _ = measure(dict(board, **faces), [])
            return len(measured["J1"][1]["bends"])

        for back in (False, True):
            for angle in (0, 90, 37):
                for evidence in ("vertical-grid", "top-entry"):
                    self.assertEqual(bends("socket", evidence, back, angle), 0, (evidence, back, angle))
        for kind, evidence in (
            ("socket", "bent-rows"), ("header", "vertical-grid"), ("header", "shrouded-grid"), ("header", "bent-rows"),
            ("module", "raised-board"), ("through", "inline-rows"), ("plug", "vertical-grid"),
        ):  # fmt: skip
            self.assertEqual(bends(kind, evidence), 6, (kind, evidence))
        # One row of pins stands outside the first case, and the walls of the others run through pins.
        self.assertEqual(bends("socket", "vertical-grid", xs=(0, 2.54, 7.62)), 3)
        self.assertEqual(bends("socket", "vertical-grid", width=2.6), 6)
        self.assertEqual(bends("socket", "vertical-grid", height=5.4), 4)
