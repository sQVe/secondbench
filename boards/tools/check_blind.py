"""Exercise the blind evaluation's failure paths and gates on synthetic and retired boards."""

from contextlib import redirect_stderr, redirect_stdout
import copy
import gzip
import io
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import blind
import blind_inputs
import blind_run
import blind_score
from blind_checks import check, compare, drills
from blind_inputs import SLOTS, at, centers, check_annotations, check_slots, folder, read
from inventory import inventory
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
STATE = dict(changed=[])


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
        return dict(x=x, y=50, back=back, pad=pad and dict(footprint=pad[0], number=pad[1]), point="p")

    names = [f["name"] for f in inventory(LAYOUT)[1:]]
    group = dict(family="sop", kind="chip", back=False, estimatedSizeMm=[4, 5], joints=2, leadRows=[1, 1])
    group["basis"] = dict(fit="bom S1", kind="layout", size="estimated", leads="photo S1")
    probes = [probe(100, False, ("U1", "1")), probe(111, True, ("J1", "1"))]
    probes += [probe(x, back) for x in range(101, 109) for back in (False, True)]
    reasons = dict.fromkeys(names, "bom S1: not fitted")
    population = dict(annotator="a", references=[dict(id="S1")], excluded=["J1", "REF**"], optional=[])
    population |= dict(critical=["U1"], reasons=reasons, noAccess={}, linked=[], uncertain=[], centers=[])
    return {
        "population.json": population,
        "expectations.json": [dict(group, references=["U1"])],
        "probes.json": probes,
    }


def target(**changes):
    base = dict(family="sop", kind="chip", back=False, estimatedSizeMm=[4, 5], joints=8, leadRows=[4, 4])
    return base | dict(basis=dict(size="standard S1")) | changes


def placement(**changes):
    return dict(family="chip", back=False, size=[4, 5], bends=[0] * 4 + [1] * 4, feet=["p"] * 8) | changes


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
    (output / "3D-back.png").write_bytes(b"image")
    views = [dict(mode=m, back=b, inked=0.5, colors=40, errors=[]) for m, b in sorted(blind_score.VIEWS)]
    capture = dict(projection=projection_sha, scripts=blind_run.hashes(blind_run.VIEWERS), chrome="1", problems=[])
    capture |= dict(views=views, images={"3D-back.png": blind_run.digest(b"image")})
    (output / "views.json").write_text(json.dumps(capture | changes))


class BlindTest(unittest.TestCase):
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
        for broken in ("(gerber)", LAYOUT[:-1], "(kicad_pcb " + "(" * 200):
            with self.assertRaises(ValueError):
                inventory(broken)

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

    def test_annotations_state_or_openly_withhold_every_claim(self):
        footprints = inventory(LAYOUT)

        def doubt(a, key, field):
            a["expectations.json"][0][key] = None
            a["population.json"]["uncertain"].append(dict(names=["U1"], field=field))

        def hide_front(a):
            a["probes.json"].pop(0)
            a["population.json"]["noAccess"] = dict(front="photo S1: a shield covers it")

        for change in (
            lambda a: None,
            hide_front,
            lambda a: doubt(a, "kind", "kind"),
            lambda a: doubt(a, "estimatedSizeMm", "size"),
            lambda a: doubt(a, "leadRows", "leads"),
        ):
            accepted = annotations()
            change(accepted)
            self.assertEqual(set(check_annotations(accepted, footprints)["expected"]), {"U1"})

        def group(**changes):
            return lambda a: a["expectations.json"][0].update(changes)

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
            group(basis=dict(fit="bom S1", kind="layout", size="layout")),
            group(references=["REF**"]),
            lambda a: a["expectations.json"][0].pop("leadRows"),
            lambda a: a["probes.json"][0]["pad"].update(number="9"),
            lambda a: a["probes.json"][0].update(pad="DECIDE"),
            lambda a: a["probes.json"].pop(0),
            lambda a: a["probes.json"].append(a["probes.json"][0]),
            lambda a: a.update({"probes.json": a["probes.json"][:7]}),
        )):
            with self.subTest(index):
                changed = annotations()
                change(changed)
                with self.assertRaises((ValueError, KeyError, TypeError)):
                    check_annotations(changed, footprints)

    def test_seal_needs_thirty_new_and_complete_boards(self):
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
        (folder(root, SLOTS[1]) / "source.json").write_text(
            (folder(root, SLOTS[1]) / "source.json").read_text().replace("Synthetic blind-02", "synthetic BLIND-01 ")
        )
        for name in blind_inputs.ANNOTATIONS:
            (folder(root, SLOTS[2]) / name).write_bytes((folder(root, SLOTS[0]) / name).read_bytes())
        replace(SLOTS[2], first + b"\n")
        moved = "https://raw.githubusercontent.com/Olimex/ESP32-POE/r1/other.kicad_pcb"
        replace(SLOTS[4], write_layout(describe(4)), url=moved)
        (folder(root, SLOTS[5]) / "probes.json").write_text("{")
        (folder(root, SLOTS[6]) / "LICENSE").unlink()
        problems, reviews = check_slots(root, SLOTS)
        for slot, reason in zip(SLOTS[1:7], ("same project as blind-01", "same arrangement as blind-01", "ValueError",
                                             "same upstream as esp32-poe", "JSONDecodeError", "LICENSE"), strict=True):
            self.assertIn(reason, problems[slot])
        self.assertEqual(len(problems), 6)
        self.assertEqual(set(reviews[SLOTS[7]]["excluded"]), {"J8", "TP9", "TP10", "NT1"})
        with patch.multiple(blind_run, product=lambda: dict(STATE), toolchain=dict):
            code, printed = self.quietly("--root", root, "seal")
        self.assertEqual(code, blind.FAULT)
        self.assertIn("Not ready to seal", printed)

    def test_retired_boards_are_never_new(self):
        source = blind_run.TOOLS.parent / "bme280" / "board.kicad_pcb"
        footprints = inventory(source.read_text())
        known = blind_inputs.earlier_boards()
        self.assertEqual(known[blind_run.digest(source.read_bytes())], "bme280")
        self.assertEqual(known[blind_inputs.arrangement(footprints)], "bme280")
        shifted = [f | dict(x=f["x"] + 5) for f in footprints]
        self.assertIn(blind_inputs.arrangement(shifted), known)
        self.assertEqual(known["github.com/keebio/bfo9000-pcb"], "bfo9000")

    def test_contacts_count_every_error_and_never_credit_doubt(self):
        layout = write_layout(describe(0)).decode()
        footprints = inventory(layout)
        root = self.folder()
        pack = write_slot(root, "blind-01", describe(0))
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
                changed["population.json"]["uncertain"] = [dict(names=["NT1"], field="probe")]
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
        self.assertEqual(errors(hit("center", shared, owner=small), None), dict(unverifiedCenters=1))
        self.assertEqual(
            errors(hit("center", shared, owner=["U6", "1"]), None), dict(unverifiedCenters=1, wrongCenters=1)
        )
        for owners in ("DECIDE", [dict(footprint="U6", number="1")]):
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
            self.assertEqual(judged(wrong, leadRows=None), (False, False))
        self.assertEqual(judged(dict(bends=[0] * 8)), (True, False))
        self.assertEqual(judged(leadRows=None), (True, None))
        for unknown in (dict(kind=None), dict(estimatedSizeMm=None)):
            self.assertEqual(judged(**unknown), (None, None))
            self.assertEqual(judged(dict(back=True), **unknown), (False, False))
        self.assertEqual(judged(dict(family="other"), kind="other"), (False, False))
        self.assertEqual(judged(dict(family="neutral"), kind=None), (False, False))

    def test_gates_keep_unknown_claims_apart_from_right_and_wrong(self):
        def result(*changed, trusted=True):
            return blind_score.summarize([*changed, *map(success, SLOTS[len(changed):])], trusted)

        def gates(*changed):
            found = result(*changed)
            return {key for key, value in found["gates"].items() if value != "pass"}, found["result"]

        self.assertEqual(gates(), (set(), "pass"))
        self.assertEqual(result(trusted=False)["result"], "unverified")
        blank = success("blind-01")
        blank["standalone"] = "failure"
        self.assertEqual(gates(blank), (set(), "pass"))
        self.assertEqual(gates(blank, blank), ({"standalone"}, "fail"))
        rejected = copy.deepcopy(blank)
        del rejected["contacts"]
        self.assertEqual(gates(rejected), (set(), "pass"))
        kinds = "wrong missed wrongSurface blockedDrills wrongDrills wrongCenters missedCenters".split()
        for key in kinds:
            wrong = copy.deepcopy(blank)
            wrong["contacts"][key] = ["p"]
            self.assertEqual(gates(wrong), ({"contacts"}, "fail"))
        absent = dict(slot="blind-01", standalone="unverified")
        self.assertEqual(gates(absent)[1], "unverified")
        self.assertEqual(gates(absent, absent, wrong)[1], "fail")
        unprobed = success("blind-01")
        del unprobed["contacts"]
        self.assertEqual(gates(unprobed), ({"contacts"}, "unverified"))
        rare = {f"Q{i}": target(family="qfp") for i in range(10)}
        few = dict.fromkeys(("Q0", "Q1"), placement(bends=[]))
        self.assertEqual(gates(success("blind-01", dict(Q0=placement(bends=[])), **rare)), (set(), "pass"))
        leads = {"leadArrangements", "visibleLeadArrangements", "additionalLeadCounts"}
        self.assertEqual(gates(success("blind-01", few, **rare))[0], leads)
        large = rare | dict(Q0=target(family="qfp", leadRows=[50, 50], joints=100))
        found = result(success("blind-01", dict(Q0=placement(bends=[])), **large))
        self.assertEqual((found["result"], found["resultWithoutLeadCounts"]), ("fail", "pass"))
        for unknown in (dict(kind=None), dict(leadRows=None)):
            one = {name: target(family="qfp", **(unknown if name in few else {})) for name in rare}
            self.assertEqual(gates(success("blind-01", **one))[1], "unverified")
        self.assertEqual(gates(success("blind-01", X=target(estimatedSizeMm=None)))[0], {"area"})
        self.assertEqual(result(success("blind-01", X=target(leadRows=None)))["result"], "pass")
        for key, verdict in (("unverifiedCenters", "unverified"), ("withheldCenters", "pass")):
            doubtful = success("blind-01")
            doubtful["contacts"][key] = [[1, 2, False, ""]]
            self.assertEqual(result(doubtful)["result"], verdict)
            doubtful["contacts"]["wrong"] = ["p"]
            self.assertEqual(result(doubtful)["result"], "fail")
        self.assertEqual(blind_score.verdict(0.89996, 0.89996), "fail")

    def test_parts_without_visible_leads_count_but_never_hide_visible_ones(self):
        def leads(*changed):
            found = blind_score.summarize([*changed, *map(success, SLOTS[len(changed):])])
            return found["gates"], found["leads"].get("qfn"), found

        def flat(count, **changes):
            return {f"Q{i}": target(family="qfn", kind="leadless", leadRows=[], **changes) for i in range(count)}

        bare = placement(family="leadless", bends=[], directions=[])
        spiky = placement(family="leadless", bends=[0] * 8)
        gates, qfn, _ = leads(success("blind-01", dict.fromkeys(flat(10), bare), **flat(10)))
        self.assertEqual((gates["leadArrangements"], gates["visibleLeadArrangements"]), ("pass", "pass"))
        self.assertEqual(qfn["arrangements"][:3], [10, 10, 0])
        self.assertEqual((qfn["visible"][:3], qfn["individual"][:3]), ([0, 0, 0], [0, 0, 0]))
        gates, qfn, found = leads(success("blind-01", dict.fromkeys(flat(10), spiky), **flat(10)))
        self.assertEqual((gates["leadArrangements"], found["phantomLeads"], found["result"]), ("fail", 10, "fail"))
        _, qfn, _ = leads(success("blind-01", dict.fromkeys(flat(10), {}), **flat(10)))
        self.assertEqual(qfn["arrangements"][:3], [0, 10, 0])
        mixed = flat(90) | {f"V{i}": target(family="qfn", kind="leadless") for i in range(2)}
        drawn_parts = dict.fromkeys(flat(90), bare) | dict(V0=spiky, V1=bare)
        gates, qfn, _ = leads(success("blind-01", drawn_parts, **mixed))
        self.assertEqual((gates["leadArrangements"], gates["visibleLeadArrangements"]), ("pass", "fail"))

    def test_castellated_modules_may_show_more_leads_than_joints(self):
        footprints = inventory(LAYOUT)

        def accepted(**changes):
            changed = annotations()
            group = changed["expectations.json"][0]
            group.update(dict(family="module", kind="module", leadRows=[3, 3], joints=2), **changes)
            group["basis"] = dict(group["basis"], leads=changes.get("leads", "datasheet S1"))
            group.pop("leads", None)
            try:
                return bool(check_annotations(changed, footprints))
            except ValueError as error:
                self.assertIn("more visible leads than joints", str(error))
                return False

        self.assertTrue(accepted())
        self.assertFalse(accepted(leads="layout"))
        self.assertFalse(accepted(leads="estimated"))
        self.assertFalse(accepted(leadRows=[1, 1, 1, 1, 1]))
        self.assertFalse(accepted(family="sop", kind="chip"))
        unknown = target(family="module", kind="module", leadRows=None, joints=1)
        found = blind_score.summarize([success("blind-01", X=unknown), *map(success, SLOTS[1:])])
        self.assertEqual(found["gates"]["additionalLeadCounts"], "unverified")

    def test_every_local_file_that_scoring_loads_is_sealed_and_rechecked(self):
        code = "import sys, blind_score; print(*sorted(m.__file__ for m in list(sys.modules.values())"
        code += " if (getattr(m, '__file__', None) or '').startswith(sys.argv[1])))"
        run = [sys.executable, "-B", "-c", code, str(blind_run.TOOLS)]
        loaded = subprocess.run(run, cwd=blind_run.TOOLS, capture_output=True, check=True, text=True).stdout.split()
        names = {str(Path(name).relative_to(blind_run.ROOT)) for name in loaded}
        self.assertEqual(names | {"boards/tools/inventory.py"}, set(blind_run.RULES))
        self.assertTrue({"boards/tools/trial.py", "boards/tools/baseline.py"} <= names)
        root = self.folder()
        value = self.recorded(root)
        self.quietly("--root", root, "first", "--seal", value)
        actual = blind_run.hashes

        def moved(names):
            return {name: "0" if name == "boards/tools/trial.py" else value for name, value in actual(names).items()}

        with patch.object(blind_score, "hashes", moved):
            code, printed = self.quietly("--root", root, "score", "--seal", value)
        self.assertEqual(code, blind.UNVERIFIED)
        self.assertIn("scoring rules", json.loads(printed)["summary"]["distrusted"][0])

    def test_first_run_is_resumed_only_under_its_seal_and_replayed_only_when_finished(self):
        root = self.folder()
        value = self.recorded(root)
        first = ("--root", root, "first", "--seal", value)
        pack = folder(root, "blind-01")
        self.assertEqual(self.quietly("--root", root, "replay", "early")[0], blind.FAULT)
        self.assertFalse((pack / "runs").exists())
        probes = (folder(root, "blind-30") / "probes.json").read_bytes()
        with patch.object(blind_run, "record_import", side_effect=[KeyboardInterrupt]):
            with self.assertRaises(KeyboardInterrupt):
                self.quietly(*first)
        self.assertEqual(len(blind_run.records(root, "first")), 30)
        self.assertEqual(self.quietly("--root", root, "replay", "early")[0], blind.FAULT)
        changed = json.loads(probes)
        changed[0]["point"] = "renamed"
        (folder(root, "blind-30") / "probes.json").write_text(json.dumps(changed))
        self.assertEqual(self.quietly(*first)[0], blind.FAULT)
        _, printed = self.quietly("--root", root, "seal")
        code, _ = self.quietly("--root", root, "first", "--seal", printed.split()[-1])
        self.assertEqual(code, blind.FAULT)
        (folder(root, "blind-30") / "probes.json").write_bytes(probes)
        # One slot stops during its import. It is never imported again.
        (pack / "runs/first/started").write_text("before")
        self.assertEqual(self.quietly(*first)[0], 0)
        self.assertFalse((pack / "runs/first/import.json").exists())
        score = ("--root", root, "score", "--seal", value)
        before = json.loads(self.quietly(*score)[1])
        self.assertIn("stopped during this import", before["slots"][0]["reason"])
        self.assertEqual(before["slots"][1]["standalone"], "failure")
        (folder(root, "blind-30") / "probes.json").write_text(json.dumps(changed))
        with patch.object(blind_run, "product", lambda: dict(changed=["src/core/board.ts"])):
            self.assertEqual(self.quietly("--root", root, "replay", "fixed")[0], 0)
            self.assertEqual(self.quietly("--root", root, "replay", "first")[0], blind.FAULT)
        self.assertEqual(self.quietly("--root", root, "replay", "fixed", "blind-02")[0], blind.FAULT)
        again = json.loads(self.quietly(*score, "--run", "fixed")[1])
        self.assertFalse(again["summary"]["blind"])
        self.assertEqual(again["summary"]["changedProduct"], ["src/core/board.ts"])
        self.assertIn("inputs since the first run", again["slots"][29]["reason"])
        self.assertEqual(json.loads(self.quietly(*score)[1])["summary"]["evidence"], before["summary"]["evidence"])
        wrong = json.loads(self.quietly("--root", root, "score", "--seal", "0" * 64)[1])["summary"]
        self.assertEqual((wrong["result"], len(wrong["distrusted"])), ("unverified", 1))

    def test_changed_or_missing_evidence_is_unverified(self):
        root = self.folder()
        value = self.recorded(root)
        self.quietly("--root", root, "first", "--seal", value)
        output = folder(root, "blind-02") / "runs/first"
        raw = b'{"board": 1}'
        good = dict(isolation={}, attempts=[dict(sha256="a", ms=1)] * 2, projection=blind_run.digest(raw))
        checks = dict(projection=good["projection"], layout=dict(issues=[], pads=1), placements={}, rays=[])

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
        broken = [dict(v, inked=0) if v["mode"] == "3D" else v for v in read(output / "views.json")["views"]]
        for change, status, text in (
            (lambda: drawn(output, good["projection"], views=broken), "failure", "3D back; 3D front"),
            (lambda: drawn(output, good["projection"], problems=["Console error"]), "failure", "Console error"),
            (lambda: drawn(output, good["projection"], views=[]), "failure", "Microscope front"),
            (lambda: drawn(output, "other"), "unverified", "projection behind views"),
            (lambda: drawn(output, good["projection"], scripts={}), "unverified", "view script"),
            (lambda: drawn(output, good["projection"], chrome="2"), "unverified", "Chrome version"),
            (lambda: (output / "3D-back.png").write_bytes(b"other"), "unverified", "3D-back.png"),
            (lambda: (output / "views.json").unlink(), "unverified", "No browser capture"),
            (lambda: (output / "checks.json").unlink(), "unverified", "No geometry check"),
            (lambda: (output / "checks.json").write_text("{"), "unverified", "Unusable evidence"),
            (lambda: (output / "import.json").write_text(json.dumps(dict(isolation={}, fault="No answer"))),
             "unverified", "No answer"),
            (lambda: (output / "import.json").write_text("{}"), "unverified", "Unusable evidence"),
            (lambda: (output / "projection.json.gz").write_bytes(gzip.compress(b"{}")), "unverified", "projection"),
            (lambda: (output / "projection.json.gz").write_bytes(b"\x1f\x8b\x08"), "unverified", "Unusable evidence"),
            *((lambda name=name, text=text: (output / name).write_text(text), "unverified", "Unusable evidence")
              for name in ("import.json", "checks.json", "views.json") for text in ("[]", "null", '{"attempts": 3}')),
        ):
            with self.subTest(text):
                found = reason(change)
                self.assertEqual(found[0], status)
                self.assertIn(text, found[1])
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
        pack = write_slot(self.folder(), "blind-01", describe(0))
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
        rejected = passed | dict(attempts=[dict(rejection="Too large", sha256="a")])
        del rejected["projection"]
        root = pack.parents[2]
        files = {n: blind_run.digest(p.read_bytes()) for n, p in blind_run.used(root, "blind-01", "first")}
        harness = blind_run.hashes(blind_run.HARNESS)
        record = dict(slots={"blind-01": files}, harness=harness, toolchain=dict(chrome="1"))

        for name, evidence, checks, blank, expected in (
            ("sound", passed, sound, False, ("success", "pass")),
            ("failed view, sound contacts", passed, sound, True, ("failure", "pass")),
            ("failed view, wrong contact", passed, wrong, True, ("failure", "fail")),
            ("failed view, no checks", passed, None, True, ("failure", "unverified")),
            ("checks could not probe", passed, unprobed, False, ("failure", "unverified")),
            ("rejected without a projection", rejected, None, None, ("failure", "pass")),
        ):
            with self.subTest(name):
                for file, data in (("import.json", evidence), ("checks.json", checks)):
                    (output / file).unlink(missing_ok=True)
                    if data:
                        (output / file).write_text(json.dumps(data))
                (output / "views.json").unlink(missing_ok=True)
                if blank is not None:
                    drawn(output, passed["projection"], **(dict(views=[]) if blank else {}))
                slot = blind_score.evaluate(root, "blind-01", "first", record, record)
                found = blind_score.summarize([slot, *map(success, SLOTS[1:])])
                self.assertEqual((slot["standalone"], found["gates"]["contacts"]), expected)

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
        for slot, (name, change) in zip(SLOTS, (
            ("expectations.json", lambda d: d[0]["basis"].update(leads="")),
            ("expectations.json", lambda d: d[0].update(references=[])),
            ("population.json", lambda d: d.update(centers=[[]])),
            ("board.kicad_pcb.gz", None),
        )):
            path = write_slot(root, slot, describe(SLOTS.index(slot))) / name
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
        path = folder(root, "blind-01") / "runs/first/run.json"
        original = path.read_bytes()
        path.chmod(0o644)
        for damaged in (b"[]", b"{", b"{}"):
            path.write_bytes(damaged)
            code, printed = self.quietly("--root", root, "score", "--seal", value)
            self.assertEqual(code, blind.UNVERIFIED, printed)
            self.assertEqual(json.loads(printed)["slots"][1]["standalone"], "failure")
        path.write_bytes(original)
        with patch.object(blind_inputs.subprocess, "run", side_effect=FileNotFoundError("bwrap")):
            code, printed = self.quietly("--root", root, "score", "--seal", value)
        self.assertEqual(code, blind.FAULT)
        self.assertIn("bwrap", printed)

    def test_worker_faults_keep_a_short_cause_without_private_paths(self):
        done = subprocess.CompletedProcess([], 7, b"", f"{Path.home()}/x: {'lost ' * 200}".encode())
        pack = write_slot(self.folder(), "blind-01", describe(0))
        with patch.object(blind_run.subprocess, "run", return_value=done):
            blind_run.record_import(pack, pack, {})
        fault = read(pack / "import.json")["fault"]
        self.assertIn("exit 7", fault)
        self.assertIn("lost", fault)
        self.assertNotIn(str(Path.home()), fault)
        self.assertLess(len(fault), 400)

    def test_seal_lists_every_unknown_claim(self):
        root = self.folder()
        self.recorded(root)
        pack = folder(root, "blind-04")
        for name, change in (
            ("expectations.json", lambda d: d[0].update(estimatedSizeMm=None)),
            ("population.json", lambda d: d["centers"][0].update(owners=None)),
            ("population.json", lambda d: d["uncertain"].append(
                dict(names=[read(pack / "expectations.json")[0]["references"][0]], field="size"))),
        ):
            data = read(pack / name)
            change(data)
            (pack / name).write_text(json.dumps(data))
        code, printed = self.quietly("--root", root, "seal")
        self.assertEqual(code, blind.FAULT)
        self.assertIn("NT1", printed)
        data = read(pack / "population.json")
        data["uncertain"].append(dict(names=["NT1"], field="probe"))
        (pack / "population.json").write_text(json.dumps(data))
        code, printed = self.quietly("--root", root, "seal")
        self.assertEqual(code, 0, printed)
        unknown = json.JSONDecoder().raw_decode(printed)[0]["unknownClaims"]
        self.assertEqual(set(unknown), {"blind-04"})
        self.assertEqual(set(unknown["blind-04"]), {"estimatedSizeMm", "centers"})

    def test_a_fault_never_reads_as_a_result(self):
        self.assertEqual(self.quietly("score")[0], blind.FAULT)
        self.assertEqual(self.quietly("--root", self.folder(), "score", "--seal", "x")[0], blind.FAULT)
        with patch.object(blind_run.subprocess, "run", side_effect=subprocess.TimeoutExpired("node", 90)):
            pack = write_slot(self.folder(), "blind-01", describe(0))
            blind_run.record_import(pack, pack, {})
        self.assertEqual(blind_score.standalone(pack)[0], "unverified")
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
