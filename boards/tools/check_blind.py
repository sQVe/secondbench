"""Exercise the blind evaluation's failure paths and gates on synthetic and retired boards."""

from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
import copy
import gzip
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import blind
import blind_checks
import blind_inputs
import blind_limits
import blind_run
import blind_score
import rehearse_blind
from blind_checks import check, compare
from blind_inputs import RETIRED, SLOTS, at, centers, check_annotations, check_slots, drills, folder, read
from inventory import inventory, items
from rehearse_blind import describe, write_layout, write_slot, write_slots

LAYOUT = r"""(kicad_pcb (version 20171130) (net 1 "A \"x\"") (zone (polygon (pts (xy 0 0))))
  (module Lab:Chip (layer F.Cu) (at 100 50 90)
    (fp_text reference U1 (at 0 0) (layer F.SilkS))
    (pad 1 smd rect (at -2 0 90) (size 1 1) (layers F.Cu F.Mask) (net 1 "A \"x\""))
    (pad 2 smd rect (at 2 0 90) (size 1 1) (layers F.Cu F.Mask)))
  (footprint "Lab:Pin" (layer "B.Cu") (uuid "11111111-1111-1111-1111-111111111111") (at 110 50)
    (attr through_hole dnp) (property "Reference" "J1" (at 0 0))
    (pad "1" thru_hole circle (at 1 0) (size 2 2) (drill oval 0.8 1.2) (layers "*.Cu" "*.Mask")
      (net "B") (uuid "22222222-2222-2222-2222-222222222222"))
    (pad "" np_thru_hole circle (at 3 0) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask")))
  (footprint "Lab:Dot" (layer "F.Cu") (at 120 50) (property "Reference" "REF**"))
  (footprint "Lab:Dot" (layer "F.Cu") (at 121 50) (property "Reference" "REF**")))"""
LEGACY = """(kicad_pcb (version 20171130) (host pcbnew "x") (general (thickness 1.6)) (page A4)
  (layers (0 Top signal) (31 "Bottom Side" signal hide) (37 F.SilkS user) (38 B.Mask user) (39 F.Mask user)
    (44 Edge.Cuts user)) (net 0 "")
  (module Lab:Top (layer Top) (at 10 10) (fp_text reference U1 (at 0 0) (layer F.SilkS))
    (pad 1 smd rect (at -2 0) (size 1 1) (drill 0.5) (layers Top F.Mask))
    (pad 2 smd rect (at 2 0) (size 1 1) (layers Top)))
  (module Lab:Rear (layer "Bottom Side") (at 20 10) (fp_text reference U2 (at 0 0) (layer F.SilkS))
    (pad 1 smd rect (at 0 0) (size 1 1) (layers "Bottom Side" B.Mask)))
  (module Lab:Pins (layer Top) (at 10 20) (fp_text reference J1 (at 0 0) (layer F.SilkS))
    (pad 1 thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers "Bottom Side" B.Mask))
    (pad 2 thru_hole circle (at 4 0) (size 2 2) (drill 1) (layers Top *.Mask))
    (pad 3 thru_hole circle (at 8 0) (size 2 2) (drill 1) (layers F.Mask))
    (pad 4 np_thru_hole circle (at 12 0) (size 2 2) (drill 1) (layers *.Cu *.Mask)))
  (gr_line (start 0 0) (end 40 0) (layer Edge.Cuts) (width 0.1))
  (gr_line (start 40 0) (end 40 30) (layer Edge.Cuts) (width 0.1))
  (gr_line (start 40 30) (end 0 30) (layer Edge.Cuts) (width 0.1))
  (gr_line (start 0 30) (end 0 0) (layer Edge.Cuts) (width 0.1)))
"""
PIN = "22222222-2222-2222-2222-222222222222"
STATE = dict(changed=[], tools=[], base="f" * 40, sha256="1")


def projection():
    def pad(key, number, net, x, y, drill=0):
        return dict(id=key, number=number, net=net, x=x, y=y, drill=drill)

    def part(ref, pads):
        return dict(reference=ref, pads=pads, layout={})

    pins = [pad("derived:pad:0:0", "1", "A", 0, 12), pad("derived:pad:0:1", "2", "", 0, 8)]
    through = pad(PIN, "1", "B", 11, 10, 0.8)
    return dict(
        parts=[part("U1", pins), dict(reference="J1", pads=[through]), part("REF**", []), part("REF**", [])],
        mounts=[dict(x=11, y=10), dict(x=13, y=10)],
        back=dict(parts=[part("J1", [through])]),
    )


def annotations():
    def probe(x, back, pad=None):
        spot = dict(x=x, y=50, back=back, point="p", part=pad and pad[0])
        return spot | dict(pad=pad and dict(footprint=pad[0], number=pad[1]))

    names = [f["name"] for f in inventory(LAYOUT)[1:]]
    group = dict(family="sop", kind="chip", back=False, estimatedSizeMm=[4, 5], joints=2, leadRows=[1, 1])
    group["basis"] = dict(fit="bom S1", kind="layout", side="layout", size="standard S1, page 2", leads="photo S1")
    probes = [probe(100, False, ("U1", "1")), probe(111, True, ("J1", "1"))]
    probes += [probe(x, back) for x in range(101, 109) for back in (False, True)]
    reasons = dict.fromkeys(names, "bom S1: not fitted")
    population = dict(annotator="a", references=[dict(id="S1")], excluded=["J1", "REF**"], optional=[])
    population |= dict(critical=["U1"], reasons=reasons, noAccess={}, linked=[], uncertain=[], centers=[], dropped=[])
    return {
        "population.json": population,
        "expectations.json": [dict(group, references=["U1"])],
        "probes.json": probes,
    }


def target(**changes):
    base = dict(family="sop", kind="chip", back=False, estimatedSizeMm=[4, 5], joints=8, leadRows=[4, 4])
    return base | dict(unsettled=None, sideNotInFile=None) | changes


UNKNOWN_SIZE = dict(estimatedSizeMm=None, unsettled=dict(size=dict(why="no source", atMost=[4, 5])))
UNKNOWN_LEADS = dict(leadRows=None, unsettled=dict(leads=dict(why="no source", atMost=8)))


def placement(**changes):
    found = dict(family="chip", back=False, size=[4, 5], bends=[0] * 4 + [1] * 4, feet=["p"] * 8)
    return found | dict(directions=[], fallback=[], deposits=[]) | changes


def success(slot, placements=None, **claims):
    """Build one scored slot with ten sound parts, some replaced by the given claims."""
    expected = {f"U{i}": target() for i in range(10)} | claims
    found = {name: placement() for name in expected} | (placements or {})
    covered = blind_score.coverage(expected, found)
    covered |= {key: [] for key in ("packages", "resolvedPackages", "critical", "neutral", "missing", "unexpected")}
    passed = dict(workers="pass", sessions="pass")
    return dict(slot=slot, standalone="success", coverage=covered, contacts=sound_contacts(), isolation=passed)


def sound_contacts():
    contacts = {key: [] for key in (*blind_score.CONTACT_ERRORS, *blind_score.UNSURE)}
    return contacts | dict(probes=8, drills=1, padCenters=2, reachedCenters=1)


def drawn(output, projection_sha, **changes):
    """Write a complete capture as the sealed script would."""
    views = [dict(mode=m, back=b, inked=0.5, colors=40, errors=[]) for m, b in sorted(blind_score.VIEWS)]
    capture = dict(projection=projection_sha, scripts=blind_run.hashes(blind_run.VIEWERS), chrome="1", problems=[])
    capture |= dict(views=views, images={blind_run.picture(view): blind_run.digest(b"image") for view in views})
    for name in capture["images"]:
        (output / name).write_bytes(b"image")
    (output / "views.json").write_text(json.dumps(capture | changes))


class BlindTest(unittest.TestCase):
    def setUp(self):
        fewer = patch.object(blind_score, "RESAMPLES", 20)
        fewer.start()
        self.addCleanup(fewer.stop)

    def folder(self):
        made = tempfile.TemporaryDirectory()
        self.addCleanup(made.cleanup)
        return Path(made.name)

    def quietly(self, *args):
        """Run the command line and return its exit code with everything it printed."""
        printed = io.StringIO()
        with patch("sys.argv", ["blind.py", *map(str, args)]), redirect_stdout(printed), redirect_stderr(printed):
            return blind.main(), printed.getvalue()

    def recorded(self, root):
        """Record a first run whose worker, checks and browser are stand-ins."""
        write_slots(root)
        self.fakes = dict(
            product=lambda: dict(STATE),
            toolchain=lambda: dict(chrome="1"),
            preflight=lambda: dict(workers="pass", sessions="pass"),
            worker=lambda raw: [dict(error="timeout", sha256="a", ms=1), dict(error="timeout", sha256="a", ms=1)],
        )
        started = patch.multiple(blind_run, **self.fakes)
        started.start()
        self.addCleanup(started.stop)
        code, printed = self.quietly("--root", root, "seal")
        self.assertEqual(code, 0, printed)
        return printed.split()[-1]

    def test_inventory_reads_both_formats_and_rotates_pads(self):
        parts = {f["name"]: f for f in inventory(LAYOUT)}
        self.assertEqual(len(parts), 4)
        first = parts["U1"]["pads"][0]
        self.assertEqual((first["x"], first["y"], first["net"], first["id"]), (100, 52, 'A "x"', None))
        pin, hole = parts["J1"]["pads"]
        self.assertEqual((pin["id"], pin["drill"], pin["copper"]), (PIN, 0.8, [True, True]))
        self.assertEqual((hole["drill"], hole["copper"]), (1, [False, False]))
        self.assertTrue(parts["J1"]["back"] and parts["J1"]["dnp"])
        self.assertIn("REF** (derived:footprint:2)", parts)
        for broken in ("(gerber)", LAYOUT[:-1], "(kicad_pcb " + "(" * 200, '(kicad_pcb (net 1 "A))'):
            with self.assertRaises(ValueError):
                inventory(broken)

    def test_a_quote_within_a_bare_word_is_part_of_it(self):
        self.assertEqual(list(items('(kicad_pcb (net 1 A"B))')), [["net", "1", 'A"B']])

    def test_inventory_follows_kicad_on_renamed_layers_and_plated_holes(self):
        parts = {f["reference"]: f for f in inventory(LEGACY)}
        self.assertEqual([parts[name]["back"] for name in ("U1", "U2", "J1")], [False, True, False])

        def faces(name, key):
            return ["".join(face for face, on in zip("FB", p[key], strict=True) if on) for p in parts[name]["pads"]]

        self.assertEqual((faces("U1", "copper"), faces("U1", "mask")), (["F", "F"], ["F", ""]))
        self.assertEqual((faces("U2", "copper"), faces("U2", "mask")), (["B"], ["B"]))
        self.assertEqual(faces("J1", "copper"), ["FB", "FB", "FB", ""])
        self.assertEqual(faces("J1", "mask"), ["B", "FB", "F", "FB"])
        self.assertEqual([p["number"] for p in parts["J1"]["pads"]][:3], ["1", "2", ""])
        self.assertEqual([p["drill"] for p in parts["U1"]["pads"]], [0, 0])
        found = {(c["footprint"], c["back"]) for c in centers(inventory(LEGACY))}
        self.assertEqual(found, {("U1", False), ("U2", True)})

    def test_real_import_of_renamed_layers_and_one_sided_holes_matches(self):
        first = blind_run.worker(LEGACY.encode())[0]
        evidence = check(first["preview"], blind_inputs.inventory(LEGACY.encode()), [])
        self.assertEqual(evidence["layout"]["issues"], [])
        self.assertEqual((evidence["layout"]["pads"], evidence["layout"]["drills"]), (6, 4))

    def test_overlapping_centers_and_shared_holes_name_every_possible_owner(self):
        shapes = "(primitives (gr_poly (pts (xy 0 0) (xy 6 0) (xy 6 1)) (width 0.2)))"
        parts = f"""(footprint "Lab:Two" (layer "F.Cu") (at 10 10 90) (property "Reference" "A")
          (pad "1" smd rect (at 0 0 90) (size 4 1) (layers "F.Cu" "F.Mask"))
          (pad "2" smd custom (at 0 9 90) (size 1 1) (layers "F.Cu" "F.Mask") {shapes})
          (pad "3" thru_hole circle (at 20 0 90) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask")))
        (footprint "Lab:Pad" (layer "F.Cu") (at 10 8.5) (property "Reference" "B")
          (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask"))
          (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu" "F.Mask"))
          (pad "3" smd rect (at 9.5 -3) (size 1 1) (layers "F.Cu" "F.Mask"))
          (pad "4" thru_hole circle (at 0 -18.4) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask")))"""
        footprints = inventory(f"(kicad_pcb {parts})")
        others = {at(c)[:2]: c["others"] for c in centers(footprints)}
        self.assertEqual(others[("B", "1")], {("A", "1")})
        self.assertEqual(others[("B", "3")], {("A", "2")})
        self.assertEqual((others[("B", "2")], others[("A", "1")]), (set(), set()))
        self.assertEqual({len(d["owners"]) for d in drills(footprints)}, {2})

    def test_import_must_match_every_pad_net_and_drill(self):
        footprints = inventory(LAYOUT)
        matched, owners = compare(footprints, projection())
        self.assertEqual((matched["issues"], matched["shift"]), ([], [100, 40]))
        self.assertEqual(owners[PIN], ("J1", "1"))

        def pads(board):
            return board["parts"][0]["pads"]

        changes = (
            lambda b: pads(b).pop(),
            lambda b: pads(b).append(dict(pads(b)[0], id="derived:pad:0:9")),
            lambda b: pads(b)[1].update(y=8.01),
            lambda b: pads(b)[1].update(net="A"),
            lambda b: pads(b)[1].update(id=PIN),
            lambda b: b["back"]["parts"][0]["pads"][0].update(id="33333333-3333-3333-3333-333333333333"),
            lambda b: b["mounts"].pop(),
            lambda b: b["mounts"][0].update(x=11.1),
            lambda b: b["parts"].pop(),
        )
        for index, change in enumerate(changes):
            with self.subTest(index):
                board = copy.deepcopy(projection())
                change(board)
                self.assertTrue(compare(footprints, board)[0]["issues"])

    def test_holes_in_a_column_may_differ_by_a_hair(self):
        footprints, board = inventory(LAYOUT), projection()
        hole = board["mounts"][0]
        lower = dict(hole, x=hole["x"] - 0.0004, y=hole["y"] + 5)
        board["mounts"].append(lower)
        part = next(f for f in footprints if any(p["drill"] for p in f["pads"]))
        pad = next(p for p in part["pads"] if p["drill"])
        part["pads"].append(dict(pad, y=pad["y"] + 5))
        self.assertNotIn("drills", compare(footprints, board)[0]["issues"])

    def test_annotations_state_or_openly_withhold_every_claim(self):
        footprints = inventory(LAYOUT)

        def doubt(a, key, field, most):
            a["expectations.json"][0].update({key: None}, unsettled={field: dict(why="no source", atMost=most)})
            a["expectations.json"][0]["basis"].pop(field)

        def hide_front(a):
            a["probes.json"].pop(0)
            a["population.json"]["noAccess"] = dict(front="photo S1: a shield covers it")

        for change in (
            lambda a: None,
            hide_front,
            lambda a: doubt(a, "estimatedSizeMm", "size", [5, 5]),
            lambda a: doubt(a, "leadRows", "leads", 2),
        ):
            accepted = annotations()
            change(accepted)
            self.assertEqual(set(check_annotations(accepted, footprints)["expected"]), {"U1"})

        def group(**changes):
            return lambda a: a["expectations.json"][0].update(changes)

        def basis(**changes):
            return lambda a: a["expectations.json"][0]["basis"].update(changes)

        def population(**changes):
            return lambda a: a["population.json"].update(changes)

        for index, change in enumerate((
            population(excluded=["REF**"]),
            population(excluded=["J1", "REF**", "U1"]),
            population(excluded=["J1", "REF**", "R9"]),
            population(annotator=""),
            population(critical=["J1"]),
            population(reasons={}),
            population(reasons=dict.fromkeys([f["name"] for f in footprints], "bom S9: unlisted source")),
            population(excluded=["REF**"], optional=["J1"]),
            population(linked=[dict(name="J1", anchor="U1")]),
            population(unassigned=[dict(names=["U1"])]),
            population(noAccess=dict(front="photo S1: contradicts an accessible probe")),
            population(centers=[dict(footprint="U1", number="1", x=0, y=0, back=False, owners=[], why="w")]),
            group(leadRows=[2, 1]),
            group(leadRows=None),
            group(kind=None),
            group(estimatedSizeMm=[4, 0]),
            group(kind="neutral"),
            group(kind="leadless"),
            group(family="SOP"),
            group(joints=1),
            *(basis(**{field: text}) for field, text in (
                ("size", "layout"), ("size", "layout S1, page 2"), ("size", "estimated"), ("size", "bom S1, page 2"),
                ("size", "standard S1"), ("size", "standard S9, page 2"), ("leads", "layout"), ("leads", "estimated"),
                ("side", ""), ("kind", "estimated"),
            )),
            lambda a: doubt(a, "kind", "kind", 1),
            lambda a: doubt(a, "estimatedSizeMm", "size", [5]),
            lambda a: doubt(a, "leadRows", "leads", 0),
            group(unsettled=dict(size=dict(why="no source", atMost=[5, 5]))),
            population(dropped=[dict(x=1, y=1, back=False, why="")]),
            population(centers=[dict(footprint="U1", number="1", x=100, y=52, back=False, owners=None, why="w")]),
            group(references=["REF**"]),
            lambda a: a["expectations.json"][0].pop("leadRows"),
            lambda a: a["probes.json"][0]["pad"].update(number="9"),
            lambda a: a["probes.json"][0].update(pad="DECIDE"),
            lambda a: a["probes.json"][0].update(part="R9"),
            lambda a: a["probes.json"][0].pop("part"),
            lambda a: a["probes.json"].pop(0),
            lambda a: a["probes.json"].append(a["probes.json"][0]),
            lambda a: a.update({"probes.json": a["probes.json"][:7]}),
        )):
            with self.subTest(index):
                changed = annotations()
                change(changed)
                with self.assertRaises((ValueError, KeyError, TypeError)):
                    check_annotations(changed, footprints)

    def test_a_side_is_left_out_only_when_the_layout_names_the_other(self):
        footprints = inventory(LAYOUT)

        def accepted(**changes):
            changed = annotations()
            group = changed["expectations.json"][0]
            group.update(dict(back=True, sideNotInFile="Seen on the rear") | changes)
            group["basis"] = dict(group["basis"], side=changes.get("side", "photo S1"))
            group.pop("side", None)
            changed["probes.json"][0].update(part=changes.get("part"), pad=None)
            changed["population.json"]["noAccess"] = dict(front="photo S1: dropped")
            try:
                return check_annotations(changed, footprints)["expected"]["U1"]["sideNotInFile"]
            except ValueError:
                return False

        self.assertEqual(accepted(), "Seen on the rear")
        for changes in (dict(back=False), dict(side="layout"), dict(sideNotInFile=" "), dict(part="U1")):
            with self.subTest(changes):
                self.assertFalse(accepted(**changes))

    def test_seal_needs_new_and_complete_boards(self):
        root = self.folder()
        write_slots(root)
        self.assertEqual(check_slots(root, SLOTS)[0], {})

        def replace(slot, source, **credit):
            pack = folder(root, slot)
            (pack / "board.kicad_pcb.gz").write_bytes(gzip.compress(source))
            changed = read(pack / "source.json") | dict(sha256=blind_run.digest(source)) | credit
            (pack / "source.json").write_text(json.dumps(changed))

        first = blind_inputs.layout(folder(root, SLOTS[0]) / "board.kicad_pcb.gz")
        for name, data in annotations().items():
            (folder(root, SLOTS[3]) / name).write_text(json.dumps(data))
        second = folder(root, SLOTS[1]) / "source.json"
        renamed = f"synthetic {SLOTS[0].upper()} "
        second.write_text(second.read_text().replace(f"Synthetic {SLOTS[1]}", renamed))
        for name in blind_inputs.ANNOTATIONS:
            (folder(root, SLOTS[2]) / name).write_bytes((folder(root, SLOTS[0]) / name).read_bytes())
        replace(SLOTS[2], first + b"\n")
        moved = "https://raw.githubusercontent.com/Olimex/ESP32-POE/r1/other.kicad_pcb"
        replace(SLOTS[4], write_layout(describe(4)), url=moved)
        (folder(root, SLOTS[5]) / "probes.json").write_text("{")
        (folder(root, SLOTS[6]) / "LICENSE").unlink()
        problems, reviews = check_slots(root, SLOTS)
        for slot, reason in zip(SLOTS[1:7], (f"same project as {SLOTS[0]}", f"a relative of {SLOTS[0]}", "ValueError",
                                             "same upstream as esp32-poe", "JSONDecodeError", "LICENSE"), strict=True):
            self.assertIn(reason, problems[slot])
        self.assertEqual(len(problems), 6)
        # A slot that isn't asked for is still compared, but only the requested one is reported.
        self.assertEqual(set(check_slots(root, SLOTS[2:3])[0]), {SLOTS[2]})
        self.assertIn(f"a relative of {SLOTS[2]}", check_slots(root, SLOTS[:1])[0][SLOTS[0]])
        self.assertEqual(set(reviews[SLOTS[7]]["excluded"]), {"J8", "TP9", "TP10", "NT1"})
        with patch.multiple(blind_run, product=lambda: dict(STATE), toolchain=dict):
            code, printed = self.quietly("--root", root, "seal")
        self.assertEqual(code, blind.FAULT)
        self.assertIn("Not ready to seal", printed)

    def test_retired_boards_are_never_new(self):
        source = blind_run.TOOLS.parent / "bme280" / "board.kicad_pcb"
        footprints = inventory(source.read_text())
        root = self.folder()
        write_slots(root)
        known, layouts = blind_inputs.earlier_boards(root)
        self.assertEqual(known[blind_run.digest(source.read_bytes())], "bme280")
        layouts["shifted"] = blind_inputs.places([f | dict(x=f["x"] + 5) for f in footprints])
        self.assertEqual(blind_inputs.relative("shifted", ["bfo9000", "bme280"], layouts, {}), "bme280")
        self.assertEqual(known["github.com/keebio/bfo9000-pcb"], "bfo9000")
        copied = folder(root, RETIRED[4])
        (folder(root, SLOTS[0]) / "board.kicad_pcb.gz").write_bytes((copied / "board.kicad_pcb.gz").read_bytes())
        data = read(folder(root, SLOTS[0]) / "source.json") | dict(sha256=read(copied / "source.json")["sha256"])
        (folder(root, SLOTS[0]) / "source.json").write_text(json.dumps(data))
        for name in blind_inputs.ANNOTATIONS:
            (folder(root, SLOTS[0]) / name).write_bytes((copied / name).read_bytes())
        self.assertIn(f"same layout as {RETIRED[4]}", check_slots(root, SLOTS[:1])[0][SLOTS[0]])
        (copied / "source.json").unlink()
        with self.assertRaisesRegex(ValueError, RETIRED[4]):
            check_slots(root, SLOTS[:1])

    def test_a_board_with_too_many_unsettled_parts_is_replaced(self):
        parts = describe(0)
        fitted = len(rehearse_blind.annotate(parts)["expectations.json"])

        def problem(limit):
            with patch.object(blind_inputs, "BOARD_UNSETTLED", limit):
                return blind_inputs.check_slot(root, SLOTS[0])

        root = self.folder()
        path = write_slot(root, SLOTS[0], parts) / "expectations.json"
        groups = read(path)
        groups[0].update(leadRows=None, unsettled=dict(leads=dict(why="no source", atMost=2)))
        path.write_text(json.dumps(groups))
        self.assertEqual(blind_inputs.BOARD_UNSETTLED, 0.05)
        self.assertIn("Replace this board", problem(0.05))
        self.assertIn("Replace this board", problem(0.99 / fitted))
        self.assertNotIsInstance(problem(1 / fitted), str)

    def test_the_reader_refuses_an_odd_layout_with_its_own_exit_code(self):
        tool = [sys.executable, "-I", blind_run.TOOLS / "inventory.py"]
        pad = '(pad "1" smd rect (at 0 0) (size {} 1) (layers "F.Cu"))'
        part = '(kicad_pcb (footprint "A" (layer "F.Cu") (at {} 0) {}))'
        sound = part.format(1, pad.format(1))
        self.assertEqual(subprocess.run(tool, input=sound.encode(), capture_output=True).returncode, 0)
        for text, reason in (
            ("(gerber)", "Not a KiCad layout"),
            (part.format("1e999", pad.format(1)), "isn't finite"),
            (part.format("nan", pad.format(1)), "isn't finite"),
            (part.format(1, pad.format("1e999")), "ValueError"),
            ("(kicad_pcb (footprint))", "IndexError"),
            (part.format(1, '(pad "1" smd rect (at 0 0) (size 1) (layers "F.Cu"))'), "ValueError"),
            ("# note\n(gerber)", "Not a KiCad layout"),
            ('(kicad_pcb (footprint "A" (layer "F.Cu") (at 1 0) (property "Reference" (at 0 0)) (pad)))', "Error"),
            ('(kicad_pcb (footprint "A" (layer "F.Cu") (at 1 0) (uuid (x))))', "TypeError"),
        ):
            with self.subTest(text):
                done = subprocess.run(tool, input=text.encode(), capture_output=True)
                self.assertEqual(done.returncode, blind_inputs.REFUSED, done.stderr)
                self.assertIn(reason, done.stderr.decode())
                with self.assertRaisesRegex(ValueError, "refused the layout"):
                    blind_inputs.inventory(text.encode())
        code = self.quietly("--root", self.odd_board("(gerber)"), "validate", SLOTS[0])
        self.assertIn("The inventory refused the layout: ValueError: Not a KiCad layout", code[1])
        starved = "import runpy, sys, re; from unittest.mock import patch\n"
        starved += "with patch('re.match', side_effect={}): runpy.run_path(sys.argv[1], run_name='__main__')"
        for error, code in (("MemoryError", 1), ("RuntimeError", 1), ("AttributeError", 3)):
            run = [sys.executable, "-c", starved.format(error), blind_run.TOOLS / "inventory.py"]
            self.assertEqual(subprocess.run(run, input=sound.encode(), capture_output=True).returncode, code, error)

    def odd_board(self, text):
        root = self.folder()
        write_slots(root)
        pack = folder(root, SLOTS[0])
        (pack / "board.kicad_pcb.gz").write_bytes(gzip.compress(text.encode()))
        source = read(pack / "source.json") | dict(sha256=blind_run.digest(text.encode()))
        (pack / "source.json").write_text(json.dumps(source))
        return root

    def test_an_unreadable_neighbour_is_named_with_its_reason(self):
        root = self.odd_board("(gerber)")
        _, printed = self.quietly("--root", root, "validate", SLOTS[1])
        self.assertIn(f"{SLOTS[0]} can't be compared", printed)
        self.assertIn("Not a KiCad layout", printed)

    def test_the_reader_accepts_what_the_importer_accepts(self):
        def found(raw):
            return blind_inputs.inventory(raw)

        def same(raw, wanted, imported=True):
            """Compare with a plainly written layout, and with the real importer."""
            self.assertEqual(found(raw), wanted)
            if imported:
                board = blind_run.worker(raw)[0]["preview"]
                self.assertEqual(compare(wanted, board)[0]["issues"], [])

        plain = write_layout(describe(0)).decode()
        whole = found(plain.encode())
        # KiCad reads this one, but the importer refuses it, which is a result and not the reader's to decide.
        same(("# made by a script (v1\n" + plain).encode(), whole, imported=False)
        same(plain.replace("\n", "\n  # note ( here\n", 1).encode(), whole)
        named = LEGACY.replace("Lab:Pins", "Lab:Pins\u00b5")
        same(named.encode("latin-1"), found(named.encode()))
        self.assertEqual(found(b"\xef\xbb\xbf" + named.encode())[2]["package"], "Lab:Pins\u00b5")
        # A hash inside a line or a name starts no comment.
        self.assertEqual(found(plain.replace("Resistor_SMD:", "#1 Resistor_SMD:").encode())[0]["package"][:2], "#1")

        def added(layer='(layer "F.Cu")', place="(at 0 0)", size="(size 1.524 1.524)"):
            part = f'(footprint "Lab:Z" {layer} (uuid "33333333-0000-4000-8000-000000000001") (at 170 60)'
            part += ' (property "Reference" "Z1" (at 0 0) (layer "F.SilkS"))'
            part += f'(pad "1" smd rect {place} {size} (layers "F.Cu" "F.Mask")))'
            return (plain.rstrip()[:-1] + part + ")\n").encode()

        for missing in ("layer", "place", "size"):
            with self.subTest(missing):
                same(added(**{missing: ""}), found(added()))

    def test_an_arc_in_a_custom_pad_reaches_as_far_as_it_bulges(self):
        # Three quarters of a circle. Its left and lower edges lie beyond the listed points.
        arc = "(arc (start 2 0) (mid -1.414 1.414) (end 0 -2))"
        shape = f"(primitives (gr_poly (pts (xy 1 0) {arc} (xy 1 -1)) (width 0.2)))"
        pad = f'(pad "1" smd custom (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") {shape})'
        text = f'(kicad_pcb (footprint "Lab:Arc" (layer "F.Cu") (at 0 0) (property "Reference" "A") {pad}))'
        found = inventory(text)[0]["pads"][0]
        self.assertTrue(blind_inputs.within(found, 0, 2.09))
        self.assertTrue(blind_inputs.within(found, -2.09, 0))
        self.assertFalse(blind_inputs.within(found, 0, -9))

    def test_contacts_count_every_error_and_never_credit_doubt(self):
        layout = write_layout(describe(0)).decode()
        footprints = inventory(layout)
        root = self.folder()
        pack = write_slot(root, SLOTS[0], describe(0))
        inputs = {name: read(pack / name) for name in blind_inputs.ANNOTATIONS}

        def rays(claims):
            fitted = claims["expected"].keys() | claims["optional"]
            for kind, p in blind_score.points(footprints, inputs["probes.json"]):
                pad = p.get("pad") if kind == "probe" else p if kind == "center" else None
                owner = [pad["footprint"], pad["number"]] if pad else None
                if kind == "drill":
                    owner = next((list(o) for o in p["owners"] if o[0] in fitted), None)
                place = {key: p[key] for key in ("x", "y", "back")}
                yield dict(place, kind=kind, owner=owner, elevation=0, openBore=kind == "drill" or None)

        def errors(change=lambda hits: None, owners="keep"):
            changed = copy.deepcopy(inputs)
            if owners != "keep":
                changed["population.json"]["centers"][0]["owners"] = owners
            claims = check_annotations(changed, footprints)
            hits = list(rays(claims))
            change(hits)
            result = blind_score.score_contacts(footprints, inputs["probes.json"], claims, hits)
            return {key: len(value) for key, value in result.items() if isinstance(value, list) and value}

        def hit(kind, index, **changes):
            def change(hits):
                [h for h in hits if h["kind"] == kind][index].update(changes)
            return change

        empty = [i for i, d in enumerate(drills(footprints)) if d["owners"][0][0] == "J8"][0]
        self.assertEqual(errors(), {})
        self.assertEqual(errors(hit("probe", 0, owner=["U6", "1"])), dict(wrong=1))
        self.assertEqual(errors(hit("probe", 0, owner=None)), dict(missed=1))
        self.assertEqual(errors(hit("probe", 5, owner=["U6", "1"])), dict(wrong=1))
        for surface, height, found in (
            ("void", None, {}), ("void", 0, dict(wrongSurface=1)), ("void", 2, dict(wrongSurface=1)),
            ("body", 2, {}), ("body", 0, dict(wrongSurface=1)), ("body", None, dict(wrongSurface=1)),
        ):
            with self.subTest(surface=surface, height=height), patch.dict(inputs["probes.json"][5], surface=surface):
                self.assertEqual(errors(hit("probe", 5, elevation=height)), found)
        self.assertEqual(errors(hit("drill", 0, openBore=False)), dict(blockedDrills=1))
        self.assertEqual(errors(hit("drill", empty, owner=["J8", "1"])), dict(wrongDrills=1))
        self.assertEqual(errors(hit("center", 0, owner=["U6", "8"])), dict(wrongCenters=1))
        self.assertEqual(errors(hit("center", 0, owner=None)), {})
        shared, small, large = -1, ["NT1", "1"], ["TP9", "1"]
        self.assertEqual(errors(hit("center", shared, owner=large)), {})
        self.assertEqual(errors(hit("center", shared, owner=None)), dict(withheldCenters=1))
        self.assertEqual(errors(hit("center", shared, owner=["U6", "1"])), dict(wrongCenters=1))
        only = [dict(footprint="TP9", number="1")]
        self.assertEqual(errors(owners=only), dict(wrongCenters=1))
        self.assertEqual(errors(hit("center", shared, owner=None), only), dict(missedCenters=1))
        self.assertEqual(errors(owners=[]), dict(wrongCenters=1))
        self.assertEqual(errors(hit("center", shared, owner=small)), {})
        for owners in (None, "DECIDE", [dict(footprint="U6", number="1")]):
            with self.assertRaises(ValueError):
                errors(owners=owners)
        with self.assertRaises(ValueError):
            errors(lambda hits: hits.pop())

    def test_a_part_matches_only_with_its_kind_size_side_and_rows(self):
        def judged(found=None, **claims):
            return blind_score.judge(target(**claims), placement(**(found or {})))[:2]

        self.assertEqual(judged(), (True, True))
        for wrong in (dict(family="leadless"), dict(back=True), dict(size=[4, 7]), dict(size=None)):
            self.assertEqual(judged(wrong), (False, False))
        self.assertEqual(judged(dict(bends=[0] * 8)), (True, False))
        self.assertEqual(judged(**UNKNOWN_LEADS), (True, False))
        self.assertEqual(judged(**UNKNOWN_SIZE), (False, False))
        self.assertEqual(judged(dict(family="other"), kind="other"), (False, False))
        self.assertEqual(judged(dict(back=True), sideNotInFile="why"), (True, True))
        for wrong in (dict(family="leadless"), dict(size=[4, 7])):
            self.assertEqual(judged(wrong, sideNotInFile="why"), (False, False))

    def test_pins_inside_a_socket_are_counted_beside_the_gate(self):
        inside = placement(bends=[0] * 4 + [1] * 4, bendsWithSocketPins=[0] * 6 + [1] * 6)
        self.assertEqual(blind_score.judge(target(), inside)[:3], (True, True, False))
        self.assertEqual(blind_score.judge(target(leadRows=[6, 6]), inside)[:3], (True, False, True))
        self.assertIsNone(blind_score.summarize(list(map(success, SLOTS)))["withSocketPins"])
        both = [success(slot, {f"U{i}": inside for i in range(10)}) for slot in SLOTS]
        found = blind_score.summarize(both)
        self.assertEqual(found["counts"]["leadArrangements"][2], 1)
        self.assertEqual(found["withSocketPins"],
                         dict(leadArrangements=[0, 300, 0], visibleLeadArrangements=[0, 300, 0]))
        self.assertEqual(found["result"], "pass")

    def test_gates_fail_on_errors_and_never_pass_without_evidence(self):
        def result(*changed, trusted=True):
            return blind_score.summarize([*changed, *map(success, SLOTS[len(changed):])], trusted)

        def gates(*changed):
            found = result(*changed)
            return {key for key, value in found["gates"].items() if value != "pass"}, found["result"]

        self.assertEqual(gates(), (set(), "pass"))
        self.assertEqual(result(trusted=False)["result"], "unverified")
        blank = success(SLOTS[0])
        blank["standalone"] = "failure"
        self.assertEqual(gates(blank), (set(), "pass"))
        self.assertEqual(gates(blank, blank | dict(slot=SLOTS[1])), ({"standalone"}, "fail"))
        rejected = copy.deepcopy(blank)
        del rejected["contacts"]
        self.assertEqual(gates(rejected), (set(), "pass"))
        kinds = "wrong missed wrongSurface blockedDrills wrongDrills wrongCenters missedCenters".split()
        for key in kinds:
            wrong = copy.deepcopy(blank)
            wrong["contacts"][key] = ["p"]
            self.assertEqual(gates(wrong), ({"contacts"}, "fail"))
        absent = dict(slot=SLOTS[0], standalone="unverified")
        self.assertEqual(gates(absent)[1], "unverified")
        self.assertEqual(gates(absent, absent, wrong)[1], "fail")
        unprobed = success(SLOTS[0])
        del unprobed["contacts"]
        self.assertEqual(gates(unprobed), ({"contacts"}, "unverified"))
        doubtful = success(SLOTS[0])
        doubtful["contacts"]["withheldCenters"] = [[1, 2, False, ""]]
        self.assertEqual(result(doubtful)["result"], "pass")
        for isolation in (dict(workers="pass"), dict(sessions="pass"), {}, dict(workers="pass", sessions="fail")):
            self.assertEqual(gates(success(SLOTS[0]) | dict(isolation=isolation)), ({"isolation"}, "unverified"))

    def test_a_share_passes_at_ninety_percent_and_is_never_rounded_up(self):
        def verdict(right, whole):
            entries = [("a", "sop", True, right), ("a", "sop", False, whole - right)]
            return blind_score.verdict(entries)

        self.assertEqual((verdict(9, 10), verdict(89, 99)), ("pass", "fail"))
        self.assertEqual((verdict(0.9, 1), verdict(0.8996, 1), verdict(0.89996, 1)), ("pass", "fail", "fail"))
        self.assertEqual(blind_score.verdict([]), "unverified")
        small = dict(estimatedSizeMm=[0.02, 0.02])
        slots = [success(s, dict(U0=placement(size=[9, 9])), U0=target(estimatedSizeMm=[4, 5.003])) for s in SLOTS]
        found = blind_score.summarize(slots)
        self.assertEqual((found["gates"]["bodies"], found["gates"]["area"]), ("pass", "fail"))
        self.assertEqual(blind_score.coverage(dict(R1=target(**small)), {})["parts"][0]["areaMm2"], 0.0004)

    def entries(self, **families):
        """List each family's parts as (count, boards, right)."""
        return [
            (SLOTS[i % boards], family, i < right, 1)
            for family, (count, boards, right) in families.items() for i in range(count)
        ]

    def test_a_family_is_judged_alone_from_twenty_parts_on_three_boards(self):
        def judged(**families):
            return {name: len(found) for name, found in blind_score.units(self.entries(**families))[0].items()}

        self.assertEqual(judged(qfp=(20, 3, 20)), dict(qfp=20))
        self.assertEqual(judged(qfp=(20, 2, 20)), {"group: small leaded chips": 20})
        self.assertEqual(judged(qfp=(19, 3, 19)), {"group: leftovers": 19})
        self.assertEqual(judged(qfp=(19, 3, 19), sma=(1, 1, 1)), {"group: small leaded chips": 20})
        self.assertEqual(
            judged(qfp=(19, 3, 19), qfn=(5, 1, 5), dip=(4, 1, 4), usb=(21, 2, 21)),
            {"group: leftovers": 28, "group: connectors": 21},
        )
        self.assertEqual(set(blind_score.GROUP), set(blind_inputs.FAMILIES))
        self.assertEqual(sum(map(len, blind_score.GROUPS.values())), len(blind_inputs.FAMILIES))
        # Swapping two families between groups would change what a pass means.
        self.assertEqual([blind_score.GROUP[name] for name in ("crystal", "led")], ["leadless", "end-cap chips"])
        self.assertEqual(blind_run.digest(json.dumps(blind_score.GROUPS, sort_keys=True).encode())[:12], "1f409629878b")

    def test_every_family_and_group_needs_ninety_percent(self):
        def judged(**families):
            return blind_score.judge_leads(self.entries(sop=(1000, 30, 1000), **families), True)

        self.assertEqual(judged(qfp=(20, 3, 18))[0], "pass")
        self.assertEqual(judged(qfp=(20, 3, 17))[0], "fail")
        verdict, found = judged(qfp=(10, 3, 8), sma=(10, 3, 10))
        self.assertEqual((verdict, found["pooledBelowTarget"]), ("pass", ["qfp"]))
        self.assertEqual(found["families"]["qfp"], [8, 10, 0.8])
        self.assertEqual(judged(qfp=(10, 3, 7), sma=(10, 3, 10))[0], "fail")
        self.assertEqual(judged(usb=(1, 1, 0))[1]["judged"]["group: leftovers"], [0, 1, 0, "fail"])
        self.assertEqual(blind_score.judge_leads([], True)[0], "unverified")

    def test_a_unit_whose_every_claim_is_left_out_is_not_judged(self):
        def judged(*gone, right=20):
            entries = [(SLOTS[i % 3], "sop", i < right, 1) for i in range(20)]
            return blind_score.judge_leads(entries + [(SLOTS[0], family, False, 0) for family in gone], True)

        verdict, found = judged("qfn", "led")
        self.assertEqual((verdict, set(found["judged"]), found["pooledBelowTarget"]), ("pass", {"sop"}, []))
        self.assertEqual(found["families"]["qfn"], [0, 0, None])
        self.assertEqual(judged("qfn", right=17)[0], "fail")
        self.assertEqual(blind_score.judge_leads([(SLOTS[0], "qfn", False, 0)], True)[0], "unverified")

    def parts(self, count, claimed, family="sop", claim="leads", offset=0):
        """List sound parts in reverse name order. The first ones by name carry a claim that is wrong if counted."""
        return [
            dict(slot=SLOTS[0], name=f"{family}{offset + i:04}", family=family, body=True, leadsWithSocketPins=False,
                 leads=claim == "side" or i >= claimed, areaMm2=1, visibleLeads=2,
                 claims={claim: "why"} if i < claimed else {})
            for i in reversed(range(count))
        ]

    def test_claims_over_a_limit_count_as_misses_in_name_order(self):
        def left(parts):
            return sorted(name for (_, name), claims in blind_score.settle(parts).items() if claims)

        # Two percent of all parts, for size and leads together.
        self.assertEqual(len(left(self.parts(100, 2))), 2)
        self.assertEqual(left(self.parts(100, 3)), ["sop0000", "sop0001"])
        self.assertEqual(len(left(self.parts(99, 2))), 1)
        mixed = self.parts(100, 1)
        mixed[-1]["claims"] = dict(size="why", leads="why")
        mixed[-2]["claims"] = dict(size="why")
        self.assertEqual(left(mixed), ["sop0000"])
        # Ten percent of a family.
        rest = self.parts(1000, 0, "sot")
        self.assertEqual(len(left(rest + self.parts(20, 2))), 2)
        self.assertEqual(left(rest + self.parts(20, 3)), ["sop0000", "sop0001"])
        self.assertEqual(left(rest + self.parts(9, 1)), [])
        # Two percent for sides, which leaves the other limit untouched.
        self.assertEqual(left(self.parts(100, 3, claim="side")), ["sop0000", "sop0001"])
        both = self.parts(50, 1, "sop", "side") + self.parts(50, 1, "sot")
        self.assertEqual(left(both), ["sop0000", "sot0000"])

    def test_a_left_out_claim_leaves_only_its_own_count(self):
        def shares(parts, limited=True):
            found = blind_score.tally(parts, blind_score.settle(parts) if limited else {})
            return {key: blind_score.shown(entries)[:2] for key, entries in found.items()}

        def whole(right, total):
            return [right, total]

        leads = self.parts(100, 3)
        self.assertEqual(shares(leads)["leadArrangements"], whole(97, 98))
        self.assertEqual(shares(leads)["individualLeads"], whole(194, 196))
        self.assertEqual(shares(leads)["bodies"], whole(100, 100))
        self.assertEqual(shares(leads, limited=False)["leadArrangements"], whole(97, 100))
        sizes = self.parts(100, 3, claim="size")
        for part in sizes:
            part["body"] = part["leads"]
        self.assertEqual((shares(sizes)["area"], shares(sizes)["bodies"]), (whole(97, 98), whole(97, 100)))
        self.assertEqual(shares(sizes)["leadArrangements"], whole(97, 100))
        sides = self.parts(100, 3, claim="side")
        self.assertEqual(shares(sides)["bodies"], whole(99, 100))
        self.assertEqual(shares(sides)["leadArrangements"], whole(99, 100))
        self.assertEqual(shares(sides, limited=False)["bodies"], whole(97, 100))
        # A family with claims left out is still as large as before.
        found = blind_score.tally(leads, blind_score.settle(leads))
        self.assertEqual(len(found["leadArrangements"]), 100)

    def test_the_score_lists_left_out_claims_and_a_stricter_score_beside(self):
        claims = {f"V{i}": target(**UNKNOWN_LEADS) for i in range(7)}
        found = blind_score.summarize([success(SLOTS[0], **claims), *map(success, SLOTS[1:])])
        self.assertEqual(Counter(c["counted"] for c in found["leftOutClaims"]),
                         {"left out": 6, "miss, over the limit": 1})
        self.assertEqual(found["leftOutClaims"][0],
                         dict(slot=SLOTS[0], name="V0", claim="leads", why="no source", atMost=8, counted="left out"))
        self.assertEqual(found["counts"]["leadArrangements"][:2], [300, 301])
        self.assertEqual(found["stricter"]["counts"]["leadArrangements"][:2], [300, 307])
        self.assertEqual(found["stricter"]["counts"]["individualLeads"][:2], [2400, 2456])
        size = {"X": target(**UNKNOWN_SIZE), "Y": target(sideNotInFile="why", back=True)}
        found = blind_score.summarize([success(SLOTS[0], **size), *map(success, SLOTS[1:])])
        self.assertEqual((found["result"], found["counts"]["area"][:2]), ("pass", [6020, 6020]))
        self.assertEqual(found["counts"]["bodies"][:2], [301, 302])
        self.assertEqual(found["stricter"]["counts"]["bodies"][:2], [300, 302])
        self.assertEqual(found["stricter"]["counts"]["area"][:2], [6000, 6040])

    def test_numbers_beside_the_gates_describe_whole_boards(self):
        def board(slot, right, projected=True, **more):
            placed = {f"U{i}": {} for i in range(right, 10)}
            return success(slot, placed, **more) | dict(projected=projected)

        same = blind_score.summarize([board(slot, 9) for slot in SLOTS])["besideTheGates"]
        self.assertEqual(same["bodies"], [270, 300, 0.9, [0.9, 0.9]])
        self.assertEqual(same["bodiesOnTheMiddleBoard"], [0.9, [0.9, 0.9]])
        chip = dict(R1=target(family="resistor", kind="resistor"))
        varied = [board(slot, 10, **chip) for slot in SLOTS[:20]]
        varied += [board(slot, 0, projected=False, **chip) for slot in SLOTS[20:]]
        with patch.object(blind_score, "RESAMPLES", 400):
            found = blind_score.summarize(varied)["besideTheGates"]
        self.assertEqual(found["bodiesWithoutResistorsAndCapacitors"][:3], [200, 300, 0.6667])
        self.assertEqual(found["bodiesOnImportedBoards"][:3], [200, 220, 0.9091])
        self.assertEqual(found["bodiesOnTheMiddleBoard"][0], 0.9091)
        low, high = found["bodiesWithoutResistorsAndCapacitors"][3]
        self.assertTrue(0.4 < low < 0.6 and 0.75 < high < 0.95, (low, high))

    def test_parts_without_visible_leads_count_but_never_hide_visible_ones(self):
        def leads(*changed):
            found = blind_score.summarize([*changed, *map(success, SLOTS[len(changed):])])
            return found["gates"], {key: found["leads"][key]["families"].get("qfn") for key in found["leads"]}, found

        def flat(count, **changes):
            return {f"Q{i}": target(family="qfn", kind="leadless", leadRows=[], **changes) for i in range(count)}

        bare = placement(family="leadless", bends=[], directions=[])
        spiky = placement(family="leadless", bends=[0] * 8)
        gates, qfn, _ = leads(success(SLOTS[0], dict.fromkeys(flat(10), bare), **flat(10)))
        self.assertEqual((gates["leadArrangements"], gates["visibleLeadArrangements"]), ("pass", "pass"))
        self.assertEqual(qfn, dict(leadArrangements=[10, 10, 1], visibleLeadArrangements=None, individualLeads=None))
        gates, _, found = leads(success(SLOTS[0], dict.fromkeys(flat(10), spiky), **flat(10)))
        self.assertEqual((gates["leadArrangements"], found["phantomLeads"], found["result"]), ("fail", 10, "fail"))
        _, qfn, _ = leads(success(SLOTS[0], dict.fromkeys(flat(10), {}), **flat(10)))
        self.assertEqual(qfn["leadArrangements"], [0, 10, 0])
        mixed = flat(90) | {f"V{i}": target(family="qfn", kind="leadless") for i in range(2)}
        drawn_parts = dict.fromkeys(flat(90), bare) | dict(V0=spiky, V1=bare)
        gates, qfn, _ = leads(success(SLOTS[0], drawn_parts, **mixed))
        self.assertEqual((gates["leadArrangements"], gates["visibleLeadArrangements"]), ("pass", "fail"))

    def test_castellated_modules_may_show_more_leads_than_joints(self):
        footprints = inventory(LAYOUT)

        def accepted(**changes):
            changed = annotations()
            group = changed["expectations.json"][0]
            group.update(dict(family="module", kind="module", leadRows=[3, 3], joints=2), **changes)
            try:
                return bool(check_annotations(changed, footprints))
            except ValueError as error:
                self.assertIn("more visible leads than joints", str(error))
                return False

        self.assertTrue(accepted())
        self.assertFalse(accepted(leadRows=[1, 1, 1, 1, 1]))
        self.assertFalse(accepted(family="sop", kind="chip"))

    def test_every_local_file_that_scoring_loads_is_sealed_and_rechecked(self):
        code = "import sys, blind_score; print(*sorted(m.__file__ for m in list(sys.modules.values())"
        code += " if (getattr(m, '__file__', None) or '').startswith(sys.argv[1])))"
        run = [sys.executable, "-B", "-c", code, str(blind_run.TOOLS)]
        loaded = subprocess.run(run, cwd=blind_run.TOOLS, capture_output=True, check=True, text=True).stdout.split()
        names = {str(Path(name).relative_to(blind_run.ROOT)) for name in loaded}
        separate = {"audit.ts", "baseline.py", "blind_checks.py", "inventory.py", "measure.ts", "trial.py"}
        separate = {f"boards/tools/{name}" for name in separate}
        self.assertEqual(names & blind_run.REPAIRABLE, set())
        self.assertEqual(names | separate, set(blind_run.RULES))
        self.assertTrue({"boards/tools/blind_inputs.py", "boards/tools/trial_rules.py"} <= names)
        root = self.folder()
        value = self.recorded(root)
        self.quietly("--root", root, "first", "--seal", value)
        actual = blind_run.hashes

        for file in ("trial.py", "measure.ts"):
            def moved(names, file=file):
                return {n: "0" if n == f"boards/tools/{file}" else value for n, value in actual(names).items()}

            with patch.object(blind_score, "hashes", moved):
                code, printed = self.quietly("--root", root, "score", "--seal", value)
            self.assertEqual(code, blind.UNVERIFIED)
            self.assertIn("scoring rules", json.loads(printed)["summary"]["distrusted"][0])

    def test_first_run_is_resumed_only_under_its_seal_and_replayed_only_when_finished(self):
        root = self.folder()
        value = self.recorded(root)
        first = ("--root", root, "first", "--seal", value)
        pack = folder(root, SLOTS[0])
        self.assertEqual(self.quietly("--root", root, "replay", "early")[0], blind.FAULT)
        self.assertFalse((pack / "runs").exists())
        probes = (folder(root, SLOTS[-1]) / "probes.json").read_bytes()
        with patch.object(blind_run, "record_import", side_effect=[KeyboardInterrupt]):
            with self.assertRaises(KeyboardInterrupt):
                self.quietly(*first)
        self.assertEqual(len(blind_run.records(root, "first")), len(SLOTS))
        self.assertEqual(self.quietly("--root", root, "replay", "early")[0], blind.FAULT)
        changed = json.loads(probes)
        changed[0]["point"] = "renamed"
        (folder(root, SLOTS[-1]) / "probes.json").write_text(json.dumps(changed))
        self.assertEqual(self.quietly(*first)[0], blind.FAULT)
        _, printed = self.quietly("--root", root, "seal")
        code, _ = self.quietly("--root", root, "first", "--seal", printed.split()[-1])
        self.assertEqual(code, blind.FAULT)
        (folder(root, SLOTS[-1]) / "probes.json").write_bytes(probes)
        # One slot stops during its import. It is never imported again.
        (pack / "runs/first/started").write_text(json.dumps(dict(at="before", isolation=blind_score.ISOLATED)))
        for _ in range(2):
            code, printed = self.quietly(*first)
            self.assertEqual(code, blind.FAULT)
            self.assertIn(f"{SLOTS[0]} The run stopped during this import", printed)
        self.assertFalse((pack / "runs/first/import.json").exists())
        score = ("--root", root, "score", "--seal", value)
        before = json.loads(self.quietly(*score)[1])
        self.assertIn("stopped during this import", before["slots"][0]["reason"])
        self.assertEqual(before["slots"][0]["standalone"], "failure")
        self.assertEqual(before["summary"]["gates"]["isolation"], "pass")
        self.assertFalse(any(part["body"] for part in before["slots"][0]["coverage"]["parts"]))
        self.assertEqual(before["summary"]["notProbed"][SLOTS[0]], 12)
        reason = "The run stopped during this import"
        self.assertEqual(before["summary"]["imports"], dict(stopped={SLOTS[0]: reason}, unanswered={}, disagreeing={}))
        self.assertEqual(before["summary"]["gates"]["contacts"], "pass")
        self.assertEqual(before["slots"][1]["standalone"], "failure")
        (folder(root, SLOTS[-1]) / "probes.json").write_text(json.dumps(changed))
        with patch.object(blind_run, "product", lambda: STATE | dict(changed=["src/core/board.ts"])):
            self.assertEqual(self.quietly("--root", root, "replay", "fixed")[0], 0)
            self.assertEqual(self.quietly("--root", root, "replay", "first")[0], blind.FAULT)
        self.assertEqual(self.quietly("--root", root, "replay", "fixed", SLOTS[1])[0], blind.FAULT)
        again = json.loads(self.quietly(*score, "--run", "fixed")[1])
        self.assertEqual((before["summary"]["status"], again["summary"]["status"]), ("blind", "replay"))
        self.assertEqual(again["summary"]["changedProduct"], ["src/core/board.ts"])
        self.assertIn("inputs since the first run", again["slots"][-1]["reason"])
        self.assertEqual(json.loads(self.quietly(*score)[1])["summary"]["evidence"], before["summary"]["evidence"])
        wrong = json.loads(self.quietly("--root", root, "score", "--seal", "0" * 64)[1])["summary"]
        self.assertEqual((wrong["result"], len(wrong["distrusted"])), ("unverified", 1))

    def test_changed_or_missing_evidence_is_unverified(self):
        root = self.folder()
        value = self.recorded(root)
        self.quietly("--root", root, "first", "--seal", value)
        output = folder(root, SLOTS[1]) / "runs/first"
        raw = b'{"board": 1}'
        good = dict(isolation={}, attempts=[dict(sha256="a", ms=1)] * 2, projection=blind_run.digest(raw))
        checks = dict(projection=good["projection"], layout=dict(issues=[], pads=1), placements={}, rays=[])

        def write(name, data):
            (output / name).write_text(json.dumps(data))

        def dropped(records, key):
            return [{k: v for k, v in record.items() if k != key} for record in records]

        def recolored(colors):
            return [dict(v, colors=colors) if v["mode"] == "3D" else v for v in whole["views"]]

        def reason(change=lambda: None):
            for name in ("import.json", "checks.json", "projection.json.gz"):
                (output / name).unlink(missing_ok=True)
            (output / "projection.json.gz").write_bytes(gzip.compress(raw))
            (output / "import.json").write_text(json.dumps(good))
            (output / "checks.json").write_text(json.dumps(checks))
            drawn(output, good["projection"])
            change()
            with patch.object(blind_score, "score_contacts", return_value=sound_contacts()):
                code, printed = self.quietly("--root", root, "score", "--seal", value)
            self.assertIn(code, (blind.FAILED, blind.UNVERIFIED), printed)
            result = json.loads(printed)["slots"][1]
            return result["standalone"], result["reason"]

        self.assertEqual(reason(), ("success", None))
        whole = read(output / "views.json")
        fewer = {name: value for name, value in whole["images"].items() if name != "3D-back.png"}
        unprojected = {key: value for key, value in good.items() if key != "projection"}
        broken = [dict(v, inked=0) if v["mode"] == "3D" else v for v in read(output / "views.json")["views"]]
        for change, status, text in (
            (lambda: drawn(output, good["projection"], views=broken), "failure", "3D back; 3D front"),
            (lambda: drawn(output, good["projection"], problems=["Console error"]), "failure", "Console error"),
            (lambda: drawn(output, good["projection"], views=[]), "failure", "Microscope front"),
            (lambda: drawn(output, "other"), "unverified", "projection behind views"),
            (lambda: drawn(output, good["projection"], images=fewer), "unverified", "no recorded 3D-back.png"),
            (lambda: (output / "import.json").write_text(json.dumps(unprojected)), "unverified",
             "no recorded projection"),
            (lambda: drawn(output, good["projection"], scripts={}), "unverified", "view script"),
            (lambda: drawn(output, good["projection"], chrome="2"), "unverified", "Chrome version"),
            (lambda: (output / "3D-back.png").write_bytes(b"other"), "unverified", "3D-back.png"),
            (lambda: (output / "views.json").unlink(), "unverified", "No browser capture"),
            (lambda: (output / "checks.json").unlink(), "unverified", "No geometry check"),
            (lambda: (output / "checks.json").write_text("{"), "unverified", "Unusable evidence"),
            (lambda: write("import.json", dict(isolation={}, fault="No answer")), "unverified", "no recorded import"),
            (lambda: write("import.json", dict(isolation={})), "unverified", "Unusable evidence"),
            (lambda: (output / "import.json").unlink(), "unverified", "no recorded import"),
            (lambda: write("import.json", good | dict(attempts=[good["attempts"][0], dict(sha256="b", ms=1)])),
             "failure", "different result"),
            (lambda: drawn(output, good["projection"], views=recolored(5)), "failure", "3D back; 3D front"),
            (lambda: drawn(output, good["projection"], views=recolored(6)), "success", ""),
            *((lambda key=key: drawn(output, good["projection"], views=dropped(whole["views"], key)), "unverified",
               "Unusable evidence") for key in ("errors", "inked", "colors")),
            (lambda: drawn(output, good["projection"], views=[dict(v, errors=None) for v in whole["views"]]),
             "unverified", "Malformed views.json"),
            *((lambda key=key: write("checks.json", checks | dict(placements=dict(R1=dropped([placement()], key)[0]))),
               "unverified", "Unusable evidence") for key in ("bends", "directions", "size", "family", "back")),
            *((lambda layout=layout: write("checks.json", checks | dict(layout=layout)), "unverified",
               "Unusable evidence") for layout in (dict(pads=1), dict(pads=1, issues=None), dict(issues=[]))),
            *((lambda key=key: write("checks.json", dropped([checks], key)[0]), "unverified", "Unusable evidence")
              for key in ("placements", "rays", "layout")),
            (lambda: (output / "import.json").write_text("{}"), "unverified", "Unusable evidence"),
            (lambda: (output / "projection.json.gz").write_bytes(gzip.compress(b"{}")), "unverified", "projection"),
            (lambda: (output / "projection.json.gz").write_bytes(b"\x1f\x8b\x08"), "unverified", "Unusable evidence"),
            *((lambda name=name, text=text: (output / name).write_text(text), "unverified", "Unusable evidence")
              for name in ("import.json", "checks.json", "views.json") for text in ("[]", "null", '{"attempts": 3}')),
        ):
            with self.subTest(text):
                found = reason(change)
                self.assertEqual(found[0], status)
                self.assertIn(text, found[1] or "")
        for name in blind_inputs.ANNOTATIONS:
            path = output / name
            original = path.read_bytes()
            path.chmod(0o644)
            path.write_bytes(original + b" ")
            self.assertEqual(reason(), ("unverified", f"Changed: {name}"))
            path.write_bytes(original)
        with patch.object(blind_score, "hashes", return_value={}):
            summary = json.loads(self.quietly("--root", root, "score", "--seal", value)[1])["summary"]
        self.assertEqual(summary["result"], "unverified")
        self.assertEqual([text.split()[1] for text in summary["distrusted"]], ["harness", "scoring"])

    def test_a_drawn_projection_without_contact_evidence_is_never_safe(self):
        pack = write_slot(self.folder(), SLOTS[0], describe(0))
        output = pack / "runs/first"
        output.mkdir(parents=True)
        for name in blind_inputs.ANNOTATIONS:
            (output / name).write_bytes((pack / name).read_bytes())
        raw = blind_inputs.layout(pack / "board.kicad_pcb.gz")
        attempt = blind_run.worker(raw)[0]
        board = attempt.pop("preview")
        source = json.dumps(board).encode()
        passed = dict(isolation=dict(workers="pass", sessions="pass"), attempts=[attempt] * 2)
        passed["projection"] = blind_run.digest(source)
        (output / "projection.json.gz").write_bytes(gzip.compress(source))
        sound = check(board, blind_inputs.inventory(raw), read(output / "probes.json"))
        sound["projection"] = passed["projection"]
        wrong = copy.deepcopy(sound)
        wrong["rays"][0]["owner"] = ["U6", "1"]
        unprobed = dict(projection=passed["projection"], failure="Projection check failed: any reason")
        stopped = dict(isolation=passed["isolation"], fault="No answer")
        rejected = passed | dict(attempts=[dict(rejection="Too large", sha256="a")])
        del rejected["projection"]
        root = pack.parents[2]
        files = {n: blind_run.digest(p.read_bytes()) for n, p in blind_run.used(root, SLOTS[0], "first")}
        harness = blind_run.hashes(blind_run.HARNESS)
        record = dict(slots={SLOTS[0]: files}, harness=harness, toolchain=dict(chrome="1"))

        for name, evidence, checks, blank, expected in (
            ("sound", passed, sound, False, ("success", "pass")),
            ("failed view, sound contacts", passed, sound, True, ("failure", "pass")),
            ("failed view, wrong contact", passed, wrong, True, ("failure", "fail")),
            ("failed view, no checks", passed, None, True, ("failure", "unverified")),
            ("checks could not probe", passed, unprobed, False, ("failure", "unverified")),
            ("rejected without a projection", rejected, None, None, ("failure", "pass")),
            ("import without an answer, but a projection", stopped, None, None, ("unverified", "unverified")),
        ):
            with self.subTest(name):
                for file, data in (("import.json", evidence), ("checks.json", checks)):
                    (output / file).unlink(missing_ok=True)
                    if data:
                        (output / file).write_text(json.dumps(data))
                (output / "views.json").unlink(missing_ok=True)
                if blank is not None:
                    drawn(output, passed["projection"], **(dict(views=[]) if blank else {}))
                slot = blind_score.evaluate(root, SLOTS[0], "first", record, record)
                found = blind_score.summarize([slot, *map(success, SLOTS[1:])])
                self.assertEqual((slot["standalone"], found["gates"]["contacts"]), expected)

    def test_results_without_their_import_are_never_a_clean_stop(self):
        root = self.folder()
        value = self.repairable(root, draw=lambda projection: self.capture(projection))
        output = folder(root, SLOTS[4]) / "runs/first"
        whole = {path.name: path.read_bytes() for path in output.iterdir()}
        measured = {name for name in whole if name.endswith(".png")}
        measured |= {"projection.json.gz", "checks.json", "views.json"}

        def scored(left, fault=None):
            """Score slot 5 with its import's record gone and only these results left."""
            for name in whole:
                (output / name).unlink(missing_ok=True)
                if name in left or name not in measured | {"import.json"}:
                    (output / name).write_bytes(whole[name])
            if fault:
                (output / "import.json").write_text(json.dumps(dict(isolation=blind_score.ISOLATED, fault=fault)))
            result = self.scored(root, value)
            summary = result["summary"]
            return result["slots"][4]["standalone"], summary["gates"]["contacts"], summary["imports"]

        for fault, kind in ((None, "stopped"), ("No answer", "unanswered")):
            for left in ({"projection.json.gz"}, {"checks.json"}, {"views.json"}, {"3D-back.png"}, measured):
                with self.subTest(fault=fault, left=left):
                    status, contacts, imports = scored(left, fault)
                    self.assertEqual((status, contacts), ("unverified", "unverified"))
                    self.assertEqual(set(imports[kind]), {SLOTS[4]})
            status, contacts, imports = scored(set(), fault)
            self.assertEqual((status, contacts, set(imports[kind])), ("failure", "pass", {SLOTS[4]}))

    def test_imports_that_disagree_are_listed_with_both_answers(self):
        root = self.folder()
        value = self.recorded(root)
        same = [dict(rejection="too large", sha256="a", ms=1)] * 2
        odd = [same[0], dict(preview=None, sha256="b", ms=1)]
        with patch.object(blind_run, "worker", side_effect=[odd, *[same] * (len(SLOTS) - 1)]):
            self.assertEqual(self.quietly("--root", root, "first", "--seal", value)[0], 0)
        found = json.loads(self.quietly("--root", root, "score", "--seal", value)[1])["summary"]["imports"]
        disagreeing = {SLOTS[0]: "First too large, then a board"}
        self.assertEqual(found, dict(stopped={}, unanswered={}, disagreeing=disagreeing))

    def test_repeated_or_blank_designators_still_match_a_real_import(self):
        def layout(refs, pads):
            head, tail = LEGACY[: LEGACY.index("  (module")], LEGACY[LEGACY.index("  (gr_line") :]
            parts = [
                f'(module Lab:P (layer {side}) (at {8 + 9 * i} {10 + i} {90 * i}) (fp_text reference "{ref}" (at 0 0)'
                f" (layer F.SilkS)) {pads.replace('SIDE', side).replace('MASK', side[0].replace('T', 'F'))})"
                for i, (ref, side) in enumerate(zip(refs, ("Top", '"Bottom Side"', "Top"), strict=True))
            ]
            return (head + "".join(parts) + tail).replace('""Bottom', '"Bottom').encode()

        hole = '(pad 1 thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers *.Cu *.Mask))'
        two = "(pad 1 smd rect (at -1 0) (size 1 1) (layers SIDE)) (pad 1 smd rect (at 2 1) (size 1 1) (layers SIDE))"
        for refs in (["REF**"] * 3, [""] * 3, ["A", "A", ""]):
            for pads in (hole, two):
                with self.subTest(refs=refs, pads=pads):
                    raw = layout(refs, pads)
                    board, footprints = blind_run.worker(raw)[0]["preview"], blind_inputs.inventory(raw)
                    evidence = check(board, footprints, [])
                    self.assertEqual((evidence.get("failure"), evidence.get("layout", {}).get("issues")), (None, []))
                    parts = [p for face in (board, board["back"]) for p in face["parts"]]
                    pad = next(q for p in parts for q in [*p["pads"], *p.get("copperOnly", ())])
                    pad["x"] += 0.5
                    evidence = check(board, footprints, [])
                    self.assertTrue(evidence.get("failure") or evidence["layout"]["issues"])

    def test_leads_on_adjacent_sides_never_read_as_no_leads(self):
        corner = placement(family="leadless", bends=[], directions=[0, 0, math.pi / 2])
        flat = target(family="qfn", kind="leadless", leadRows=[])
        self.assertEqual(blind_score.judge(flat, corner)[:2], (True, False))
        self.assertEqual(blind_score.judge(flat | dict(leadRows=[1, 2]), corner)[:2], (True, False))
        self.assertEqual(blind_score.coverage(dict(U1=flat), dict(U1=corner))["phantomLeads"], ["U1"])
        self.assertEqual(blind_score.coverage(dict(U1=flat), {})["phantomLeads"], [])

    def test_malformed_input_is_reported_against_its_slot(self):
        root = self.folder()
        write_slots(root)
        for slot, (name, change) in zip(SLOTS, (
            ("expectations.json", lambda d: d[0]["basis"].update(leads="")),
            ("expectations.json", lambda d: d[0].update(references=[])),
            ("population.json", lambda d: d.update(centers=[[]])),
            ("board.kicad_pcb.gz", None),
        )):
            path = folder(root, slot) / name
            if change:
                data = read(path)
                change(data)
                path.write_text(json.dumps(data))
            else:
                raw = bytearray(path.read_bytes())
                raw[40] ^= 0xFF
                path.write_bytes(raw)
        code, printed = self.quietly("--root", root, "validate", *SLOTS[:4])
        self.assertEqual(code, blind.FAILED, printed)
        self.assertEqual(set(json.loads(printed)["problems"]), set(SLOTS[:4]))

    def test_one_damaged_record_withholds_the_run_and_a_missing_tool_is_a_fault(self):
        root = self.folder()
        value = self.recorded(root)
        self.quietly("--root", root, "first", "--seal", value)
        path = folder(root, SLOTS[0]) / "runs/first/run.json"
        original = path.read_bytes()
        path.chmod(0o644)
        for damaged in (b"[]", b"{", b"{}"):
            path.write_bytes(damaged)
            code, printed = self.quietly("--root", root, "score", "--seal", value)
            self.assertEqual(code, blind.UNVERIFIED, printed)
            self.assertEqual(json.loads(printed)["slots"][1]["standalone"], "failure")
        path.write_bytes(original)
        for lost, reason in (
            (dict(side_effect=FileNotFoundError("bwrap")), "bwrap"),
            (dict(return_value=subprocess.CompletedProcess([], 1, b"", b"MemoryError")), "exit code 1: MemoryError"),
        ):
            with patch.object(blind_inputs.subprocess, "run", **lost):
                code, printed = self.quietly("--root", root, "score", "--seal", value)
            self.assertEqual(code, blind.FAULT)
            self.assertIn(reason, printed)

    def test_worker_faults_keep_a_short_cause_without_private_paths(self):
        done = subprocess.CompletedProcess([], 7, b"", f"{Path.home()}/x: {'lost ' * 200}".encode())
        pack = write_slot(self.folder(), SLOTS[0], describe(0))
        with patch.object(blind_run.subprocess, "run", return_value=done):
            blind_run.record_import(pack, pack, {})
        fault = read(pack / "import.json")["fault"]
        self.assertIn("exit 7", fault)
        self.assertIn("lost", fault)
        self.assertNotIn(str(Path.home()), fault)
        self.assertLess(len(fault), 400)

    def test_seal_and_score_list_everything_the_reference_withholds(self):
        root = self.folder()
        write_slots(root, sideless=SLOTS[:1])
        pack = folder(root, SLOTS[1])
        population, groups = read(pack / "population.json"), read(pack / "expectations.json")
        name, spare = (group["references"][0] for group in groups[1:3])
        groups[1].update(leadRows=None, unsettled=dict(leads=dict(why="no source", atMost=7)))
        population["optional"], population["reasons"][spare] = [spare], "layout: perhaps not fitted"
        population["uncertain"] = [dict(names=[spare], field="fit", why="?")]
        population["dropped"] = [dict(x=1, y=2, back=False, why="hard to tell")]
        (pack / "population.json").write_text(json.dumps(population))
        (pack / "expectations.json").write_text(json.dumps(groups[:2] + groups[3:]))
        fakes = dict(product=lambda: dict(STATE), toolchain=lambda: dict(chrome="1"), preflight=lambda: dict(isolated))
        isolated, refused = blind_score.ISOLATED, dict(rejection="no", sha256="a", ms=1)
        with patch.multiple(blind_run, worker=lambda raw: [refused] * 2, **fakes), patch.object(
            blind_inputs, "BOARD_UNSETTLED", 0.5
        ):
            code, printed = self.quietly("--root", root, "seal")
            self.assertEqual(code, 0, printed)
            sealed = json.JSONDecoder().raw_decode(printed)[0]["withheld"]
            value = printed.split()[-1]
            self.assertEqual(self.quietly("--root", root, "first", "--seal", value)[0], 0)
            scored = json.loads(self.quietly("--root", root, "score", "--seal", value)[1])["summary"]
        self.assertEqual(sealed[SLOTS[0]]["leftOut"], dict(R1=dict(side=dict(why="Drawn on the other face"))))
        self.assertEqual(sealed[SLOTS[1]]["leftOut"], {name: dict(leads=dict(why="no source", atMost=7))})
        self.assertEqual(sealed[SLOTS[1]]["optional"], {spare: "layout: perhaps not fitted"})
        self.assertEqual(sealed[SLOTS[1]]["dropped"], population["dropped"])
        counts = dict(fitted=len(groups) - 1, optional=1, dropped=1, unsettled=1, side=0)
        self.assertEqual(sealed[SLOTS[1]]["counts"], counts)
        self.assertEqual(set(sealed), set(SLOTS))
        for slot in SLOTS:
            for key in ("counts", "optional", "dropped"):
                self.assertEqual(scored["withheld"][slot][key], sealed[slot][key])
        listed = next(claim for claim in scored["leftOutClaims"] if claim["slot"] == SLOTS[1])
        self.assertEqual((listed["name"], listed["atMost"], listed["why"]), (name, 7, "no source"))

    def test_a_slot_can_be_named_only_once(self):
        root = self.folder()
        for action in (("validate",), ("replay", "later")):
            code, printed = self.quietly("--root", root, *action, SLOTS[0], SLOTS[0])
            self.assertEqual(code, blind.FAULT)
            self.assertIn("Name each slot once", printed)

    def test_the_first_run_ignores_a_request_to_estimate_an_outline(self):
        seen, record = [], dict(product=dict(STATE))
        with patch.dict(os.environ, ESTIMATE_OUTLINE_SHA256="0"), patch.multiple(
            blind_run, seal=lambda root: (record, {}), end_notice=lambda *_: "",
            run=lambda *_: seen.append(os.environ.get("ESTIMATE_OUTLINE_SHA256")),
        ):
            blind_run.first(self.folder(), blind_run.identify(record))
        self.assertEqual(seen, [None])

    def test_the_seal_covers_the_package_file_and_the_installed_code(self):
        self.assertIn("package.json", blind_run.PRODUCT)
        root = self.folder()
        store = root / ".pnpm/three/node_modules/three"
        store.mkdir(parents=True)
        (root / "three").symlink_to(".pnpm/three/node_modules/three")
        (root / ".vite").mkdir()
        (store / "index.js").write_text("one")
        before = blind_run.installed(root)
        (root / ".vite/cache").write_text("anything")
        self.assertEqual(blind_run.installed(root), before)
        (store / "index.js").write_text("two")
        patched = blind_run.installed(root)
        self.assertNotEqual(patched, before)
        (root / "three").unlink()
        (root / "three").symlink_to(".pnpm")
        self.assertNotEqual(blind_run.installed(root), patched)
        with patch.object(blind_run, "FROZEN", "no-such-tag"), self.assertRaisesRegex(ValueError, "no-such-tag"):
            blind_run.product()

    def test_the_seal_covers_every_file_of_python_numpy_and_chrome(self):
        root = self.folder()
        (root / "locales").mkdir()
        (root / "locales/en.pak").write_text("one")
        (root / "chrome").write_text("binary")
        with patch.dict(os.environ, CHROME=str(root / "chrome")):
            with self.assertRaisesRegex(ValueError, "resource files"):
                blind_run.browser_files()
            (root / "resources.pak").write_text("one")
            before = blind_run.browser_files()
            (root / "locales/en.pak").write_text("two")
            self.assertNotEqual(blind_run.browser_files(), before)
        python, numpy, native, code = json.loads(
            blind_run.command("/usr/bin/python3", "-I", "-c", blind_run.MODULES_IN_USE)
        )
        library = f"python{python.rpartition('.')[0]}"
        self.assertEqual([Path(path).name for path in code], ["pcbnew.py", library, "numpy"])
        self.assertTrue((Path(code[1]) / "json/decoder.py").is_file())
        self.assertTrue((Path(code[2]) / "__init__.py").is_file())
        with patch.multiple(
            blind_run, contents=lambda path, *_: f"contents of {path}", chrome=lambda: "/usr/bin/true",
            browser_files=lambda: "browser", packages=lambda needed: needed, command=lambda *args: {
                "/usr/bin/python3": json.dumps([python, numpy, native, code]), "/usr/bin/true": "Chrome 1.2.3.4",
            }.get(args[0], "any"),
        ):
            found = blind_run.toolchain()
        self.assertEqual(found["pythonCode"][1:], [f"contents of {path}" for path in code[1:]])
        self.assertEqual(found["pythonCode"][0], blind_run.digest(Path(code[0]).read_bytes()))
        self.assertEqual((found["browserFiles"], found["packages"]), ("browser", blind_run.shutil.which("kicad-cli")))

    def test_the_seal_needs_a_package_list_that_the_installed_files_match(self):
        root = self.folder()
        tool, link, archive = root / "usr/bin/a tool", root / "usr/bin/alias", root / "tool.pkg.tar"
        tool.parent.mkdir(parents=True)
        tool.write_text("sound")
        link.symlink_to("a tool")
        lines = ["#mtree", "./usr/bin time=1.0 type=dir", "./.PKGINFO sha256digest=0"]
        lines += [f"./usr/bin/a\\040tool size=5 sha256digest={blind_run.digest(b'sound')}"]
        lines += ["./usr/bin/alias type=link link=a\\040tool"]
        described = gzip.compress("\n".join(lines).encode())
        with tarfile.open(archive, "w") as packed:
            entry = tarfile.TarInfo(".MTREE")
            entry.size = len(described)
            packed.addfile(entry, io.BytesIO(described))
        listing = root / "packages.sha256"
        listing.write_text(f"{blind_run.digest(archive.read_bytes())}  {archive}\n")

        def reason(needed=tool):
            try:
                return blind_run.packages(str(needed), root)
            except ValueError as error:
                return str(error)

        with patch.dict(os.environ, BLIND_PACKAGES=str(listing)):
            self.assertEqual(reason(), blind_run.digest(listing.read_bytes()))
            self.assertIn("No listed package holds", reason(root / "usr/bin/kicad-cli"))
            tool.write_text("other")
            self.assertIn("Installed file differs", reason())
            tool.write_text("sound")
            link.unlink()
            link.symlink_to("elsewhere")
            self.assertIn("Installed file differs", reason())
            listing.write_text(f"{'0' * 64}  {archive}\n")
            self.assertIn("Package differs from the list", reason())
        with patch.dict(os.environ):
            os.environ.pop("BLIND_PACKAGES", None)
            self.assertIn("Set BLIND_PACKAGES", reason())

    def test_the_seal_refuses_changed_tools_as_well_as_a_changed_product(self):
        root = self.folder()
        self.recorded(root)
        for key in ("changed", "tools"):
            with patch.object(blind_run, "product", lambda key=key: STATE | {key: ["some/file"]}):
                code, printed = self.quietly("--root", root, "seal")
            self.assertEqual(code, blind.FAULT)
            self.assertIn("Differs from the frozen revision: some/file", printed)

    def test_the_text_to_publish_names_the_seal_and_then_the_evidence(self):
        root = self.folder()
        value = self.recorded(root)
        sealed = self.quietly("--root", root, "seal")[1]
        notice = blind_run.start_notice(blind_run.snapshot(root))
        for part in (value, STATE["base"], "start"):
            self.assertIn(part, notice)
        self.assertIn(notice, sealed)
        code, printed = self.quietly("--root", root, "first", "--seal", value)
        self.assertEqual(code, 0)
        self.assertTrue(printed.startswith(notice))
        found = json.loads(self.quietly("--root", root, "score", "--seal", value)[1])["summary"]["evidence"]
        self.assertIn(f"Evidence: {found}\n", printed[printed.index("Publish this text now"):])
        again = self.quietly("--root", root, "first", "--seal", value)[1]
        self.assertNotIn(notice, again)
        self.assertIn("started before", again)

    def test_an_odd_error_in_one_slot_leaves_the_others_to_run(self):
        root = self.folder()
        value = self.recorded(root)
        for error in (TypeError("odd"), IndexError("odd"), ZeroDivisionError("odd"), AttributeError("odd")):
            effects = [error, *[None] * (len(SLOTS) - 1)]
            with self.subTest(type(error)), patch.object(blind_run, "record_slot", side_effect=effects) as record:
                code, printed = self.quietly("--root", root, "first", "--seal", value)
                self.assertEqual((code, record.call_count), (blind.FAULT, len(SLOTS)))
                self.assertIn(f"{SLOTS[0]} {type(error).__name__}: odd", printed)

    def test_a_crash_of_the_measuring_script_is_never_the_imports_failure(self):
        raw = (blind_run.TOOLS.parent / "bme280" / "board.kicad_pcb").read_bytes()
        board, footprints = blind_run.worker(raw)[0]["preview"], blind_inputs.inventory(raw)
        broken = subprocess.CompletedProcess([], 1, b"", b"SyntaxError")
        with patch("baseline.subprocess.run", return_value=broken), self.assertRaisesRegex(blind_inputs.Fault, "broke"):
            check(board, footprints, [])
        with patch.object(blind_checks, "compare", side_effect=ValueError("No pads in common")):
            self.assertIn("No pads in common", check(board, footprints, [])["failure"])

    def repairable(self, root, draw=None, checks=None):
        """Record a first run whose imports work. Unless `draw` says otherwise, its view script is broken."""
        value = self.recorded(root)
        preview = dict(sha256="a", ms=1)
        views = [
            dict(mode=m, back=b, inked=0.5, colors=40, errors=[], png="data:,aW1hZ2U=")
            for m, b in sorted(blind_score.VIEWS)
        ]
        self.capture = lambda projection: dict(chrome="Chrome/1", problems=[], views=copy.deepcopy(views))
        checked = dict(layout=dict(issues=[], pads=1), placements={}, rays=[])
        fakes = patch.multiple(
            blind_run,
            worker=unittest.mock.Mock(side_effect=lambda raw: [preview | dict(preview=dict(board=1)), dict(preview)]),
            draw=unittest.mock.Mock(side_effect=draw or ValueError("No browser capture")),
        )
        fakes.start()
        self.addCleanup(fakes.stop)
        measured = patch.object(blind_checks, "check", side_effect=checks or (lambda *_: copy.deepcopy(checked)))
        measured.start()
        self.addCleanup(measured.stop)
        contacts = patch.object(blind_score, "score_contacts", lambda *_: sound_contacts())
        contacts.start()
        self.addCleanup(contacts.stop)
        code, _ = self.quietly("--root", root, "first", "--seal", value)
        self.assertEqual(code, blind.READY if draw and not checks else blind.FAULT)
        return value

    def scored(self, root, value):
        return json.loads(self.quietly("--root", root, "score", "--seal", value)[1])

    def changed_tools(self, *names):
        """Pretend that these files changed after the first run."""
        actual = blind_run.hashes

        def moved(listed):
            return {n: "0" * 64 if n in names else value for n, value in actual(listed).items()}

        return patch.multiple(blind_run, hashes=moved), patch.object(blind_score, "hashes", moved)

    def test_a_repair_fills_only_what_the_first_run_lacks_and_says_so(self):
        root, blank = self.folder(), ["Exception from the renderer"]
        sound = dict(layout=dict(issues=[], pads=1), placements={}, rays=[])
        # The first board is drawn badly, the second one's checks break and no other board is drawn.
        faulty = [sound, blind_inputs.Fault("lost"), *[sound] * (len(SLOTS) - 2)]
        drawn_once = iter([True])

        def draw(projection):
            if next(drawn_once, None):
                return self.capture(projection) | dict(problems=blank)
            raise blind_inputs.Fault("No browser")

        value = self.repairable(root, draw=draw, checks=faulty)
        output = folder(root, SLOTS[0]) / "runs/first"
        kept, published = (output / "views.json").read_bytes(), blind_run.evidence(root, "first")
        before = self.scored(root, value)["summary"]
        self.assertEqual((before["status"], before["repair"]), ("blind", None))
        self.assertEqual(before["toolFaults"][SLOTS[1]][0]["fault"], "Fault: lost")
        repair = ("--root", root, "repair", "--seal", value, "--evidence", published, "--published")
        names = ("boards/tools/views.ts", "boards/tools/measure.ts")
        run, score = self.changed_tools(*names)
        good = unittest.mock.Mock(side_effect=lambda projection: self.capture(projection))
        rechecked = patch.object(blind_checks, "check", lambda *_: copy.deepcopy(sound))
        with run, score, rechecked, patch.object(blind_run, "draw", good):
            code, printed = self.quietly(*repair[:-1])
            self.assertEqual((code, good.call_count, blind_run.evidence(root, "first")), (0, 0, published))
            notice = printed[:printed.index("Nothing was measured")]
            for part in (value, published, *(f"{name}: {'0' * 64}" for name in names)):
                self.assertIn(part, notice)
            code, printed = self.quietly(*repair)
            self.assertEqual(code, 0, printed)
            self.assertTrue(printed.startswith(notice))
            self.assertEqual(good.call_count, len(SLOTS) - 1)
            result = self.scored(root, value)
            found = result["summary"]
            self.assertIn(f"Evidence: {found['evidence']}", printed)
            self.assertEqual((found["status"], found["distrusted"]), ("repaired", []))
            self.assertEqual(found["slots"], dict(success=len(SLOTS) - 1, failure=1))
            self.assertIn(blank[0], result["slots"][0]["reason"])
            filled = dict.fromkeys(SLOTS[1:], ["views"]) | {SLOTS[1]: ["checks", "views"]}
            self.assertEqual((found["repair"]["filled"], found["repair"]["evidence"]), (filled, published))
            self.assertEqual(set(found["repair"]["faults"]), set(SLOTS[1:]))
            digest = blind_run.digest((blind_run.ROOT / names[0]).read_bytes())
            self.assertEqual(found["repair"]["tools"][names[0]], [digest, "0" * 64])
            self.assertEqual(set(found["repair"]["tools"]), set(names))
            self.assertIn("nothing to repair", self.quietly(*repair)[1])
            # Nothing that the repair took over or wrote may change afterwards.
            for name, slot, reason in (
                ("checks.json", 0, "doesn't match the first run"), ("import.json", 3, "doesn't match the first run"),
                ("repair.json", 2, "Unusable repair"),
            ):
                path = folder(root, SLOTS[slot]) / "runs/first" / name
                original = path.read_bytes()
                path.chmod(0o644)
                path.write_bytes(original.replace(b"{", b'{"more": 1, ', 1))
                changed = self.scored(root, value)["summary"]
                self.assertIn(reason, changed["distrusted"][0])
                self.assertEqual(changed["result"], "unverified")
                path.write_bytes(original)
            path.unlink()
            self.assertIn("every slot", self.scored(root, value)["summary"]["distrusted"][0])
            path.write_bytes(original)
        self.assertEqual((output / "views.json").read_bytes(), kept)
        self.assertEqual(blind_run.worker.call_count, len(SLOTS))
        self.assertIn("was repaired", self.quietly("--root", root, "first", "--seal", value)[1])

    def test_only_one_repair_exists_and_it_can_only_be_finished(self):
        root = self.folder()
        value = self.repairable(root)
        published = blind_run.evidence(root, "first")
        repair = ("--root", root, "repair", "--seal", value, "--evidence", published, "--published")
        one, _ = self.changed_tools("boards/tools/views.ts")
        two, _ = self.changed_tools("boards/tools/views.ts", "boards/tools/measure.ts")
        half = [self.capture(b"") if i % 2 else ValueError("lost") for i in range(len(SLOTS))]
        with one, patch.object(blind_run, "draw", side_effect=half):
            self.assertEqual(self.quietly(*repair)[0], blind.FAULT)
        with two, patch.object(blind_run, "draw", side_effect=AssertionError) as draw:
            self.assertIn("already repaired once", self.quietly(*repair)[1])
            self.assertEqual(draw.call_count, 0)
        with one, patch.object(blind_run, "draw", side_effect=lambda _: self.capture(b"")) as draw:
            lost = folder(root, SLOTS[2]) / "runs/first/checks.json"
            raw = lost.read_bytes()
            lost.unlink()
            self.assertIn("differ from its published evidence", self.quietly(*repair)[1])
            blind_run.save(lost, raw)
            self.assertEqual(self.quietly(*repair)[0], 0)
            self.assertEqual(draw.call_count, len(SLOTS) // 2)

    def test_a_finished_result_is_never_measured_again(self):
        root = self.folder()
        value = self.repairable(root, draw=lambda _: self.capture(b"") | dict(problems=["Exception from the renderer"]))
        before = self.scored(root, value)["summary"]
        self.assertEqual((before["result"], before["slots"]), ("fail", dict(failure=len(SLOTS))))
        repair = ("--root", root, "repair", "--seal", value, "--evidence", before["evidence"], "--published")
        for name in ("views.ts", "blind_score.py", "check_blind.py", "blind_run.py", "blind_inputs.py", "inventory.py",
                     "blind_limits.py", "rehearse_blind.py", "check.py", "trial.py"):
            run, score = self.changed_tools(f"boards/tools/{name}")
            with self.subTest(name), run, score, patch.object(blind_run, "draw", side_effect=AssertionError):
                code, printed = self.quietly(*repair)
                self.assertEqual(code, blind.FAULT)
                refused = f"can't change boards/tools/{name}"
                self.assertIn("nothing to repair" if name == "views.ts" else refused, printed)
        # An edited scorer may print anything, but never a result that the seal verifies.
        run, score = self.changed_tools("boards/tools/blind_score.py")
        with run, score, patch.object(blind_score, "broken_views", lambda *_: []):
            found = self.scored(root, value)["summary"]
        self.assertEqual((found["slots"], found["result"]), (dict(success=len(SLOTS)), "unverified"))
        self.assertIn("the seal doesn't verify this result", found["distrusted"][0])
        # Deleting a bad result makes no gap to fill.
        (folder(root, SLOTS[0]) / "runs/first/views.json").unlink()
        run, _ = self.changed_tools("boards/tools/views.ts")
        with run, patch.object(blind_run, "draw", side_effect=AssertionError):
            self.assertIn("differ from its published evidence", self.quietly(*repair)[1])

    def test_a_repair_is_refused_when_anything_but_a_tool_changed(self):
        root = self.folder()
        value = self.repairable(root)
        published = blind_run.evidence(root, "first")
        repair = ("--root", root, "repair", "--seal", value, "--evidence", published, "--published")
        run, _ = self.changed_tools("boards/tools/views.ts")
        self.assertIn("No tool changed", self.quietly(*repair)[1])

        def limit(**values):
            return patch.object(blind_run, "limits", lambda: blind_limits.limits() | values)

        groups = {name: list(found) for name, found in blind_limits.GROUPS.items()}
        groups["leadless"].remove("crystal")
        for change, reason in (
            (patch.object(blind_run, "product", lambda: STATE | dict(sha256="2")), "importer or the renderer"),
            (patch.object(blind_run, "toolchain", lambda: dict(chrome="2")), "an installed tool"),
            (limit(SHARE=0.89), "a limit, family or group"),
            (limit(SIZE_TOLERANCE=0.25), "a limit, family or group"),
            (limit(GROUPS=groups), "a limit, family or group"),
            (limit(FAMILIES={}), "a limit, family or group"),
            (self.changed_tools("boards/tools/blind.ts")[0], "boards/tools/blind.ts"),
        ):
            with self.subTest(reason), run, change, patch.object(blind_run, "draw", self.capture):
                code, printed = self.quietly(*repair)
                self.assertEqual(code, blind.FAULT)
                self.assertIn(reason, printed)
        probes = folder(root, SLOTS[3]) / "probes.json"
        probes.write_bytes(probes.read_bytes() + b" ")
        with run:
            self.assertIn("an input or a reference", self.quietly(*repair)[1])
            wrong = ("--root", root, "repair", "--seal", "0" * 64, "--evidence", "x")
            self.assertIn("another seal", self.quietly(*wrong)[1])
            (folder(root, SLOTS[4]) / "runs/first/started").unlink()
            (folder(root, SLOTS[4]) / "runs/first/import.json").unlink()
            self.assertIn("imports to make", self.quietly(*repair)[1])
        self.assertFalse((folder(root, SLOTS[0]) / "runs/first/repair.json").exists())

    def test_the_installed_tools_are_compared_with_a_saved_list(self):
        saved = self.folder() / "tools.json"
        with patch.object(blind_run, "toolchain", lambda: dict(node="1", chrome="2")):
            code, printed = self.quietly("tools")
            self.assertEqual(code, 0)
            saved.write_text(printed)
            self.assertEqual(self.quietly("tools", "--compare", saved)[0], 0)
        with patch.object(blind_run, "toolchain", lambda: dict(node="1", chrome="3")):
            code, printed = self.quietly("tools", "--compare", saved)
        self.assertEqual(code, blind.FAILED)
        self.assertIn("Changed: chrome", printed)

    def test_a_worker_fault_is_recorded_once_and_reported_every_time(self):
        root = self.folder()
        value = self.recorded(root)
        fault = subprocess.TimeoutExpired("node", 90)
        with patch.object(blind_run, "worker", side_effect=fault) as worker:
            self.assertEqual(self.quietly("--root", root, "first", "--seal", value)[0], blind.FAULT)
            self.assertEqual(self.quietly("--root", root, "first", "--seal", value)[0], blind.FAULT)
        self.assertEqual(worker.call_count, len(SLOTS))

    def browser(self, script):
        """Draw through a stand-in browser that speaks on the same pipes."""
        path = self.folder() / "chrome"
        path.write_text(f"#!{sys.executable}\nimport os, time\n{script}\n")
        path.chmod(0o755)
        note = "import n from 'node:net'; const s = n.Server.prototype, c = s.close;"
        note += "s.close = function (...a) { process.stderr.write('CLOSED '); return c.apply(this, a) }"
        hook = path.with_name("hook.mjs")
        hook.write_text(note)
        board = (blind_run.TOOLS.parent / "bme280/board.json").read_bytes()
        hooked = patch.dict(os.environ, NODE_OPTIONS=f"--import={hook}")
        with hooked, patch.object(blind_run, "chrome", lambda: str(path)):
            with self.assertRaises(ValueError) as caught:
                blind_run.draw(board)
        return str(caught.exception)

    def test_a_lost_browser_is_reported_and_the_server_closed(self):
        for script, reason in (
            ("os.write(4, b'not json\\0'); time.sleep(60)", "Unreadable reply"),
            ("os.write(4, b'{\"id\": \"one\"}\\0'); time.sleep(60)", "Unreadable reply"),
            ("os.close(4); time.sleep(60)", "Chrome closed its replies"),
        ):
            with self.subTest(reason):
                printed = self.browser(script)
                self.assertIn(reason, printed)
                self.assertIn("CLOSED", printed)

    def test_an_empty_image_is_a_capture_error(self):
        code = "const { inspect } = await import(process.argv[1]); const [clear, seen] = [new Uint8Array(8), "
        code += "new Uint8Array(8).fill(9)]; console.log(JSON.stringify([clear, seen].map((p) => inspect(p).errors)))"
        run = ["node", "--input-type=module", "-e", code, str(blind_run.TOOLS / "viewPage.ts")]
        done = subprocess.run(run, capture_output=True, check=True)
        self.assertEqual(json.loads(done.stdout), [["Empty image"], []])

    def test_a_malformed_projection_never_reaches_a_browser(self):
        with patch.object(blind_run, "chrome", lambda: "/no"), self.assertRaisesRegex(ValueError, "SchemaError"):
            blind_run.draw(b'{"title": "); alert(1); ("}')

    def test_a_fault_never_reads_as_a_result(self):
        self.assertEqual(self.quietly("score")[0], blind.FAULT)
        self.assertEqual(self.quietly("--root", self.folder(), "score", "--seal", "x")[0], blind.FAULT)
        with patch.object(blind_run.subprocess, "run", side_effect=subprocess.TimeoutExpired("node", 90)):
            pack = write_slot(self.folder(), SLOTS[0], describe(0))
            blind_run.record_import(pack, pack, {})
        self.assertEqual(blind_score.standalone(pack)[0], "failure")
        self.assertEqual(blind_run.pending(pack), [])
        with self.assertRaisesRegex(ValueError, "No browser capture"), patch.object(blind_run, "chrome", lambda: "/no"):
            blind_run.draw(b"{}")

    def test_retired_board_passes_through_the_private_worker(self):
        raw = (blind_run.TOOLS.parent / "bme280" / "board.kicad_pcb").read_bytes()
        first, again = blind_run.worker(raw)
        self.assertEqual(first["sha256"], again["sha256"])
        evidence = check(first["preview"], blind_inputs.inventory(raw), [])
        self.assertEqual(evidence["layout"]["issues"], [])
        self.assertTrue(evidence["placements"] and evidence["rays"])
        self.assertTrue(all("rejection" in attempt for attempt in blind_run.worker(b"(kicad_pcb)")))
