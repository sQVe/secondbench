"""Private imports accept only layout bytes on stdin and return the public geometry shape."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from math import cos, radians, sin
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest

tools = Path(__file__).resolve().parent


def preview(source, *request):
    return subprocess.run(["sh", tools / "import.sh", "-", "preview", *request], input=source,
                          capture_output=True, timeout=30)


def previews(jobs):
    """Run each (source, *request) and return the results in order."""
    with ThreadPoolExecutor(6) as pool:
        return list(pool.map(lambda job: preview(*job), jobs))


def edge(kind, points, width=0.2):
    names = dict(line=("start", "end"), arc=("start", "mid", "end"))
    if kind == "curve":
        body = "(pts " + " ".join(f"(xy {x:.6f} {y:.6f})" for x, y in points) + ")"
    else:
        body = " ".join(f"({name} {x:.6f} {y:.6f})" for name, (x, y) in zip(names[kind], points, strict=True))
    return f'(gr_{kind} {body} (stroke (width {width}) (type solid)) (layer "Edge.Cuts"))'


def lines(points, width=0.2):
    return "".join(edge("line", pair, width) for pair in zip(points, points[1:]))


def rectangle(x, y, width, height, gap=(0, 0)):
    """Trace a rectangle whose last end misses the first by the gap."""
    corners = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
    return [*corners, (x + gap[0], y + gap[1])]


def outlined(*edges):
    """Give the board with a drilled slot and parts on both faces another outline."""
    layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_text().splitlines()
    kept = [line for line in layout if "Edge.Cuts" not in line or "layers" in line or "user" in line]
    return ("\n".join(kept) + "\n" + "".join(edges) + ")").encode()


OUTER = (20, 10, 13, 10)
CUTOUT = (29, 13, 2, 3)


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

    def test_a_part_tells_the_extent_of_its_printed_drawing_in_its_own_frame(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        parts = "".join(
            f"""(footprint "Lab:Marked" (layer "{side}.Cu") (at 26 {y} 90) (property "Reference" "X{side}"
              (at 9 9) (layer "{side}.SilkS"))
              (fp_line (start -1 -2) (end 3 -2) (stroke (width 0.1) (type solid)) (layer "{side}.SilkS"))
              (fp_line (start 3 -2) (end 3 1) (stroke (width 0.1) (type solid)) (layer "{side}.SilkS")))"""
            for side, y in (("F", 13), ("B", 17))
        )
        board = json.loads(preview(source.replace(b"(gr_rect ", parts.encode() + b" (gr_rect ", 1)).stdout)
        layouts = {p["reference"]: p["layout"] for face in (board, board["back"]) for p in face["parts"] if "layout" in p}
        for name in ("XF", "XB"):
            box = layouts[name]["silkscreen"]
            self.assertEqual((round(box["right"] - box["left"], 6), round(box["bottom"] - box["top"], 6)), (4, 3), name)
        self.assertEqual({key: round(value, 6) for key, value in layouts["XF"]["silkscreen"].items()},
                         dict(left=-1, top=-2, right=3, bottom=1))

    def test_each_kind_of_part_is_described_without_what_says_where_it_is(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()

        def part(name, at, value="LM358", extra=b"", side="F"):
            return f"""(footprint "Lab:Chip" (layer "{side}.Cu") (at {at}) (descr "Dual amplifier") (tags "SO-8")
              (attr smd exclude_from_bom) (property "Reference" "{name}" (at 0 0) (layer "{side}.SilkS"))
              (property "Value" "{value}" (at 0 0) (layer "{side}.Fab"))
              (property "MPN" "LM358DR" (at 0 0) (layer "{side}.Fab"))
              (property "Author" "Someone" (at 0 0) (layer "{side}.Fab"))
              (fp_line (start -2 -1) (end 2 -1) (stroke (width 0.1) (type solid)) (layer "{side}.Fab"))
              (fp_line (start -1.235 -0.625) (end 1.235 -0.625) (stroke (width 0.1) (type solid)) (layer "{side}.Fab"))
              (fp_circle (center 1 2) (end 1.5 2) (stroke (width 0.1) (type solid)) (layer "{side}.Fab"))
              (pad "1" smd rect (at -2 0.5 {float(at.split()[2]) + 90}) (size 0.6 1.5) (layers "{side}.Cu"))
              (model "/home/someone/chip.step"))""".encode().replace(b"(attr smd", b"(attr smd" + extra, 1)

        def described(*parts):
            job = preview(source.replace(b"(gr_rect ", b" ".join(parts) + b" (gr_rect ", 1))
            self.assertEqual(job.returncode, 0, job.stderr)
            return {d["package"]: json.loads(d["part"]) for d in json.loads(job.stdout)["descriptions"]}

        found = described(part("U1", "24 13 0"), part("U7", "29 16 90"), part("IC2", "25 17 0", "TL072"))["Lab:Chip"]
        self.assertEqual(found, dict(
            footprint="Lab:Chip", descr="Dual amplifier", tags="SO-8", attr=["smd", "exclude_from_bom"], on="front",
            parts=[dict(refs=["U"], value="LM358", fields='{"MPN": "LM358DR"}'),
                   dict(refs=["IC"], value="TL072", fields='{"MPN": "LM358DR"}')],
            models=["chip.step"], pads=[["1", "smd", -2.0, 0.5, 1.5, 0.6]], padCount=1,
            drawings=dict(Fab=dict(box=[-2.0, -1.0, 2.0, 2.5], count=3,
                                   shapes=[["line", -2.0, -1.0, 2.0, -1.0], ["line", -1.24, -0.62, 1.24, -0.62], ["circle", 1.0, 2.0, 1.5, 2.0]])),
        ))  # fmt: skip
        for other in (part("U3", "28 12 90"), part("U3", "28 12 180"), part("U3", "28 12 45")):
            self.assertEqual(described(other)["Lab:Chip"], described(part("U1", "24 13 0"))["Lab:Chip"])
        absent = part("U4", "24 13 0", "OPA2134", b" dnp")
        self.assertNotIn("Lab:Chip", described(absent))
        self.assertEqual(described(absent, part("U1", "28 12 0"))["Lab:Chip"], described(part("U1", "24 13 0"))["Lab:Chip"])

    def test_a_described_part_never_says_who_made_the_board_or_what_it_connects(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        fields = {
            "Sim.Library": r"C:\\\\Users\\\\alice\\\\x.lib", "Designer": "Alice", "Net": "VBUS", "Position": "24,13",
            "Designator": "U7", "Description": "10uF/25V/X5R from /home/Alice Smith/x.lib", "Manufacturer": "TI",
            "Department": "Alice", "Part Owner": "Alice", "Part Number": "X1",
        }  # fmt: skip
        parts = "".join(
            f"""(footprint "Lab:Chip" (layer "F.Cu") (at {24 + i} 13) (descr "Made by /Users/Ann Smith/gen.py")
              (property "Reference" "{name}" (at 0 0) (layer "F.SilkS"))
              (property "Value" "74HC ~/alice/x.lib" (at 0 0) (layer "F.Fab"))
              {"".join(f'(property "{key}" "{text}" (at 0 0) (layer "F.Fab"))' for key, text in fields.items())}
              (fp_text user "{name}" (at 0 0) (layer "F.Fab")) (fp_text user "RX" (at 0 0) (layer "F.Fab")))"""
            for i, name in enumerate(("VBUS_SENSE", "J_USB", "VBUS1", "U12"))
        )
        job = preview(source.replace(b"(gr_rect ", parts.encode() + b" (gr_rect ", 1))
        self.assertEqual(job.returncode, 0, job.stderr)
        (text,) = [d["part"] for d in json.loads(job.stdout)["descriptions"] if d["package"] == "Lab:Chip"]
        self.assertNotRegex(text, "(?i)alice|smith|vbus|u12|u7|usb|24,13")
        part = json.loads(text)
        kept = json.dumps({"Description": "10uF/25V/X5R from", "Manufacturer": "TI", "Part Number": "X1"})
        self.assertEqual(part["parts"], [dict(refs=["J", "U"], value="74HC", fields=kept)])
        self.assertEqual((part["descr"], part["drawings"]["text"]), ("Made by", ["RX"]))

    def test_no_layout_makes_a_description_long(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        lines = b'(fp_line (start 0 0) (end 1 1) (layer "F.Fab"))' * 30_000
        part = b"""(footprint "Lab:Chip" (layer "F.Cu") (at 24 13)
          (property "Reference" "%s" (at 0 0) (layer "F.SilkS"))
          (pad "%s" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) %s %s)""" % (
            b"U" * 50_000, b"1" * 50_000, b'(model "x.step")' * 3_000, lines)  # fmt: skip
        job = preview(source.replace(b"(gr_rect ", part + b" (gr_rect ", 1))
        self.assertEqual(job.returncode, 0, job.stderr)
        (text,) = [d["part"] for d in json.loads(job.stdout)["descriptions"] if d["package"] == "Lab:Chip"]
        self.assertLess(len(text), 1_000)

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
        kept = text.replace(b"""
            # A note ending in (embedded_files ("file"))""", b"").replace(b"\n            ", b"\n")
        kept = kept.replace(b"(generator embedded_files)", b'(generator  "embedded_files" )')
        self.assertEqual(read_layout(text), (kept, []))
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
            (b"(kicad_pcb" + b"(" * 128 + b")" * 129, 18),
        ):
            with self.subTest(data=data[:40]):
                self.refuses(data, code)

    def test_a_bar_is_a_letter_in_old_layouts_and_reaches_kicad_in_quotes(self):
        from preview import read_layout

        def layout(version, *more):
            return b"(kicad_pcb (version %d) %s)" % (version, b" ".join(more))

        for word, given in (
            (b"Red|White||", b'"Red|White||"'),
            (b"|", b'"|"'),
            (b'a|"b', b'"a|\\"b"'),
            (b"a\\|", b'"a\\\\|"'),
        ):
            with self.subTest(word=word):
                kept, omitted = read_layout(layout(20240705, b"(gr_text " + word + b" (at 1 1))", b'(net 1 "a|b")'))
                expected = layout(20240705, b"(gr_text " + given + b" (at 1 1))", b'(net 1 "a|b")')
                self.assertEqual((kept.split(), omitted), (expected.split(), []))
        note = b"(net 1\n# a|b\n c)"
        self.assertIn(b"(net 1\nc)", read_layout(layout(20171130, note))[0])
        text = b"(gr_text a|b)"
        for source in (layout(20240706, text), b"(kicad_pcb " + text + b")", layout(20171130, b"(gr_text|a b)")):
            with self.subTest(source=source):
                self.refuses(source, 10)

    def test_no_asset_hides_behind_a_bar_that_only_some_parsers_split_at(self):
        from preview import read_layout

        image = b'(image (at 1 1) (data iVBORw0))'
        plot = b'(setup (pcbplotparams (foo a|" " )))' + image + b'(setup (pcbplotparams (foo z" )))'
        for source in (
            plot,
            b"(embedded_files (file (data |AAAA|)))" + image,
            b'(footprint "a:b" (version 20240706) (descr a|b))' + image,
        ):
            with self.subTest(source=source):
                layout = read_layout(b"(kicad_pcb (version 20221018) " + source + b")")[0]
                bare = re.sub(rb'"(?:[^"\\\n]|\\[^\n])*+"', b"", layout)
                self.assertNotIn(b"|", bare)
                self.assertNotIn(b"image", bare)
                self.assertNotIn(b"embedded_files", bare)

    def test_no_asset_reaches_kicad_without_its_bracket(self):
        board = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        board = board.replace(b'(44 "Edge.Cuts" user)', b'(37 "F.SilkS" user) (44 "Edge.Cuts" user)')
        # KiCad skips the bracket before "left", so what follows belongs to the footprint and not to its text.
        footprint = b"""(footprint a:b (layer F.Cu) (at 25 15)
          (fp_text user %s (at 0 0) (layer F.SilkS) (effects (justify %s) (gr_rect """
        picture = b"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
        shapes = b"render_cache y 0 (polygon (pts (xy 0 0) (xy 1 0) (xy 1 1))))"
        sources = [board.replace(b"(gr_rect ", footprint % (name, rest), 1) for name, rest in (
            (b"x", b"left)))"),
            (b"image", b"left)))"),
            (b"x", b"(left))) image (at 25 15) (layer F.SilkS) (scale 1) (data %s))" % picture),
            (b"x", b"(left))) embedded_files (file (name x) (type other)))"),
            (b"x", b"(left))) (fp_text user y (at 0 0) (layer F.SilkS) %s)" % shapes),
        )]
        self.assertEqual([job.returncode for job in previews([(source,) for source in sources])], [0, 0, 10, 10, 10])

    def test_words_with_a_bar_are_limited(self):
        from preview import QUOTED_LIMIT, TOKENS, read_layout

        full, over = (b"(kicad_pcb (version 20221018) (a" + b" |" * n + b"))" for n in (QUOTED_LIMIT, QUOTED_LIMIT + 1))
        self.assertEqual(read_layout(full)[0].count(b'"|"'), QUOTED_LIMIT)
        with self.assertRaises(SystemExit) as error:
            read_layout(over)
        self.assertEqual(error.exception.code, TOKENS)

    def test_old_unquoted_text_with_a_bar_opens(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        text = b"(gr_text Red|White (at 25 15) (layer F.SilkS) (effects (font (size 1 1) (thickness 0.1))))"
        source = source.replace(b'(44 "Edge.Cuts" user)', b'(37 "F.SilkS" user) (44 "Edge.Cuts" user)')
        job = preview(source.replace(b"(gr_rect ", text + b" (gr_rect ", 1))
        self.assertEqual(job.returncode, 0, job.stderr)
        self.assertTrue(json.loads(job.stdout)["silk"])

    def test_assets_cannot_hide_from_the_scanner(self):
        from preview import read_layout

        asset = b'(embedded_files (file (name "x.step") (data |AAAA|)))'
        for before, after in (
            (b'\n# "\n', b'\n# "\n'),
            (b"\n \t# (((\n", b""),
            (b"(net 1 ; ", b")"),
            (b'(net 1 a"', b'b")'),
            (b'(net 1 \x0b"', b'\x0b")'),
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
        self.refuses(b"(kicad_pcb\n" + asset + b' #x (net 1 "a")\n)', 10)
        # Without the entry in front, the next word would become the name of its parent.
        for entry in (asset, b"(image)", b'(render_cache "x" 0)', b'(gr_line (layer "User.1"))'):
            for parent in (b"(%s)", b'(%s footprint "a:b" (layer "F.Cu") (at 1 1))', b"(group\n(\n # note\n%s))"):
                self.refuses(b"(kicad_pcb " + parent % entry + b")", 10)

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
        expected = preview(source).stdout
        self.assertEqual(expected.count(b"diode.step"), 1)
        for path in (b"/import.py", b"/etc/passwd", b"file:///import.py", b"kicad-embed://x.step"):
            with self.subTest(path=path):
                job = preview(source.replace(b"diode.step", path))
                name = path.split(b"/")[-1]
                self.assertEqual(json.loads(job.stdout), json.loads(expected.replace(b"diode.step", name)))
                self.assertNotIn(path, job.stdout)

    def test_a_model_name_can_make_a_header_a_socket_without_leaving_the_sandbox(self):
        def header(i, name, hide=""):
            pads = "".join(
                f'(pad "{n + 1}" thru_hole circle (at 0 {2.54 * n}) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))'
                for n in range(2)
            )
            return f"""(footprint "Lab:PinHeader_1x02_P2.54mm_Vertical" (layer "F.Cu") (at {22 + 4 * i} 11.5)
              (fp_text reference "J{i + 20}" (at 0 0) (layer "F.Fab"))
              (fp_rect (start -1.27 -1.27) (end 1.27 3.81) (stroke (width 0.05) (type solid)) (fill none)
                (layer "F.Fab")) {pads}
              (model "/home/someone/{name}" {hide} (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))"""

        parts = (
            header(0, "PinSocket_1x02_P2.54mm_Vertical.step"),
            header(1, "PinSocket_1x03_P2.54mm_Vertical.step"),
            header(2, "PinSocket_1x02_P2.54mm_Vertical.step", "(hide yes)"),
        )
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_text()
        source = source[: source.index(' (footprint "Test:OffsetDiode"')]
        job = preview((source + "".join(parts) + lines(rectangle(18, 8, 18, 10)) + ")").encode())
        self.assertEqual(job.returncode, 0, job.stderr)
        self.assertNotIn(b"someone", job.stdout + job.stderr)
        board = json.loads(job.stdout)
        del board["descriptions"]
        self.assertNotIn("PinSocket", json.dumps(board) + job.stderr.decode())
        kinds = {p["reference"]: p["fit"]["kind"] for p in board["parts"]}
        self.assertEqual(kinds, dict(J20="socket", J21="header", J22="header"))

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
        self.assertEqual(read_layout(small)[0].split(), small.split())
        count = LAYOUT_LIMIT // len(spare[0]) + 1
        large = small[:-1] + spare[0] * count + b")"
        layout, omitted = read_layout(large)
        self.assertEqual(omitted, [])
        expected = b"(kicad_pcb " + layers + b"(footprint " + b" ".join(kept) + b" ) )"
        self.assertEqual(layout.split(), expected.split())
        self.assertNotIn(b"\n ", layout)
        nested = spare[0][:-1] + b'(image (data "AAAA")))'
        layout, omitted = read_layout(large[:-1] + nested + b")")
        self.assertEqual((layout.split(), omitted), (expected.split(), ["images"]))

    def test_part_drawn_only_on_a_cut_user_layer_has_no_case_and_open_pads(self):
        from preview import LAYOUT_LIMIT

        def block(reference, x, layer):
            pads = "".join(
                f'(pad "{n}" thru_hole circle (at {at} 0) (size 1 1) (drill 0.6) (layers "*.Cu" "*.Mask"))'
                for n, at in ((1, -1), (2, 1))
            )
            return f"""(footprint "Lab:TerminalBlock_Zed" (layer "F.Cu") (at {x} 17)
              (fp_text reference "{reference}" (at 0 0) (layer "F.Fab"))
              (fp_rect (start -1.2 -1.5) (end 1.2 1.5) (stroke (width 0.05) (type solid)) (fill none)
                (layer "{layer}")) {pads})"""

        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_text()
        source = source[: source.index(' (footprint "Test:OffsetDiode"')]
        source = source.replace('(44 "Edge.Cuts" user)', '(40 "Dwgs.User" user) (44 "Edge.Cuts" user)')
        source += block("J20", 23, "Dwgs.User") + block("J21", 29, "F.Fab") + lines(rectangle(20, 10, 13, 10))
        note = '(gr_line (start 1 1) (end 2 2) (layer "Dwgs.User"))'
        jobs = previews([(text.encode(),) for text in (source + ")", source + note * (LAYOUT_LIMIT // len(note)) + ")")])
        self.assertEqual([job.returncode for job in jobs], [0, 0], [job.stderr for job in jobs])
        small, large = ({p["reference"]: p for p in json.loads(job.stdout)["parts"]} for job in jobs)
        self.assertEqual(small["J20"]["fit"]["evidence"], "drilled-user")
        self.assertNotIn("fit", large["J20"])
        self.assertEqual(large["J20"]["pads"], small["J20"]["pads"])
        self.assertEqual(large["J21"], small["J21"])
        self.assertEqual(large["J21"]["fit"]["evidence"], "drilled-fab")

    def test_white_space_goes_but_strings_and_lines_stay(self):
        from preview import read_layout

        source = b"""(kicad_pcb
            # note "
            (net  1  "a  \\"  (b)   #c")\t \t(net 2 a"  b"  #d)   \r
            \n\n   (name "x" "y"   z ) )\n"""
        kept = b"""(kicad_pcb\n(net  1  "a  \\"  (b)   #c")\t \t(net 2 a"  b"  #d)   \r\n(name "x" "y"   z ) )"""
        self.assertEqual(read_layout(source), (kept, []))

    def test_white_space_does_not_count_towards_the_layout_limit(self):
        from preview import LAYOUT_LIMIT

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        source = plain.replace(b"(gr_rect ", b"\n\t " * (LAYOUT_LIMIT // 3) + b"(gr_rect ", 1)
        self.assertGreater(len(source), LAYOUT_LIMIT)
        before, after = previews([(plain,), (source,)])
        self.assertEqual(after.returncode, 0, after.stderr)
        self.assertEqual(before.stdout, after.stdout)

    def test_saved_text_shapes_are_left_out_without_changing_the_board(self):
        from preview import read_layout

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        text = b"""(gr_text "HI" (at 25 15) (layer "F.SilkS")
          (effects (font (face "Nowhere Sans") (size 1 1) (thickness 0.1))) %s)"""
        saved = b'(render_cache "HI" 0 (polygon (pts (xy 21 12) (xy 29 12) (xy 29 18) (xy 21 18))))'
        source = plain.replace(b'(44 "Edge.Cuts" user)', b'(37 "F.SilkS" user) (44 "Edge.Cuts" user)')
        without, cached = (source.replace(b"(gr_rect ", text % cache + b" (gr_rect ", 1) for cache in (b"", saved))
        layout, omitted = read_layout(cached)
        self.assertNotIn(b"render_cache", layout)
        self.assertEqual(omitted, ["fonts"])
        before, after = previews([(without,), (cached,)])
        self.assertEqual(after.returncode, 0, after.stderr)
        self.assertEqual(json.loads(after.stdout)["omitted"], ["fonts"])
        self.assertEqual(before.stdout, after.stdout)

    def test_hostile_text_is_refused_before_kicad_reads_it(self):
        from preview import FOOTPRINT_LIMIT, RAW_LIMIT

        size = RAW_LIMIT - 100
        cases = {
            "only white space": (b" " * size, 10),
            "deep nesting": (b"(kicad_pcb" + b"(a" * (size // 2), 18),
            "huge string": (b'(kicad_pcb (net 1 "' + b"A" * size + b'"))', 15),
            "unclosed string": (b'(kicad_pcb (net 1 "' + b"A" * size, 10),
            "unclosed string of escaped quotes": (b'(kicad_pcb (net 1 "' + b'\\"' * (size // 2), 10),
            "many tiny entries": (b"(kicad_pcb " + b"()" * (size // 2) + b")", 19),
            "many tiny footprints": (b"(kicad_pcb " + b"(footprint)" * (size // 11) + b")", 20),
            "old footprints": (b"(kicad_pcb " + b"(module)" * (FOOTPRINT_LIMIT + 1) + b")", 20),
            "nested footprints": (b"(kicad_pcb (a " + b"(footprint)" * (FOOTPRINT_LIMIT + 1) + b"))", 20),
        }
        results = previews([(source,) for source, _ in cases.values()])
        for (name, (_, code)), result in zip(cases.items(), results, strict=True):
            with self.subTest(name):
                self.assertEqual((result.returncode, result.stdout), (code, b""))

    def test_only_an_unreadable_layout_blames_a_newer_kicad(self):
        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes().rstrip()
        header = b"(version 20221018) (generator pcbnew)"
        self.assertIn(header, plain)
        future = b"(from_the_future)"
        cases = [(b"pcbnew", b"98.99", future, 26), (b"pcbnew", b"98.99", b"", 0),
                 (b"pcbnew", b"8.0", future, 10), (b"exporter", b"98.99", future, 10)]
        sources = [plain.replace(header, b'(version 20241229) (generator "%s") (generator_version "%s")' % (generator, version))[:-1] + extra + b")"
                   for generator, version, extra, _ in cases]
        results = previews([(source,) for source in sources])
        self.assertEqual([result.returncode for result in results], [code for *_, code in cases])

    def test_limits_are_the_measured_numbers(self):
        import preview as p

        limits = dict(RAW=32 * 1024**2, LAYOUT=24 * 1024**2, TOKEN=8_000_000, DEPTH=128,
                      FOOTPRINT=2000, PAD=12_000, TRACK=80_000, OUTPUT=32 * 1024**2)
        self.assertEqual({name: getattr(p, name + "_LIMIT") for name in limits}, limits)
        # The importer sets its own limits before it reads the layout.
        start = (tools / "import.py").read_text().split("source = sys.stdin")[0]
        shown = "print([resource.getrlimit(getattr(resource, 'RLIMIT_' + n)) for n in 'CPU AS FSIZE NOFILE CORE'.split()])"
        for mode, processor, memory in (("preview", 50, 2), ("publish", 120, 4)):
            with self.subTest(mode):
                printed = subprocess.check_output([sys.executable, "-c", start + shown, mode], text=True)
                same = [(limit, limit) for limit in (memory * 1024**3, 64 * 1024**2, 256, 0)]
                self.assertEqual(printed.strip(), str([(processor, processor + 1), *same]))

    def test_footprints_are_counted_again_after_loading(self):
        from preview import FOOTPRINT_LIMIT, check_counts

        def board(count):
            return SimpleNamespace(GetFootprints=lambda: [SimpleNamespace(Pads=list)] * count, GetTracks=list)

        check_counts(board(FOOTPRINT_LIMIT))
        with self.assertRaises(SystemExit) as error:
            check_counts(board(FOOTPRINT_LIMIT + 1))
        self.assertEqual(error.exception.code, 20)

    def test_each_count_has_its_own_limit(self):
        from preview import FOOTPRINT_LIMIT, PAD_LIMIT, TRACK_LIMIT

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes().rstrip()
        footprint = b'(footprint "Lab:Dot" (layer "F.Cu") (at 0 0) %s)'
        pad = '(pad "1" smd rect (at {x} {y}) (size 0.02 0.02) (layers "F.Cu"))'
        track = '(segment (start {x} {y}) (end {x} {below}) (width 0.01) (layer "F.Cu") (net 0))'
        via = '(via (at {x} {y}) (size 0.04) (drill 0.02) (layers "F.Cu" "B.Cu") (net 0))'

        def spread(item, count):
            """Keep the items apart, because KiCad needs long for thousands on one spot."""
            places = [(21 + i % 200 * 0.05, 11 + i // 200 * 0.05) for i in range(count)]
            return "".join(item.format(x=round(x, 3), y=round(y, 3), below=round(y + 0.02, 3)) for x, y in places).encode()

        # The plain board has two footprints with three pads.
        cases = [
            (20, FOOTPRINT_LIMIT - 2, lambda count: footprint % b"" * count),
            (21, PAD_LIMIT - 3, lambda count: footprint % spread(pad, count)),
            (22, TRACK_LIMIT, lambda count: spread(track, count)),
            (23, 3000, lambda count: spread(via, count)),
        ]
        sources = [plain[:-1] + build(count) + b")" for _, most, build in cases for count in (most, most + 1)]
        results = iter(previews([(source,) for source in sources]))
        for code, most, _ in cases:
            with self.subTest(code=code, most=most):
                self.assertEqual([next(results).returncode, next(results).returncode], [0, code])

    def test_detail_limits_of_the_finished_preview(self):
        from preview import DEPTH_LIMIT, check_geometry, read_layout

        def board(rings=1, points=4, vias=0, corners=3):
            land = dict(id="a", outline=[[0] * corners])
            face = dict(parts=[dict(footprintId="f", pads=[land])], vias=[0] * vias)
            return dict(outline=[[0] * points] * rings, thickness=1.6, width=10, height=10, back=face, **face)

        for within, beyond, code in (
            (dict(points=10_000), dict(points=10_001), 12),
            (dict(rings=256), dict(rings=257), 12),
            (dict(vias=3000), dict(vias=3001), 23),
            (dict(corners=250_000), dict(corners=250_001), 24),
        ):
            with self.subTest(beyond):
                check_geometry(board(**within))
                with self.assertRaises(SystemExit) as error:
                    check_geometry(board(**beyond))
                self.assertEqual(error.exception.code, code)
        read_layout(b"(kicad_pcb" + b"(a" * (DEPTH_LIMIT - 1) + b")" * DEPTH_LIMIT)

    def test_size_limits(self):
        from preview import LAYOUT_LIMIT, RAW_LIMIT, TOKEN_LIMIT, read_layout

        plain = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes().rstrip()

        def padded(size, before=b' (embedded_files (file (data |', after=b"|))))"):
            return plain[:-1] + before + b"A" * (size - len(plain) + 1 - len(before + after)) + after

        largest = padded(RAW_LIMIT)
        self.assertEqual(len(largest), RAW_LIMIT)
        # KiCad refuses a line of 16 MB, so the text takes two.
        text = b'\n(net 4 "' + b"A" * (LAYOUT_LIMIT // 2) + b'")\n(net 3 "', b'"))'
        jobs = [(largest,), (padded(RAW_LIMIT + 1),)]
        plain = read_layout(plain)[0]
        jobs += [(padded(LAYOUT_LIMIT, *text),), (padded(LAYOUT_LIMIT + 1, *text),)]
        dense = [b"(kicad_pcb" + b"()" * (count // 2 - 1) + b")" for count in (TOKEN_LIMIT, TOKEN_LIMIT + 2)]
        self.assertLess(len(dense[1]), LAYOUT_LIMIT)
        # KiCad itself refuses the empty entries of the first.
        job, *others = previews(jobs + [(source,) for source in dense])
        self.assertEqual(job.returncode, 0, job.stderr)
        self.assertEqual(json.loads(job.stdout)["omitted"], ["files"])
        self.assertEqual([other.returncode for other in others], [17, 0, 15, 10, 19])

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

    def test_a_footprint_that_draws_its_own_mask_opening_keeps_its_contact(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        source = source.replace(b'"B.Cu" "B.Mask"', b'"B.Cu"', 1)
        rest = b'(pad "1" smd rect (at -1 0.5 90)'
        shape = b'(fp_rect (start %s) (end %s) (stroke (width 0.01) (type solid)) (fill solid) (layer "B.Mask"))'
        over, beside = shape % (b"-1.2 0.2", b"-0.8 0.8"), shape % (b"0 0.2", b"0.2 0.8")
        results = previews([(source.replace(rest, drawn + rest, 1),) for drawn in (over, beside)])
        found = []
        for result in results:
            self.assertEqual(result.returncode, 0, result.stderr)
            part = next(p for p in json.loads(result.stdout)["back"]["parts"] if p["reference"] == "D1")
            found.append(({p["number"]: "exposed" in p for p in part["pads"]}, len(part.get("copperOnly", ()))))
        self.assertEqual(found, [({"1": True, "2": False}, 0), ({"2": False}, 1)])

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
        bare = layout.replace(b'"Edge.Cuts"', b'"Dwgs.User"')
        offer, estimate, empty = previews([(bare,), (bare, "estimate-outline"), (b"(kicad_pcb (version 20221018))",)])
        self.assertEqual((offer.returncode, estimate.returncode), (16, 0), estimate.stderr)
        board, plain = json.loads(estimate.stdout), json.loads(preview(layout).stdout)
        self.assertEqual(json.loads(offer.stdout), dict(basis="parts", width=board["width"], height=board["height"]))
        self.assertEqual(board["outlineEstimated"], "parts")
        self.assertEqual([len(ring) for ring in board["outline"]], [4])
        lands = [spot for face in (board, board["back"]) for part in face["parts"] for pad in part["pads"]
                 for ring in pad["outline"] for spot in ring]
        for axis, size in (("x", board["width"]), ("y", board["height"])):
            places = [spot[axis] for spot in lands]
            self.assertTrue(1 <= min(places) and max(places) <= size - 1, (axis, min(places), max(places), size))
        area = b"""(zone (net 1) (net_name "K") (layer "F.Cu") (hatch edge 0.5) (connect_pads (clearance 0.2))
          (min_thickness 0.2) (fill (thermal_gap 0.2) (thermal_bridge_width 0.3))
          (polygon (pts (xy 0 0) (xy 60 0) (xy 60 50) (xy 0 50))))"""
        wide = preview(bare.rstrip()[:-1] + area + b")")
        self.assertEqual(json.loads(wide.stdout), dict(basis="parts", width=62, height=52), wide.stderr)
        keepout = b"""(footprint "a:b" (layer "F.Cu") (at 25 15) (zone (net 0) (net_name "") (layer "F.Cu") (hatch edge 0.5)
          (connect_pads (clearance 0)) (min_thickness 0.2) (fill (thermal_gap 0.2) (thermal_bridge_width 0.3))
          (keepout (tracks not_allowed) (vias not_allowed) (pads allowed) (copperpour not_allowed) (footprints allowed))
          (polygon (pts (xy 0 0) (xy 90 0) (xy 90 80) (xy 0 80)))))"""
        self.assertEqual(preview(bare.rstrip()[:-1] + keepout + b")").stdout, preview(bare).stdout)
        names = [[p["reference"] for p in found["parts"]] for found in (board, plain)]
        self.assertEqual(*names)
        self.assertEqual((empty.returncode, empty.stdout), (11, b""))

    def test_drill_that_leaves_no_laminate(self):
        source = outlined(lines(rectangle(21.8, 11.8, 0.4, 0.4)))
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "board.kicad_pcb").write_bytes(source)
            pack = subprocess.run(["sh", tools / "import.sh", folder, "standalone"], capture_output=True, timeout=30)
        self.assertEqual((pack.returncode, pack.stdout), (1, b""))
        self.assertIn(b"No laminate left after drilling.", pack.stderr)
        result = preview(source)
        self.assertEqual((result.returncode, result.stdout), (11, b""))

    def test_a_directory_search_path_does_not_change_the_script_folder(self):
        source = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        result = subprocess.run(["sh", "tools/import.sh", "-", "preview"], input=source, capture_output=True,
                                timeout=30, cwd=tools.parent, env=os.environ | dict(CDPATH="."))
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_layout(self):
        for source in (b"not a board", b"(kicad_pcb)", b" " * (32 * 1024**2 + 1)):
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

    def test_drill_detail_and_output_limits(self):
        from preview import OUTPUT_LIMIT

        board = outlined(lines(rectangle(0, 0, 300, 200)))

        def drilled(count):
            hole = '(pad "" np_thru_hole circle (at {} {}) (size 0.6 0.6) (drill 0.6) (layers "*.Cu" "*.Mask"))'
            holes = "".join(hole.format(5 + i % 60 * 4, 25 + i // 60 * 4) for i in range(count))
            return board[:-1] + f'(footprint "Lab:Holes" (layer "F.Cu") (at 0 0) {holes})'.encode() + b")"

        def named(length):
            """Spend this many bytes of output on references. J1 shows on both faces and D1 on one."""
            longer = board.replace(b'"J1"', b'"J' + b"1" * (length * 3 // 8) + b'"')
            return longer.replace(b'"D1"', b'"D' + b"1" * (length // 4) + b'"')

        # Each round hole takes 26 points of the 64,000. The slot of the board takes a few more.
        within, beyond, small, large = previews([(source,) for source in (
            drilled(2400), drilled(2500), named(OUTPUT_LIMIT - 40_000), named(OUTPUT_LIMIT))])
        self.assertEqual((within.returncode, beyond.returncode), (0, 14), within.stderr)
        self.assertEqual((small.returncode, large.returncode), (0, 25), small.stderr)

    def test_mount_limit(self):
        layout = (tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()
        line = next(line for line in layout.splitlines() if b'thru_hole oval' in line)
        for count, code in ((300, 0), (301, 14)):
            with self.subTest(count=count):
                result = preview(layout.replace(line, (line[:-1] + b"\n") * count + b")"))
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(bool(result.stdout), code == 0)

    def test_an_open_outline_is_offered_then_estimated_from_its_outer_edge(self):
        gapped, hole = lines(rectangle(*OUTER, (0, 0.036))), lines(rectangle(*CUTOUT))
        curved = [edge("curve", [(20, 13), (20, 11), (21, 10), (23, 10)]), lines([(23, 10), (33, 10), (33, 20), (20, 20), (20, 13.036)])]
        whole, cut = OUTER[2] * OUTER[3], OUTER[2] * OUTER[3] - CUTOUT[2] * CUTOUT[3]
        # The area is that of the board less its cutouts, in square millimetres.
        cases = {
            "gap in the edge": (cut, [gapped, hole]),
            "gap in a cutout": (cut, [lines(rectangle(*OUTER)), lines(rectangle(*CUTOUT, (0, 0.036)))]),
            "gaps in both": (cut, [gapped, lines(rectangle(*CUTOUT, (0, 0.036)))]),
            "thin and thick strokes": (cut, [lines(rectangle(*OUTER, (0, 0.036)), 0.1), hole]),
            "curve": (whole - 1.5, curved),
            "loose line": (cut, [gapped, hole, lines([(24, 17), (26, 18)])]),
            "line across the board": (whole, [lines(rectangle(*OUTER)), lines([(20, 17), (33, 17)])]),
            "cutouts that overlap": (whole - 10, [gapped, hole, lines(rectangle(28, 14, 2, 3))]),
            "cutout that crosses the edge": (whole + 6, [gapped, lines(rectangle(31, 13, 4, 3))]),
            "frame around the board": (17 * 14, [lines(rectangle(18, 8, 17, 14, (0, 0.036))), lines(rectangle(*OUTER))]),
        }
        offers = previews([(outlined(*edges),) for _, edges in cases.values()])
        estimates = previews([(outlined(*edges), "estimate-outline") for _, edges in cases.values()])

        def area(ring):
            return abs(sum(p["x"] * q["y"] - q["x"] * p["y"] for p, q in zip(ring, ring[1:] + ring[:1]))) / 2

        for (name, (expected, _)), offer, estimate in zip(cases.items(), offers, estimates, strict=True):
            with self.subTest(name):
                self.assertEqual((offer.returncode, estimate.returncode), (16, 0), estimate.stderr)
                board = json.loads(estimate.stdout)
                self.assertEqual(board["outlineEstimated"], "edge")
                self.assertEqual(json.loads(offer.stdout), {side: board[side] for side in ("width", "height")} | dict(basis="edge"))
                edge_, *cutouts = sorted(map(area, board["outline"]), reverse=True)
                self.assertAlmostEqual(edge_ - sum(cutouts), expected, delta=0.1)

    def test_asking_for_an_estimate_never_changes_a_closed_outline(self):
        hole = lines(rectangle(*CUTOUT))
        sources = [(tools.parent / "rear-test" / "board.kicad_pcb").read_bytes()]
        sources += [outlined(lines(rectangle(*OUTER, (0, gap))), hole) for gap in (0, 0.009, 0.01)]
        for source, plain, asked in zip(sources, previews([(s,) for s in sources]), previews([(s, "estimate-outline") for s in sources]), strict=True):
            with self.subTest(size=len(source)):
                self.assertEqual(plain.returncode, 0, plain.stderr)
                self.assertEqual(asked.stdout, plain.stdout)

    def test_an_outline_that_encloses_too_little_is_refused_even_when_asked(self):
        hole = lines(rectangle(*CUTOUT))
        cases = {
            "wide gap": [lines(rectangle(*OUTER, (0, 0.5)))],
            "wide gap around a closed cutout": [lines(rectangle(*OUTER, (0, 0.5))), hole],
            "loose lines": [lines([(20, 10), (33, 10)]), lines([(20, 20), (33, 20)])],
            "two boards near each other and a wide stroke": [
                lines(rectangle(20, 10, 13, 10, (0, 0.036))), lines(rectangle(34, 10, 5, 10)), lines([(50, 50), (56, 55)], 2)],
            "too large to show": [lines(rectangle(20, 10, 601, 10, (0, 0.036)))],
            "two boards side by side": [lines(rectangle(*OUTER, (0, 0.036))), lines(rectangle(40, 10, 5, 5))],
            "part beside the board": [lines(rectangle(20, 10, 5, 10, (0, 0.036)))],
        }
        jobs = [(outlined(*edges), *request) for edges in cases.values() for request in ((), ("estimate-outline",))]
        results = iter(previews(jobs))
        for name in cases:
            for request in ("plain", "asked"):
                with self.subTest(name, request=request):
                    result = next(results)
                    self.assertEqual((result.returncode, result.stdout), (11, b""))

    def test_a_large_open_outline_is_answered_quickly(self):
        def traced(count):
            around = [radians(360 * i / count) for i in range(count)]
            ring = [(round(26 + 80 * cos(a), 6), round(15 + 80 * sin(a), 6)) for a in around]
            return outlined(lines([*ring, (ring[0][0], ring[0][1] - 0.011)], 0.1))

        results = previews([(traced(count),) for count in (3000, 9000, 30000)])
        self.assertEqual([r.returncode for r in results], [16, 12, 11])

    def test_only_a_private_preview_takes_the_one_fixed_request(self):
        source = outlined(lines(rectangle(*OUTER, (0, 0.036))))
        for request in ("estimate-outlines", "0.05", "1", "preview"):
            with self.subTest(request):
                result = preview(source, request)
                self.assertEqual((result.returncode, result.stdout), (2, b""))
        pack = tools.parent / "rear-test"
        for mode in ("publish", "standalone", "enriched"):
            with self.subTest(mode):
                result = subprocess.run(["sh", tools / "import.sh", pack, mode, "estimate-outline"], capture_output=True, timeout=30)
                self.assertEqual((result.returncode, result.stdout), (2, b""))

    def test_a_measured_import_estimates_an_outline_only_for_the_bytes_the_owner_named(self):
        source = outlined(lines(rectangle(*OUTER, (0, 0.036))), lines(rectangle(*CUTOUT))) + b"\n"
        named = hashlib.sha256(source).hexdigest()

        def measure(**consent):
            result = subprocess.run(["node", tools / "trial.ts"], input=source, capture_output=True, timeout=60,
                                    cwd=tools.parents[1], env=os.environ | consent)
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)["preview"]

        for consent in ({}, dict(ESTIMATE_OUTLINE_SHA256=""), *(dict(ESTIMATE_OUTLINE_SHA256=hashlib.sha256(other).hexdigest()) for other in (source + b" ", source.strip()))):
            with self.subTest(consent):
                self.assertEqual(measure(**consent), "KiCad cannot close the board outline.")
        self.assertEqual(measure(ESTIMATE_OUTLINE_SHA256=named)["outlineEstimated"], "edge")
