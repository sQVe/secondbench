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

    def test_layout_wrappers(self):
        layout = (tools.parent / "ap3012k" / "board.kicad_pcb").read_bytes()
        for source in (b"\xef\xbb\xbf" + layout, layout.rstrip()[:-1] + b" (embedded_files))",
                       layout.replace(b'(generator "pcbnew")', b'(generator embedded_files)')):
            with self.subTest(size=len(source)):
                result = preview(source)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(json.loads(result.stdout)["parts"])

    def test_duplicate_drilled_pad_ids(self):
        layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in layout.splitlines() if b'thru_hole oval' in line)
        layout = layout.replace(line, line[:-1] + b"\n" + line.replace(b"(at 0 0)", b"(at 4 0)"))

        def identities():
            result = preview(layout)
            self.assertEqual(result.returncode, 0, result.stderr)
            board = json.loads(result.stdout)

            def pads(side):
                part = next(p for p in side["parts"] if p["reference"] == "J1")
                self.assertEqual(len(part["pads"]), 2)
                for pad in part["pads"]:
                    self.assertEqual(pad["sourceId"], "a0c0a000-1234-4321-8000-012345678903")
                return {pad["x"]: pad["id"] for pad in part["pads"]}

            front = pads(board)
            self.assertEqual(len(set(front.values())), 2)
            self.assertEqual(front, pads(board["back"]))
            return front

        self.assertEqual(identities(), identities())

    def test_missing_ids_are_stable_across_faces_and_jobs(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in source.splitlines() if b'thru_hole oval' in line)
        land = line.split(b" (tstamp ")[0] + b")"
        source = source.replace(line, land + b"\n" + land.replace(b"(at 0 0)", b"(at 4 0)") + b")")
        runs = [json.loads(preview(source).stdout) for _ in range(2)]
        for board in runs:
            front = next(p for p in board["parts"] if p["reference"] == "J1")
            back = next(p for p in board["back"]["parts"] if p["reference"] == "J1")
            diode = next(p for p in board["back"]["parts"] if p["reference"] == "D1")
            self.assertEqual(front["footprintId"], back["footprintId"])
            self.assertNotEqual(front["footprintId"], diode["footprintId"])
            self.assertEqual(front["pads"], back["pads"])
            self.assertEqual(len({p["id"] for p in front["pads"]}), 2)
            self.assertEqual(diode["pads"][0]["id"], "a0c0a000-1234-4321-8000-012345678901")
        self.assertEqual(runs[0], runs[1])

    def test_mount_limit(self):
        layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in layout.splitlines() if b'thru_hole oval' in line)
        for count, code in ((300, 0), (301, 14)):
            with self.subTest(count=count):
                result = preview(layout.replace(line, (line[:-1] + b"\n") * count + b")"))
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(bool(result.stdout), code == 0)
