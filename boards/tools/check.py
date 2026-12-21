"""Regenerate each pack offline and exercise the approval guards with disposable inputs."""

import gzip
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

tools = Path(__file__).resolve().parent


def extract(pack):
    return subprocess.run(["sh", tools / "import.sh", pack], capture_output=True, check=False)


class ImportTest(unittest.TestCase):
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
