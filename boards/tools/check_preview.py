"""Private imports accept only layout bytes on stdin and return the public geometry shape."""

import json
from pathlib import Path
import subprocess
import unittest

tools = Path(__file__).resolve().parent


def preview(source):
    return subprocess.run(["sh", tools / "import.sh", "-", "preview"], input=source,
                          capture_output=True, timeout=30)


class PreviewTest(unittest.TestCase):
    def test_private_projection(self):
        pack = tools.parent / "ap3012k"
        result = preview((pack / "board.kicad_pcb").read_bytes())
        self.assertEqual(result.returncode, 0, result.stderr)
        board = json.loads(result.stdout)
        self.assertEqual(board["licence"], "Unpublished")
        self.assertNotIn("inventory", board)
        self.assertTrue(all(part["footprintId"] for part in board["parts"]))
        self.assertFalse(board["meshes"] or board["markings"])
        expected = json.loads((pack / "board.json").read_bytes())
        for face in (None, "back"):
            def pads(data):
                side = data[face] if face else data
                return {pad["id"]: pad["net"] for part in side["parts"] for pad in part["pads"]}
            self.assertEqual(pads(board), pads(expected))

    def test_only_one_complete_board(self):
        layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        for source in (layout + layout, layout + b"unexpected", layout.rstrip()[:-1]):
            with self.subTest(size=len(source)):
                result = preview(source)
                self.assertEqual(result.returncode, 10)
                self.assertFalse(result.stdout)

    def test_no_edge_cuts(self):
        layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        result = preview(layout.replace(b'"Edge.Cuts"', b'"Dwgs.User"'))
        self.assertEqual(result.returncode, 11)
        self.assertFalse(result.stdout)

    def test_embedded_assets(self):
        result = preview(b'(kicad_pcb (embedded_files (file (name "board.step"))))')
        self.assertEqual(result.returncode, 13)
        self.assertFalse(result.stdout)

    def test_invalid_layout(self):
        for source in (b"not a board", b"(kicad_pcb)", b" " * (4 * 1024**2 + 1)):
            with self.subTest(size=len(source)):
                result = preview(source)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(result.stdout)
