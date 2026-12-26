"""Regenerate each pack offline and exercise the approval guards with disposable inputs."""

import gzip
import hashlib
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
from appearance import optical_window, passive_finishes, raised_panels
from profiles import resolver
from check_scene import SceneTest
from check_preview import PreviewTest
from check_trial import TrialTest
from check_packages import PackageTest
from check_enrichment import EnrichmentTest
from check_workers import WorkerTest
from reconstruct import local, reconstruct
from baseline import describe, expectations, summarize, snapshot, source_geometry
from terminals import Foot, candidates, match


def extract(pack):
    return subprocess.run(["sh", tools / "import.sh", pack], capture_output=True, check=False)


class ImportTest(unittest.TestCase):
    def test_standalone_is_independent_of_pack(self):
        source = tools.parent / "boards" / "gm702b"
        published = json.loads((source / "board.json").read_text())
        self.assertTrue(published["meshes"] and published["markings"])
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            shutil.copyfile(source / "board.kicad_pcb", pack / "board.kicad_pcb")
            for name in ("pack.json", "LICENSE", "markings.json", "models"):
                (pack / name).write_bytes(b"invalid")
            run = subprocess.run(["sh", tools / "import.sh", pack, "standalone"],
                                 check=True, capture_output=True)
            job = json.loads(run.stdout)
            self.assertEqual(job["mode"], "standalone")
            self.assertIsNone(job["catalog"])
            self.assertIsNone(job["markings"])
            board = job["board"]
            self.assertFalse(board["meshes"] or board["markings"])
            self.assertTrue(all(not p["models"] for p in board["parts"] + board["back"]["parts"]))
            self.assertEqual(source_geometry(board), source_geometry(published))
            self.assertNotEqual(extract(pack).returncode, 0)

    def test_radial_fabrication(self):
        source = (tools.parent / "boards" / "bme280" / "board.kicad_pcb").read_text()
        fixture = """
        (footprint "Capacitor_THT:Radial" (layer "F.Cu") (at 108 106)
          (attr through_hole)
          (fp_text reference "C99" (at 0 0) (layer "F.SilkS"))
          (fp_circle (center 0 1) (end 2 1) (stroke (width 0.05) (type solid)) (fill none) (layer "F.Fab"))
          (pad "1" thru_hole circle (at 0 0) (size 1 1) (drill 0.5) (layers "*.Cu" "*.Mask"))
          (pad "2" thru_hole circle (at 0 2) (size 1 1) (drill 0.5) (layers "*.Cu" "*.Mask")))
        """
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            (pack / "board.kicad_pcb").write_text(source.replace("(footprint ", fixture+"(footprint ", 1))
            board = json.loads(subprocess.check_output(
                ["sh", tools / "import.sh", pack, "standalone"]))["board"]
        part = next(p for p in board["parts"] if p["reference"]=="C99")
        self.assertEqual(part["fit"]["kind"], "through")
        self.assertAlmostEqual(part["fit"]["offset"], 1, delta=.01)
        self.assertAlmostEqual(part["fit"]["width"], 4, delta=.1)

    def test_slotted_contact(self):
        source = (tools.parent / "boards" / "bme280" / "board.kicad_pcb").read_text()
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            (pack / "board.kicad_pcb").write_text(source.replace("(drill 1)", "(drill oval 1 1.5)", 1))
            board = json.loads(subprocess.check_output(["sh", tools / "import.sh", pack, "standalone"]))[
                "board"
            ]
        slot = next(m["slot"] for m in board["mounts"] if "slot" in m)
        spans = [max(p[k] for p in slot) - min(p[k] for p in slot) for k in ("x", "y")]
        self.assertAlmostEqual(max(spans), 1.5, delta=0.01)
        self.assertAlmostEqual(min(spans), 1, delta=0.01)
        ids = []
        for face in board, board["back"]:
            contact = next(p for part in face["parts"] for p in part["pads"] if "slot" in p)
            self.assertEqual(contact["slot"], slot)
            ids.append(contact["id"])
        self.assertEqual(ids[0], ids[1])

    def test_reconstruct(self):
        def pad(x, y, drill=0):
            corners = [local(x + i * 0.3, y + j * 0.2, -90) for i in (-1, 1) for j in (-1, 1)]
            return dict(**local(x, y, -90), number="1", drill=drill, outline=[corners])

        pads = [pad(x, y) for x in (1, 5) for y in (-1, 0, 1)]
        part = dict(reference="U9", package="custom", mounted=True, angle=90, x=0, y=0, pads=pads)
        fit = reconstruct(part, [], [])
        self.assertEqual((fit["axis"], fit["pitch"], fit["offsetX"]), (0, 1, 3))
        self.assertEqual(fit["kind"], "chip")
        self.assertEqual(reconstruct(dict(part, package="LGA"), [], [])["kind"], "leadless")
        small = [[dict(x=x, y=y) for x, y in [(2, -1), (4, -1), (4, 1), (2, 1), (2, -1)]]]
        self.assertIsNone(reconstruct(part, [], small))
        self.assertIsNone(reconstruct(dict(part, mounted=False), small, []))
        pair = dict(part, reference="R1", pads=[pad(1, 0), pad(5, 0)])
        self.assertEqual(reconstruct(pair, small, [])["kind"], "resistor")
        self.assertIsNone(reconstruct(pair, [], small))
        drilled = dict(pair, pads=[pad(1, 0, 0.4), pad(5, 0, 0.4)])
        self.assertEqual(reconstruct(drilled, [], [])["kind"], "through")
        self.assertIsNone(reconstruct(dict(drilled, reference="J1"), [], []))
        for name in ("TestPoint", "Fiducial", "SolderJumper", "WirePad", "MountingHole"):
            self.assertIsNone(reconstruct(dict(pair, package=name), small, []))
        unknown = dict(pair, reference="X1")
        self.assertEqual(reconstruct(unknown, small, [])["kind"], "neutral")
        self.assertIsNone(reconstruct(unknown, [small[0][:-1]], []))
        self.assertIsNone(reconstruct(dict(part, pads=pads[:-1] + [pad(5, 1.4)]), [], []))

    def test_standalone_rows(self):
        for pack, side, ref, evidence, pitch in [
            ("acs37800", False, "U1", "opposing-rows", 1.27),
            ("acs37800", False, "J7", "anchored-row", 1),
            ("bmv080", True, "J1", "anchored-row", 1),
            ("bmv080", False, "U1", "opposing-rows", 0.6),
        ]:
            with self.subTest(pack=pack, reference=ref):
                board = json.loads(
                    subprocess.check_output(["sh", tools / "import.sh", tools.parent / "boards" / pack, "standalone"])
                )["board"]
                face = board["back"] if side else board
                part = next(p for p in face["parts"] if p["reference"] == ref)
                fit = part["fit"]
                self.assertEqual((fit["evidence"], fit["pitch"]), (evidence, pitch))
                self.assertTrue(part["layout"]["courtyard"])
                if evidence == "anchored-row":
                    self.assertGreater(fit["offset"], fit["height"] / 2)

    def test_inventory_and_scoring(self):
        fp = dict(id="1", reference="R1", package="0603", models=[], dnp=False)
        expected = dict(family="resistor", kind="resistor", joints=2, estimatedSizeMm=[1.6, .8])
        wrong = describe(fp, ({"models": []}, {"family": "capacitor"}), expected, {})
        missing = describe(dict(fp, id="2", reference="R2"), None, expected, {})
        good = describe(dict(fp, id="3", reference="R3"),
                        ({"models": []}, {"family": "resistor", "fallback": ["a", "b"]}), expected, {})
        rows = [wrong, missing, good]
        summary = summarize(rows)
        self.assertIn("family-conflict", wrong["issues"])
        self.assertIn("missing-body", missing["issues"])
        self.assertEqual((summary["bodies"], summary["drawnBodies"], summary["population"]), (1, 2, 3))
        self.assertEqual(summary["resolvedPackages"], 0)
        self.assertEqual(summary["resolvedAreaMm2"], 1.28)
        self.assertEqual((summary["joints"], summary["expectedJoints"]), (2, 6))
        record = dict(version=1, audit={}, summary=summary, footprints=rows, geometry="layout")
        self.assertEqual(snapshot(record), snapshot(dict(record, extractionMs=123)))
        changed = dict(record, footprints=[wrong, missing, dict(good, marking={"text": "472"})])
        self.assertNotEqual(snapshot(record), snapshot(changed))
        with self.assertRaises(ValueError):
            expectations([dict(expected, references=["R1", "R1"])])

    def test_geometry_without_profiles(self):
        for pack, reference, count, back in [
            ("acs37800", "U1", 16, False), ("ap3012k", "Q1", 3, False),
            ("ap3012k", "D2", 2, False), ("gm702b", "IC3", 8, False),
            ("bmv080", "J1", 6, True),
        ]:
            with self.subTest(pack=pack, reference=reference):
                board = json.loads((tools.parent / "boards" / pack / "board.json").read_text())
                face = board["back"] if back else board
                source = next(p for p in face["parts"] if p["reference"] == reference)
                part = {k: source[k] for k in ("x", "y", "pads", "angle")}
                mesh = board["meshes"][source["models"][0]]
                shape = {k: mesh[k] for k in ("positions", "normals", "indices")}
                detection = candidates(shape)
                match(part, back, detection)
                leads = part["estimatedTerminals"]
                self.assertEqual(len(leads), count)
                self.assertEqual({lead["padId"] for lead in leads}, {p["id"] for p in part["pads"]})
                del part["estimatedTerminals"]
                part["x"] += 1
                match(part, back, detection)
                self.assertNotIn("estimatedTerminals", part)

    def test_ambiguous_feet(self):
        ring = [dict(x=x, y=y) for x, y in [(-1,-1), (1,-1), (1,1), (-1,1)]]
        pads = [dict(id=str(i), drill=0, outline=[ring]) for i in range(2)]
        part = dict(x=0, y=0, angle=0, pads=pads)
        feet = [Foot([i], np.array([[i/2, 0], [i/2, .5]])) for i in range(2)]
        match(part, False, (feet, None))
        self.assertNotIn("estimatedTerminals", part)

    def test_relocated_models(self):
        resolve = resolver({"A/Foo.step": 1, "B/Foo.step": 2, "C/Bar.step": 3})
        self.assertEqual(resolve("A/Foo.step"), 1)
        self.assertIsNone(resolve("other/foo.STEP"))
        self.assertEqual(resolve(r"other\bar.STEP"), 3)
        self.assertIsNone(resolve("other/unknown.step"))

    def test_model_reuse(self):
        source = tools.parent / "boards" / "bmv080"
        catalog = json.loads((source / "models/sources.json").read_text())
        ref, entry = next((k, v) for k, v in catalog.items() if v["file"] == "BMV080.step.gz")
        original = gzip.decompress((source / "models" / entry["file"]).read_bytes())
        with tempfile.TemporaryDirectory() as folder:
            pack = Path(folder)
            shutil.copyfile(source / "LICENSE", pack / "LICENSE")
            models = pack / "models"
            models.mkdir()
            info = json.loads((source / "pack.json").read_text())
            layout = (source / "board.kicad_pcb").read_bytes().replace(ref.encode(), b"local/custom.step")
            (pack / "board.kicad_pcb").write_bytes(layout)
            info["sha256"] = hashlib.sha256(layout).hexdigest()
            for data in (original, original + b"\n"):
                (models / "renamed.stp").write_bytes(data)
                model = dict(file="renamed.stp", sha256=hashlib.sha256(data).hexdigest(),
                             terminalFinish="020202")
                manifest = json.dumps({"custom.step": model}).encode()
                (models / "sources.json").write_bytes(manifest)
                info["modelCatalog"] = hashlib.sha256(manifest).hexdigest()
                (pack / "pack.json").write_text(json.dumps(info))
                result = extract(pack)
                self.assertEqual(result.returncode, 0, result.stderr)
                mesh, = json.loads(result.stdout)["meshes"].values()
                self.assertEqual("window" in mesh, data == original)
                self.assertEqual(mesh["terminalFinish"], "")
                self.assertGreater(len(mesh["panelUV"]), 0)

    def test_panel_shape(self):
        # A rounded rectangular face with a shallow wall, translated and rotated by 90 degrees.
        quadrant = [[2, .8], [1.97, .91], [1.91, .97], [1.8, 1]]
        ring = np.array([[x*s, y*t] for s,t in [(1,1),(-1,1),(-1,-1),(1,-1)]
                         for x,y in quadrant[::s*t]])
        top = np.column_stack((ring, np.ones(16)))
        xyz = np.vstack((top, top, top - [0, 0, .1]))
        normal = np.zeros_like(xyz)
        normal[:16, 2] = 127
        faces = np.array([[0, i, i+1] for i in range(1, 15)])
        def detect(points):
            return list(raised_panels(points, normal, faces, np.zeros_like(xyz)))
        self.assertEqual(len(detect(xyz[:, [1, 0, 2]] + [2, 4, .5])), 1)
        c, s = np.cos(.52), np.sin(.52)
        rotated = xyz @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        pair = np.vstack((xyz, rotated + [6, 0, 0]))
        panels = raised_panels(pair, np.vstack((normal, normal)),
                               np.vstack((faces, faces + len(xyz))), np.zeros_like(pair))
        self.assertEqual(len(list(panels)), 2)
        self.assertFalse(detect(xyz * [1, 1, 0]))
        self.assertFalse(detect(xyz * [1, 1, 10]))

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
        packs = list((tools.parent / "boards").glob("*/pack.json"))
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
                for face in actual, back:
                    held = {item["net"] for item in face["nets"] if item["copper"]}
                    pads = [pad for part in face["parts"] for key in ("pads", "copperOnly") for pad in part.get(key, ())]
                    self.assertEqual({pad["net"] for pad in pads if pad["net"]} - held, set())
                    self.assertNotIn("", held)
                self.assertGreater(actual["thickness"], 0)
                reverse = [pad for part in back["parts"] for pad in part["pads"]]
                self.assertEqual(len(reverse), len({pad["id"] for pad in reverse}))
                for pad in reverse:
                    if pad["id"] in ids:
                        self.assertGreater(pad["drill"], 0)

    def test_unreviewed_models(self):
        source = next((tools.parent / "boards").glob("*/models/sources.json")).parent.parent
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
        source = next((tools.parent / "boards").glob("*/pack.json")).parent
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
