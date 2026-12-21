"""Check the real sandbox and fail-closed policy with disposable copies."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class ImportTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.pack = Path(temporary.name)
        for name in ("import.sh", "import.py", "LICENSE", "sensor-breakout.kicad_pcb"):
            shutil.copyfile(Path(__file__).with_name(name), self.pack / name)

    def extract(self):
        return subprocess.run(["sh", "import.sh"], cwd=self.pack, capture_output=True, check=False)

    def test_geometry(self):
        result = self.extract()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), json.loads(Path(__file__).with_name("front.json").read_text()))

    def test_refusal(self):
        for name, reason in (("sensor-breakout.kicad_pcb", b"Unreviewed board revision"),
                             ("LICENSE", b"Unapproved licence")):
            with self.subTest(name=name):
                (self.pack / name).write_bytes(b"changed")
                result = self.extract()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(reason, result.stderr)
                self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
