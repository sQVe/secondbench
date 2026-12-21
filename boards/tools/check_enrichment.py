"""Optional STEP failure, material evidence and independent terminal matching."""

import base64
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import numpy as np

from stackup import appearance, face_finish
from terminals import match

tools = Path(__file__).resolve().parent


class EnrichmentTest(unittest.TestCase):
    def test_stackup(self):
        stack = appearance(b"""(kicad_pcb (setup (stackup
          (layer "F.Mask" (color "Blue")) (layer "B.Mask" (color "#319776DF"))
          (layer "B.SilkS" (color "Black")) (copper_finish "ENIG")))
          (footprint "Blue" (layer "F.Mask" (color "White"))))""")
        self.assertEqual(face_finish(stack, "F"), dict(mask="Blue", metal="ENIG"))
        self.assertEqual(face_finish(stack, "B"), dict(mask="#319776DF", silk="Black", metal="ENIG"))
        self.assertFalse(appearance(b'(kicad_pcb (setup (stackup (copper_finish "None"))))'))

    def test_bad_optional_model(self):
        source = tools.parent / "acs37800"
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            for name in ("board.kicad_pcb", "LICENSE"):
                shutil.copyfile(source / name, pack / name)
            info = json.loads((source / "pack.json").read_text())
            models = shutil.copytree(source / "models", pack / "models")
            catalog = json.loads((models / "sources.json").read_text())
            entry = next(e for e in catalog.values() if e["file"].startswith("LED_"))
            raw = b"not a STEP file"
            (models / entry["file"]).write_bytes(gzip.compress(raw))
            entry["sha256"] = hashlib.sha256(raw).hexdigest()
            manifest = json.dumps(catalog).encode()
            (models / "sources.json").write_bytes(manifest)
            info["modelCatalog"] = hashlib.sha256(manifest).hexdigest()
            (pack / "pack.json").write_text(json.dumps(info))
            job = json.loads(subprocess.check_output(["sh", tools / "import.sh", pack, "enriched"]))
        board = job["board"]
        parts = {p["reference"]: p for p in board["parts"]}
        led = parts["D1"]
        self.assertTrue(led["modelFallback"])
        self.assertFalse(led["models"])
        self.assertEqual(led["fit"]["kind"], "led")
        self.assertEqual(len(parts["U1"]["estimatedTerminals"]), 16)
        self.assertEqual(len(board["meshes"]), 4)
        for mesh in board["meshes"].values():
            rows = np.frombuffer(base64.b64decode(mesh["primitives"]), "<u4").reshape(-1, 5)
            self.assertEqual(rows[:, 1].sum() * 12, len(base64.b64decode(mesh["positions"])))
            self.assertEqual(rows[:, 2].sum() * 4, len(base64.b64decode(mesh["indices"])))
            self.assertLess(rows[:, 4].max(), len(mesh["materials"]))
            self.assertTrue(mesh["transforms"])

    def test_partial(self):
        def pad(x, drill=0):
            ring = [
                dict(x=x + i, y=j) for i, j in [(-0.45, -0.45), (0.45, -0.45), (0.45, 0.45), (-0.45, 0.45)]
            ]
            return dict(id=str(x), x=x, y=0, drill=drill, outline=[ring])

        def foot(x, z=0):
            return ([x], np.array([[x - 0.1, -0.1, z], [x + 0.1, 0.1, 0.2], [x, 0.1, z]]))

        pads = [pad(0), pad(1), pad(2), pad(3), pad(4), pad(5, 0.6)]

        def hits(feet):
            part = dict(x=0, y=0, angle=0, pads=pads)
            match(part, False, (feet, None))
            return {t["padId"] for t in part.get("estimatedTerminals", [])}

        pair = [foot(0), foot(1)]
        bridge = ([6], np.array([[2, 0, 0], [3, 0.1, 0], [2, -0.1, 0]]))
        self.assertEqual(hits(pair + [foot(2), foot(3), bridge, foot(7), foot(5, -0.4)]), {"0", "1", "5"})
        self.assertEqual(hits(pair + [foot(2), foot(2), foot(3, -0.4)]), {"0", "1"})
        pads[5]["slot"] = [dict(x=5, y=0)]
        self.assertEqual(hits(pair + [foot(5, -0.4)]), {"0", "1"})

    def test_explicit_metal_and_insulating_boss(self):
        from terminals import candidates

        def encode(values, dtype):
            return base64.b64encode(np.array(values, dtype=dtype).tobytes()).decode()

        vertices = [
            [x + u, v, z]
            for x in (0, 1)
            for u, v, z in [(-0.1, -0.1, 0), (0.1, -0.1, 0), (0.1, 0.1, 0), (-0.1, 0.1, 0), (0, 0, 0.2)]
        ]
        mesh = dict(
            positions=encode(vertices, "<f4"),
            normals=encode([[0, 0, 127]] * 10, "i1"),
            indices=encode([i + j for i in (0, 5) for j in (0, 1, 2, 0, 2, 3, 0, 1, 4)], "<u4"),
            primitives=encode([[0, 5, 9, 0, 0], [5, 5, 9, 1, 1]], "<u4"),
            materials=[dict(metallicFactor=0.9), dict(metallicFactor=0)],
        )
        pads = [
            dict(
                id=str(x),
                drill=0,
                outline=[
                    [dict(x=x + i, y=j) for i, j in [(-0.3, -0.3), (0.3, -0.3), (0.3, 0.3), (-0.3, 0.3)]]
                ],
            )
            for x in (0, 1)
        ]
        part = dict(x=0, y=0, angle=0, pads=pads)
        match(part, False, candidates(mesh))
        self.assertEqual([t["padId"] for t in part["estimatedTerminals"]], ["0"])
