"""Private imports accept only layout bytes on stdin and return the public geometry shape."""

import json
from pathlib import Path
import subprocess
import tempfile
import unittest

tools = Path(__file__).resolve().parent


def preview(source):
    return subprocess.run(["sh", tools / "import.sh", "-", "preview"], input=source,
                          capture_output=True, timeout=30)


class PreviewTest(unittest.TestCase):
    def test_graphic_footprints_retain_identity_without_a_body(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        logo = b"""(footprint "Art:Logo" (layer "B.Cu") (at 26 15 90)
          (fp_text reference "G***" (at 0 0) (layer "B.Fab")))"""
        board = json.loads(preview(source.replace(b"(gr_rect ", logo + b" (gr_rect ", 1)).stdout)
        parts = [p for p in board["back"]["parts"] if p["reference"] == "G***"]
        self.assertEqual(len(parts), 1)
        self.assertEqual(parts[0]["pads"], [])
        self.assertNotIn("fit", parts[0])
        self.assertTrue(parts[0]["footprintId"])
        self.assertNotIn("G***", [p["reference"] for p in board["parts"]])

    def test_maskless_copper_is_preserved_without_changing_the_assembly(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in source.splitlines() if b"thru_hole oval" in line)
        data = source.replace(line, line.replace(b'"*.Cu" "*.Mask"', b'"*.Cu"'))
        job = preview(data)
        self.assertEqual(job.returncode, 0, job.stderr)
        board = json.loads(job.stdout)
        for side in (board, board["back"]):
            part = next(p for p in side["parts"] if p["reference"] == "J1")
            self.assertFalse(part["pads"])
            self.assertNotIn("fit", part)
            (land,) = part["copperOnly"]
            self.assertEqual(land["id"], "a0c0a000-1234-4321-8000-012345678903")
            self.assertEqual(land["slot"], board["mounts"][0]["slot"])
            self.assertTrue(land["outline"])
        from baseline import measure

        probes = [dict(x=3.25, y=2, back=side, padId=None) for side in (False, True)]
        _, audit = measure(board, probes)
        self.assertEqual(audit["falseContacts"], 0)

    def refuses(self, source, code):
        from preview import read_layout

        with self.assertRaises(SystemExit) as error:
            read_layout(source)
        self.assertEqual(error.exception.code, code)

    def test_text_that_only_mentions_assets_is_kept(self):
        from preview import read_layout

        text = rb"""(kicad_pcb
            # A note ending in (embedded_files ("file"))
            (gr_text "quoted \" (parentheses) ; (embedded_files (image))" (at 0 0))
            (net 1 #PWR) (generator embedded_files))"""
        self.assertEqual(read_layout(text), (text, []))
        self.assertEqual(read_layout(b"(kicad_pcb (embedded_files) (net 0))")[1], [])

    def test_malformed_layouts_are_refused(self):
        for data, code in (
            (b"(kicad_pcb)\0", 10),
            (b'(kicad_pcb) "tail"', 10),
            (b"(kicad_pcb) (kicad_pcb)", 10),
            (b'(kicad_pcb (name "a string))', 10),
            (b'(kicad_pcb (name "two\nlines"))', 10),
            (b"(kicad_pcb (name a|b))", 10),
            (b'(kicad_pcb (embedded_files (file (data |KLUv', 10),
            (b'(kicad_pcb (image (data "iVBO))', 10),
            (b"(kicad_pcb (net 0)", 10),
            (b'("kicad_pcb")', 10),
            (b"(kicad_pcb" + b"(" * 128 + b")" * 129, 12),
        ):
            with self.subTest(data=data[:40]):
                self.refuses(data, code)

    def test_assets_cannot_hide_from_the_scanner(self):
        from preview import read_layout

        asset = b'(embedded_files (file (name "x.step") (data |AAAA|)))'
        for before, after in (
            (b'\n# "\n', b'\n# "\n'),
            (b"\n \t# (((\n", b""),
            (b"(net 1 ; ", b")"),
            (b'(net 1 a"', b'b")'),
            (b'(net 1 \x0b"', b'\x0b")'),
            (b"(group\n(", b"))"),
        ):
            with self.subTest(before=before):
                layout, omitted = read_layout(b"(kicad_pcb " + before + asset + after + b")")
                self.assertNotIn(b"x.step", layout)
                self.assertEqual(omitted, ["files"])
        for written in (b"(\n # a note\n embedded_files ", b"(embedded_files|"):
            source = b"(kicad_pcb " + asset.replace(b"(embedded_files ", written) + b")"
            self.assertNotIn(b"x.step", read_layout(source)[0])
        # Removing the asset would turn the rest of its last line into a comment.
        self.refuses(b"(kicad_pcb\n" + asset + b'# "\n (net 0) # "\n)', 10)

    def test_assets_are_left_out_and_reported_without_changing_the_board(self):
        from preview import read_layout

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        files = b"""(embedded_files (file (name "secret.step") (type model)
          (data |KLUv/WQABBQA\n  not/really+data=|) (checksum "0")))"""
        image = b'(image (at 25 15) (layer "F.SilkS") (data "bm90IGEgcGljdHVyZQ=="))'
        rich = plain.replace(b'(gr_rect ', files + image + b' (gr_rect ', 1)
        rich = rich.replace(b' (attr smd)', b' (attr smd) ' + files + image.replace(b'"F.SilkS"', b"F.SilkS"), 1)
        layout, omitted = read_layout(rich)
        self.assertEqual(omitted, ["files", "images"])
        self.assertEqual(layout.split(), plain.split())
        jobs = [preview(source) for source in (plain, rich)]
        self.assertEqual([job.returncode for job in jobs], [0, 0])
        before, after = (json.loads(job.stdout) for job in jobs)
        self.assertNotIn("omitted", before)
        self.assertEqual(after.pop("omitted"), ["files", "images"])
        self.assertEqual(before, after)
        self.assertNotIn(b"secret", jobs[1].stdout + jobs[1].stderr)

    def test_custom_fonts_are_reported(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        source = source.replace(b'(44 "Edge.Cuts" user)', b'(37 "F.SilkS" user) (44 "Edge.Cuts" user)')
        text = b"""(gr_text "HI" (at 25 15) (layer "F.SilkS")
          (effects (font (face "Nowhere Sans") (size 1 1) (thickness 0.1))))"""
        job = preview(source.replace(b"(gr_rect ", text + b" (gr_rect ", 1))
        self.assertEqual(job.returncode, 0, job.stderr)
        board = json.loads(job.stdout)
        self.assertEqual(board["omitted"], ["fonts"])
        self.assertTrue(board["silk"])

    def test_references_to_other_files_change_nothing(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        expected = json.loads(preview(source).stdout)
        for path in (b"/import.py", b"/etc/passwd", b"file:///import.py", b"kicad-embed://x.step"):
            with self.subTest(path=path):
                job = preview(source.replace(b"diode.step", path))
                self.assertEqual(json.loads(job.stdout), expected)
                self.assertNotIn(path, job.stdout)

    def test_undisplayed_drawings_go_only_when_the_layout_is_too_large(self):
        from preview import LAYOUT_LIMIT, read_layout

        def line(layer, kind=b"gr_line"):
            return b'(%s (start 1 1) (end 2 2) (layer "%s"))' % (kind, layer)

        layers = b"""(layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (2 Eco1.User signal)
          (41 "Cmts.User" user) (42 "User.1" user "Case") (43 "User.2" user) (44 "F.Fab" user "User.2") (45 ))"""
        kept = [line(name) for name in (b"In1.Cu", b"F.Fab", b"Eco1.User", b"User.2", b"User.9", b"F.Paste", b"Margin")]
        kept.append(b'(fp_text reference "R1" (layer "Cmts.User"))')
        spare = [line(b"User.1"), line(b"Cmts.User", b"fp_poly")]
        body = b"(footprint " + b" ".join(kept + spare) + b")"
        small = b"(kicad_pcb " + layers + body + b")"
        self.assertEqual(read_layout(small), (small, []))
        count = LAYOUT_LIMIT // len(spare[0]) + 1
        large = small[:-1] + spare[0] * count + b")"
        layout, omitted = read_layout(large)
        self.assertEqual(omitted, [])
        expected = b"(kicad_pcb " + layers + b"(footprint " + b" ".join(kept) + b" ) )"
        self.assertEqual(layout.split(), expected.split())

    def test_size_limits(self):
        from preview import LAYOUT_LIMIT, RAW_LIMIT, TOKEN_LIMIT, read_layout

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes().rstrip()

        def padded(size, before=b' (embedded_files (file (data |', after=b"|))))"):
            return plain[:-1] + before + b"A" * (size - len(plain) + 1 - len(before + after)) + after

        largest = padded(RAW_LIMIT)
        self.assertEqual(len(largest), RAW_LIMIT)
        job = preview(largest)
        self.assertEqual(job.returncode, 0, job.stderr)
        self.assertEqual(json.loads(job.stdout)["omitted"], ["files"])
        self.assertEqual(preview(padded(RAW_LIMIT + 1)).returncode, 15)
        text = b' (net 3 "', b'"))'
        self.assertEqual(preview(padded(LAYOUT_LIMIT, *text)).returncode, 0)
        self.assertEqual(preview(padded(LAYOUT_LIMIT + 1, *text)).returncode, 15)
        dense = b"(kicad_pcb " + b"()" * (TOKEN_LIMIT // 2) + b")"
        self.assertLess(len(dense), LAYOUT_LIMIT)
        self.refuses(dense, 15)

    def test_only_the_drawn_mask_aperture_exposes_unassigned_copper(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        source = source.replace(b"Test:OffsetDiode", b"Lab:TestPoint")
        source = source.replace(b'"B.Cu" "B.Mask"', b'"B.Cu"', 1)
        opening = b'(gr_rect (start 26.45 15.85) (end 26.55 16.15) (stroke (width 0.01) (type solid)) (fill solid) (layer "B.Mask"))'
        source = source.replace(b"(gr_rect ", opening + b" (gr_rect ", 1)
        job = preview(source)
        self.assertEqual(job.returncode, 0, job.stderr)
        board = json.loads(job.stdout)
        part = next(p for p in board["back"]["parts"] if p["reference"] == "D1")
        (land,) = part["copperOnly"]
        self.assertEqual(land["number"], "1")
        self.assertAlmostEqual(max(p["x"] for p in land["outline"][0]), 6.8)
        self.assertLess(max(p["x"] for p in land["exposed"][0]), 6.6)
        self.assertNotIn("fit", part)
        from baseline import measure

        checks = [
            dict(x=x, y=6, back=True, padId=result)
            for x, result in ((6.5, land["id"]), (6.3, None), (6.7, None))
        ]
        _, audit = measure(board, checks)
        self.assertEqual([ray["actual"] for ray in audit["rays"]], [land["id"], None, None])

    def test_mask_reduction_preserves_source_copper_but_hides_the_covered_rim(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        source = source.replace(b"Test:OffsetDiode", b"Lab:TestPoint")
        source = source.replace(b'(net 1 "K") (tstamp', b'(solder_mask_margin -0.10) (net 1 "K") (tstamp')
        job = preview(source)
        self.assertEqual(job.returncode, 0, job.stderr)
        board = json.loads(job.stdout)
        part = next(p for p in board["back"]["parts"] if p["reference"] == "D1")
        a, b = sorted(part["pads"], key=lambda p: p["number"])
        self.assertEqual(a["net"], "K")
        self.assertEqual(max(p["x"] for p in a["outline"][0]), 6.8)
        self.assertNotIn("exposed", b)
        from baseline import measure

        probes = [
            dict(x=6.62, y=6, back=True, padId=a["id"]),
            dict(x=6.76, y=6, back=True, padId=None),
            dict(x=6.76, y=3.6, back=True, padId=b["id"]),
        ]
        _, audit = measure(board, probes)
        self.assertEqual([ray["actual"] for ray in audit["rays"]], [a["id"], None, b["id"]])
        self.assertEqual(audit["rays"][1]["elevation"], 0)
        self.assertAlmostEqual(max(p["x"] for p in a["exposed"][0]), 6.7)

    def test_round_drills_get_a_bounded_union_before_rendering(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in source.splitlines() if b"thru_hole oval" in line)
        pads = [
            f'(pad "" np_thru_hole circle (at {x / 4} {y / 4}) (size 0.2 0.2) (drill 0.2) (layers "*.Cu" "*.Mask"))'
            for x in range(20)
            for y in range(20)
        ]
        data = source.replace(line, ("\n".join(pads + [pads[0]]) + ")").encode())
        job = preview(data)
        self.assertEqual(job.returncode, 0, job.stderr)
        board = json.loads(job.stdout)
        self.assertEqual(len(board["mounts"]), 401)
        self.assertEqual(sum(len(s["holes"]) for s in board["milling"]), 401)
        oversized = data.replace(b"(drill 0.2)", b"(drill 40)").replace(b"(size 0.2 0.2)", b"(size 40 40)")
        self.assertNotEqual(preview(oversized).returncode, 0)

    def test_overlapping_bores_do_not_cancel_out_or_grant_an_adjacent_pad(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in source.splitlines() if b"thru_hole oval" in line)
        extra = b'(pad "" np_thru_hole circle (at 0 0.65) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask"))'
        layout = source.replace(line, line[:-1] + extra + b")")
        board = json.loads(preview(layout).stdout)
        self.assertEqual(len(board["mounts"]), 2)
        self.assertEqual(len(board["milling"][0]["holes"]), 2)
        from baseline import measure

        probes = [dict(x=2, y=y, back=back, padId=None) for back in (False, True) for y in (2, 2.4, 2.8)]
        _, audit = measure(board, probes)
        self.assertEqual([ray["elevation"] for ray in audit["rays"]], [None] * 6)
        with tempfile.TemporaryDirectory() as pack:
            (Path(pack) / "board.kicad_pcb").write_bytes(layout)
            job = subprocess.check_output(["sh", tools / "import.sh", pack, "standalone"], timeout=30)
            offline = json.loads(job)["board"]
            self.assertEqual(board["milling"], offline.get("milling"))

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

    def test_invalid_layout(self):
        for source in (b"not a board", b"(kicad_pcb)", b" " * (16 * 1024**2 + 1)):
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

    def test_duplicate_footprint_ids_are_stable_across_faces_and_jobs(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        identifier = "2ee4ac31-e214-4120-bb00-b8697161c202"
        start = source.index(b'(footprint "Test:Slot"')
        end = source.index(b"(gr_rect", start)
        first = source[start:end].replace(b"(at 22 12)", f"(tstamp {identifier}) (at 22 12)".encode())
        second = first.replace(b"(at 22 12)", b"(at 26 12)")
        data = source[:start] + second + first + source[end:]

        def ids():
            result = preview(data)
            self.assertEqual(result.returncode, 0, result.stderr)
            board = json.loads(result.stdout)

            def placement(face):
                return {
                    part["x"]: (part["footprintId"], part["pads"][0]["id"])
                    for part in face["parts"]
                    if part["reference"] == "J1"
                }

            front = placement(board)
            self.assertEqual(front, placement(board["back"]))
            self.assertEqual([front[x][0] for x in (2, 6)], [identifier + ":0", identifier + ":1"])
            self.assertNotEqual(front[2][1], front[6][1])
            return front

        self.assertEqual(ids(), ids())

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
