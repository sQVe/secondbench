"""Regenerate each pack offline and exercise the approval guards with disposable inputs."""

import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np

tools = Path(__file__).resolve().parent
sys.path.insert(0, str(tools))
sys.dont_write_bytecode = True
from appearance import optical_window, passive_finishes


def extract(pack):
    return subprocess.run(["sh", tools / "import.sh", pack], capture_output=True, check=False)


class ImportTest(unittest.TestCase):
    def test_passive_bevels(self):
        points = np.array([[-.2, -.12, .68], [.2, -.12, .68], [.2, .12, .68],
                           [.21, -.14, .7], [.29, -.14, .7], [.29, .14, .7],
                           [-.21, -.14, .7], [-.29, -.14, .7], [-.29, .14, .7],
                           [.3, -.14, .55], [.3, .14, .55], [.4, .17, .4]])
        normals = np.array([[0, 0, 127]] * 9 + [[127, 0, 0]] * 3)
        colors = np.zeros_like(points)
        passive_finishes(points, normals, np.arange(12).reshape(-1, 3), colors)
        self.assertGreater(colors[3, 0], colors[0, 0])
        np.testing.assert_array_equal(colors[[9, 10, 11]], colors[[3, 4, 5]])

    def test_missing_optical_finish(self):
        points = np.zeros((3, 3))
        with self.assertRaisesRegex(ValueError, "Missing reviewed optical finish"):
            optical_window(points, points, points, "ffffff")

    def test_geometry(self):
        packs = list(tools.parent.glob("*/pack.json"))
        self.assertGreaterEqual(len(packs), 2)
        for manifest in packs:
            with self.subTest(pack=manifest.parent.name):
                result = extract(manifest.parent)
                self.assertEqual(result.returncode, 0, result.stderr)
                actual = json.loads(result.stdout)
                self.assertEqual(actual, json.loads(manifest.with_name("board.json").read_text()))
                ids = [pad["id"] for part in actual["parts"] for pad in part["pads"]]
                self.assertEqual(len(ids), len(set(ids)))
                self.assertTrue(actual["outline"])
                back = actual["back"]
                self.assertIn("copper", back)
                self.assertGreater(actual["thickness"], 0)
                reverse = [pad for part in back["parts"] for pad in part["pads"]]
                self.assertEqual(len(reverse), len({pad["id"] for pad in reverse}))
                for pad in reverse:
                    if pad["id"] in ids:
                        self.assertGreater(pad["drill"], 0)

    def test_unreviewed_models(self):
        source = next(tools.parent.glob("*/models/sources.json")).parent.parent
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            for name in ("LICENSE", "board.kicad_pcb", "pack.json"):
                shutil.copyfile(source / name, pack / name)
            models = shutil.copytree(source / "models", pack / "models")
            for path in models.glob("*.step.gz"):
                path.write_bytes(gzip.compress(b"changed"))
            result = extract(pack)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Unreviewed STEP revision", result.stderr)
            self.assertEqual(result.stdout, b"")
            (models / "sources.json").write_text("{}")
            result = extract(pack)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Unreviewed model catalog", result.stderr)
            self.assertEqual(result.stdout, b"")

    def test_refusal(self):
        source = next(tools.parent.glob("*/pack.json")).parent
        for name, reason in (("board.kicad_pcb", b"Unreviewed board revision"),
                             ("LICENSE", b"Unapproved licence")):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as folder:
                pack = Path(folder)
                for file in ("LICENSE", "board.kicad_pcb", "pack.json"):
                    shutil.copyfile(source / file, pack / file)
                (pack / name).write_bytes(b"changed")
                result = extract(pack)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(reason, result.stderr)
                self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
