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

from appearance import passive_finishes
from stackup import appearance, face_finish
from terminals import Foot, candidates, match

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
        source = tools.parent / "boards" / "acs37800"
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
            return dict(id=str(x), number=str(x), x=x, y=0, drill=drill, outline=[ring])

        def foot(x, z=0):
            points = np.array([[x - 0.1, -0.1, z], [x + 0.1, 0.1, 0.2], [x, 0.1, z]])
            return Foot([x], points, section=points[:, :2] if z < 0 else None)

        pads = [pad(0), pad(1), pad(2), pad(3), pad(4), pad(5, 0.6)]

        def hits(feet):
            part = dict(x=0, y=0, angle=0, pads=pads)
            match(part, False, (feet, None))
            return {t["padId"] for t in part.get("estimatedTerminals", [])}

        pair = [foot(0), foot(1)]
        bridge = Foot([6], np.array([[2, 0, 0], [3, 0.1, 0], [2, -0.1, 0]]))
        self.assertEqual(hits(pair + [foot(2), foot(3), bridge, foot(7), foot(5, -0.4)]), {"0", "1", "5"})
        self.assertEqual(hits(pair + [foot(2), foot(2), foot(3, -0.4)]), {"0", "1"})
        pads[5]["slot"] = [dict(x=5, y=0)]
        self.assertEqual(hits(pair + [foot(5, -0.4)]), {"0", "1"})

    def test_foot_claims_only_the_copper_it_covers(self):
        def pad(name, *corners):
            return dict(id=name, number=name, drill=0, outline=[[dict(x=x, y=y) for x, y in corners]])

        feet = [
            Foot([x], np.array([[x - 0.1, -0.1, 0], [x + 0.1, 0.1, 0.2], [x, 0.1, 0]]), metallic=True)
            for x in (0, 1)
        ]
        lands = [
            pad(str(x), (x - 0.3, -0.3), (x + 0.3, -0.3), (x + 0.3, 0.3), (x - 0.3, 0.3)) for x in (0, 1)
        ]
        around = pad("3", (-0.6, -0.6), (0.6, -0.6), (0.6, -0.5), (-0.5, -0.5), (-0.5, 0.6), (-0.6, 0.6))
        across = pad("3", (-0.6, -0.6), (0.05, -0.6), (0.05, 0.6), (-0.6, 0.6))
        for other, found in ((around, ["0", "1"]), (across, ["1"])):
            part = dict(x=0, y=0, angle=0, pads=[*lands, other])
            match(part, False, (feet, None))
            self.assertEqual([lead["padId"] for lead in part["estimatedTerminals"]], found)

    def test_passive_finish_leaves_another_color_alone(self):
        top = [(-0.2, -0.12, 0.68), (0.2, -0.12, 0.68), (0.2, 0.12, 0.68)]
        ends = [(s * x, y, 0.7) for s in (1, -1) for x, y in ((0.21, -0.14), (0.29, -0.14), (0.29, 0.14))]
        slope = [(0.3, -0.14, 0.55), (0.3, 0.14, 0.55), (0.4, 0.17, 0.4)]
        # A side of another object, close enough to touch both the body and the sloped end.
        other = [(0.1, 0, 0.6), (0.25, 0, 0.6), (0.35, 0, 0.6)]
        points = np.array([*top, *ends, *slope, *other])
        normals = np.array([[0, 0, 127]] * 9 + [[127, 0, 0]] * 6)
        colors = np.array([[0, 0, 0]] * 12 + [[0, 90, 0]] * 3)
        triangles = np.array([*np.arange(15).reshape(-1, 3), [9, 10, 14]])
        passive_finishes(points, normals, triangles, colors)
        self.assertTrue(colors[:12].any(axis=1).all())
        np.testing.assert_array_equal(colors[12:], [[0, 90, 0]] * 3)

    def test_explicit_metal_and_insulating_boss(self):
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

    def test_round_posts_in_plated_holes(self):
        def encode(values, dtype):
            return base64.b64encode(np.array(values, dtype=dtype).tobytes()).decode()

        def detection(radius, shoulder, metal=None, tapered=False):
            angles = np.arange(12) * np.pi / 6
            rings = [(radius, -1), (radius, 0), (shoulder, 0.1), (shoulder, 0.2)]
            if tapered:
                rings = [(radius, -1), (shoulder, 1)]
            positions = [
                [x + r * np.cos(a), r * np.sin(a), z]
                for x in (-1, 1) for r, z in rings for a in angles
            ]
            faces = []
            for start in (0, 12 * len(rings)):
                for layer in range(0, 12 * (len(rings) - 1), 12):
                    for i in range(12):
                        a = start + layer + i
                        b = start + layer + (i + 1) % 12
                        faces.extend([[a, b, a + 12], [b, a + 12, b + 12]])
            return candidates(dict(
                positions=encode(positions, "<f4"), indices=encode(faces, "<u4"),
                normals=encode([[0, 0, 127]] * len(positions), "i1"),
                primitives=encode([[0, len(positions), 0, len(faces) * 3, 0]], "<u4"),
                materials=[{} if metal is None else dict(metallicFactor=metal)],
            ))

        def hits(shape, back=False, number="2"):
            pads = [
                dict(id=str(x), x=x, y=0, number=n, drill=0.6, outline=[[
                    dict(x=x+i, y=j) for i,j in [(-.5,-.5),(.5,-.5),(.5,.5),(-.5,.5)]
                ]]) for x,n in [(-1, "1"), (1, number)]
            ]
            part = dict(x=0, y=0, angle=0, pads=pads)
            match(part, back, shape)
            return [lead["padId"] for lead in part.get("estimatedTerminals", []) if lead["pin"]]

        self.assertEqual(hits(detection(.2, .2)), ["-1", "1"])
        self.assertEqual(hits(detection(.2, .4), back=True), ["1", "-1"])
        self.assertFalse(hits(detection(.2, .4), number=""))
        self.assertFalse(hits(detection(.2, .4, metal=0)))
        self.assertFalse(hits(detection(.35, .4)))
        self.assertFalse(hits(detection(.2, .55)))
        self.assertEqual(hits(detection(.2, .2, tapered=True)), ["-1", "1"])
        self.assertFalse(hits(detection(.2, .45, tapered=True)))
