"""Exercise the board choice on made-up answers. Nothing here uses the network."""

import base64
from contextlib import redirect_stdout
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
import curate
import curate_reader as reader
import curate_rules as rules

VALUE = "ab" * 32
MIT = "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software"
CELLS = [(age, size) for age in rules.AGES for size in rules.SIZES]
BYTES = dict(zip(rules.SIZES, (50_000, 2_000_000, 6_000_000), strict=True))


def setUpModule():
    """Keep a broken guard from reaching the real services."""
    unittest.enterModuleContext(patch.dict(os.environ, GH_HOST="offline.invalid"))
    unittest.enterModuleContext(patch.object(curate.urllib.request, "urlopen", side_effect=AssertionError))


def blob_id(raw):
    return hashlib.sha1(b"blob %d\0" % len(raw) + raw).hexdigest()


def file(path, size=20_000, sha="0" * 40):
    return dict(path=path, size=size, sha=sha)


def project(*extra, layout="hw/board.kicad_pcb", size=20_000):
    return [file(layout, size), file("hw/board.kicad_sch"), file("hw/bom.csv"), file("LICENSE"), *extra]


def without(path):
    return [f for f in project() if f["path"] != path]


def reason(files):
    return rules.examine("Some--Maker/Board", files, VALUE)[0]


def entry(number, where=("to 2020", "under 1 MB"), group=None, owner=None):
    created = "2020-12-31" if where[0] == rules.AGES[0] else "2021-01-01"
    group = group or list(rules.GROUPS)[number % 15]
    return dict(name=f"{owner or f'owner{number}'}/board", created=created, bytes=BYTES[where[1]], group=group)


def full_line(each=6):
    return [entry(100 * c + n, where) for c, where in enumerate(CELLS) for n in range(each)]


def scatter(count, seed=1, package="lib:R_0603"):
    points = []
    for n in range(count):
        raw = hashlib.sha256(f"{seed} {n}".encode()).digest()
        points.append(dict(package=package, x=raw[0] + raw[1] / 256, y=raw[2] + raw[3] / 256))
    return points


class SearchTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(curate, "SEARCH_PAUSE", 0))
        self.enterContext(redirect_stdout(io.StringIO()))

    def collect(self, total_of):
        self.asked = []

        def github(path, q, per_page, page):
            first, last = q.rpartition("created:")[2].split("..")
            total = total_of(first, last)
            self.asked.append((first, last, page))
            count = max(min(per_page, total - per_page * (page - 1)), 0)
            items = [dict(full_name=f"a/{first}-{page}-{n}", private=False) for n in range(count)]
            return dict(total_count=total, incomplete_results=False, items=items)

        with patch.object(curate, "github", github):
            return curate.collect(self.folder, "power", "charger", curate.date(2020, 1, 1), curate.date(2020, 12, 31))

    def test_reads_every_page_up_to_the_limit(self):
        (query,) = self.collect(lambda first, last: 1000)
        self.assertEqual([len(query["pages"]), query["total"], query["shown"]], [10, 1000, 1000])
        self.assertIn(" is:public fork:false stars:>=5 ", query["query"])

    def test_splits_a_stretch_that_github_would_cut_short(self):
        queries = self.collect(lambda first, last: 1001 if last > "2020-07-01" and first < "2020-07-01" else 501)
        self.assertEqual([q["shown"] for q in queries], [501, 501])
        self.assertEqual([q["query"][-22:] for q in queries], ["2020-01-01..2020-07-01", "2020-07-02..2020-12-31"])

    def test_refuses_a_day_that_cannot_be_split(self):
        with self.assertRaises(SystemExit):
            self.collect(lambda first, last: 1001)

    def test_goes_on_from_saved_pages(self):
        first = self.collect(lambda first, last: 150)
        self.assertEqual(self.collect(lambda first, last: 1), first)
        self.assertEqual(self.asked, [])

    def test_retries_an_incomplete_answer(self):
        answers = [dict(total_count=0, incomplete_results=flag, items=[]) for flag in (True, False)]
        with patch.object(curate, "github", side_effect=answers) as github:
            curate.ask(self.folder, "q", 1)
        self.assertEqual(github.call_count, 2)

    def test_a_private_repository_stops_the_search_before_anything_is_saved(self):
        items = [dict(full_name="a/open", private=False), dict(full_name="a/secret", private=True)]
        answer = dict(total_count=2, incomplete_results=False, items=items)
        with patch.object(curate, "github", return_value=answer), self.assertRaises(SystemExit):
            curate.ask(self.folder, "q", 1)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_the_round_must_still_be_unknown_and_belong_to_the_time(self):
        after = "2026-12-24T12:00:00+00:00"
        moment = curate.datetime.fromisoformat(after).timestamp()
        number = curate.round_after(moment)
        self.assertGreater(curate.round_time(number), moment)
        self.assertLessEqual(curate.round_time(number - 1), moment)
        for time_text, chosen, clock in (
            (after, number + 1, moment),
            (after, number, curate.round_time(number)),
            (after[:19], number, moment),
        ):
            now = curate.datetime.fromtimestamp(clock, curate.UTC)
            with patch.object(curate, "now", lambda now=now: now), patch.object(curate, "github", side_effect=AssertionError), \
                 self.assertRaises(SystemExit):
                curate.search(self.folder / "new", time_text, chosen, None)
        self.assertFalse((self.folder / "new").exists())


class RoundTest(unittest.TestCase):
    def answers(self, **changes):
        signature = "11" * 48
        good = dict(round=7, signature=signature, randomness=hashlib.sha256(bytes.fromhex(signature)).hexdigest())

        def web(url):
            return good | (changes if "cloudflare" in url else {})

        return patch.object(curate, "web", web)

    def test_accepts_a_value_both_operators_give(self):
        with self.answers():
            value, answers = curate.agreed_round(7)
        self.assertEqual([len(value), len(answers)], [64, 2])

    def test_refuses_a_value_one_operator_does_not_confirm(self):
        another = dict(signature="22" * 48, randomness=hashlib.sha256(b"\x22" * 48).hexdigest())
        for changes in (dict(randomness="00" * 32), dict(signature="22" * 48), dict(round=8), another):
            with self.answers(**changes), self.assertRaises(SystemExit):
                curate.agreed_round(7)

    def test_refuses_a_value_that_is_not_the_hash_of_its_signature(self):
        same = dict(round=7, signature="11" * 48, randomness="00" * 32)
        with patch.object(curate, "web", lambda url: same), self.assertRaises(SystemExit):
            curate.agreed_round(7)

    def test_refuses_another_round(self):
        with self.answers(round=7), self.assertRaises(SystemExit):
            curate.agreed_round(8)

    def test_needs_every_operator(self):
        def web(url):
            if "cloudflare" in url:
                raise OSError
            return {}

        with patch.object(curate, "web", web), self.assertRaises(SystemExit):
            curate.agreed_round(7)


class OrderTest(unittest.TestCase):
    def test_orders_by_value_and_lowercase_name(self):
        item = dict(created_at="2020-05-05T00:00:00Z", fork=False)
        hits = [("power", item | dict(full_name=name)) for name in ("B/one", "a/Two", "c/three")]
        hits.append(("radio", item | dict(full_name="b/ONE")))
        order = rules.frame(hits, VALUE)
        expected = sorted(("b/one", "a/two", "c/three"), key=lambda n: hashlib.sha256((VALUE + n).encode()).hexdigest())
        self.assertEqual([e["name"].lower() for e in order], expected)
        (one,) = [e for e in order if e["name"] == "B/one"]
        self.assertEqual(one["groups"], ["power", "radio"])
        self.assertEqual(one["group"], min(one["groups"], key=lambda g: rules.ticket(VALUE, "b/one", g)))
        self.assertNotEqual([e["name"] for e in rules.frame(hits, "cd" * 32)], [e["name"] for e in order])

    def test_refuses_names_that_could_steer_a_request(self):
        for name in ("a/b/c", "../x", "a/b?c=d", "{owner}/{repo}", "a/b\n"):
            with self.assertRaises(ValueError):
                rules.frame([("power", dict(full_name=name, created_at="2020", fork=False))], VALUE)


class FilterTest(unittest.TestCase):
    def test_each_requirement(self):
        self.assertIsNone(reason(project()))
        cases = {
            "no layout": without("hw/board.kicad_pcb"),
            "layout under 20 kB": project(size=19_999),
            "layout over 32 MiB": project(size=32 * 1024**2 + 1),
            "no schematic": without("hw/board.kicad_sch"),
            "no parts list": without("hw/bom.csv"),
            "no licence file": without("LICENSE"),
        }
        for expected, files in cases.items():
            self.assertEqual(reason(files), expected)

    def test_leaves_out_copies_that_are_not_the_board(self):
        for path in ("hw/_autosave-board", "backups/board", "hw/board-bak", "Panel/board", "hw/template", "tutorial/b", ".history/b"):
            self.assertEqual(
                reason(project(layout=path + ".kicad_pcb")), "only backups, panels, templates or tutorials", path
            )
        self.assertIsNone(reason(project(layout="hw/bakery.kicad_pcb")))

    def test_the_draw_picks_one_of_several_layouts(self):
        layouts = [f"hw/b{n}.kicad_pcb" for n in range(9)]
        files = [*without("hw/board.kicad_pcb"), *(file(path) for path in layouts)]
        lowest = min(layouts, key=lambda path: hashlib.sha256(f"{VALUE}some--maker/board/{path}".encode()).hexdigest())
        self.assertEqual(rules.examine("Some--Maker/Board", files, VALUE)[1]["path"], lowest)

    def test_names_that_are_parts_lists(self):
        for name in ("bom.csv", "Board-BOM.xlsx", "ibom.html", "cpl_top.csv", "parts list.txt", "bill_of_materials.md"):
            self.assertIsNone(reason([*without("hw/bom.csv"), file("hw/" + name)]), name)
        for name in ("bom.ini", "Assembly.kicad_mod", "bomb.csv", "assembly.jpg", "bom.csv/readme.md"):
            self.assertEqual(reason([*without("hw/bom.csv"), file("hw/" + name)]), "no parts list", name)

    def test_a_parts_list_of_another_board_does_not_count(self):
        files = [file("a/a.kicad_pcb"), file("a/a.sch"), file("b/small.kicad_pcb", 100), file("LICENSE")]
        self.assertEqual(reason([*files, file("b/bom.csv")]), "no parts list")
        self.assertIsNone(reason([*files, file("a/out/bom.csv")]))
        self.assertIsNone(reason([*files, file("docs/bom.csv")]))

    def test_the_licence_lies_at_or_above_the_layout(self):
        self.assertIsNone(reason([*without("LICENSE"), file("hw/COPYING.txt")]))
        for path in ("firmware/LICENSE", "hw/lib/LICENSE", "license.png"):
            self.assertEqual(reason([*without("LICENSE"), file(path)]), "no licence file")


class LicenceTest(unittest.TestCase):
    def test_open_licences(self):
        texts = {
            "MIT": MIT,
            "BSD": "Redistribution and use in source and binary\nforms, with or without modification",
            "Apache-2.0": "   Apache License\n   Version 2.0, January 2004",
            "GPL-3.0": "GNU GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007 ... occasionally and noncommercially",
            "CERN-OHL-1.2": "CERN Open Hardware Licence v1.2",
            "CERN-OHL-S-2.0": "CERN Open Hardware Licence Version 2 - Strongly Reciprocal",
            "TAPR": "The TAPR Open Hardware License",
            "CC0": "CC0 1.0 Universal",
            "CC-BY-4.0": "Attribution 4.0 International",
            "CC-BY-SA-4.0": "Creative Commons Attribution-ShareAlike 4.0 International",
            "Solderpad": "Solderpad Hardware License v0.51",
        }
        for name, text in texts.items():
            self.assertEqual(rules.licence(text), name)

    def test_the_gpl_may_mention_its_relatives(self):
        text = "GNU GENERAL PUBLIC LICENSE Version 3 ... use the GNU Lesser General Public License instead of this License"
        self.assertEqual(rules.licence(text), "GPL-3.0")

    def test_other_terms(self):
        for text in (
            "",
            "All rights reserved.",
            "Attribution-NonCommercial-ShareAlike 4.0 International",
            "Attribution-NoDerivatives 4.0 International",
            "CC BY-NC 4.0. " + MIT,
            MIT + "\n“Commons Clause” License Condition v1.0",
            MIT + "\nHardware is for non commercial use only",
            "GNU AFFERO GENERAL PUBLIC LICENSE Version 3",
            "GNU LESSER GENERAL PUBLIC LICENSE Version 3",
            "GNU Lesser General Public License Version 3 ... GNU GENERAL PUBLIC LICENSE Version 3, 29 June 2007",
            "GNU GENERAL PUBLIC LICENSE Version 2 ... GNU Library General Public License, version 2",
        ):
            self.assertIsNone(rules.licence(text), text)


class RelativeTest(unittest.TestCase):
    def share(self, kept, total=20, move=lambda x, y: (x, y)):
        board = scatter(total)
        copied = [f | dict(zip("xy", move(f["x"], f["y"]), strict=True)) for f in board[:kept]]
        other = [*copied, *scatter(30, seed=2)]
        return rules.likeness(rules.places(board), rules.places(other))

    def test_finds_shared_places_after_a_shift_or_a_turn(self):
        for move in (lambda x, y: (x + 31.37, y - 8.11), lambda x, y: (-y + 5, x), lambda x, y: (-x, -y + 0.04)):
            self.assertAlmostEqual(self.share(20, move=move), 1)

    def test_thirty_percent_is_the_limit(self):
        for kept, expected in ((6, "old"), (5, None)):
            known = dict(new=rules.places(scatter(20)))
            far = [f | dict(package=f"only-{n}") for n, f in enumerate(scatter(30, seed=2))]
            known["old"] = rules.places([*scatter(20)[:kept], *far])
            self.assertEqual(rules.relative("new", ["old"], known, {}), expected)

    def test_the_package_counts_and_its_library_does_not(self):
        board = rules.places(scatter(20))
        self.assertAlmostEqual(rules.likeness(board, rules.places(scatter(20, package="mine:r_0603"))), 1)
        self.assertEqual(rules.likeness(board, rules.places(scatter(20, package="lib:C_0603"))), 0)

    def test_each_footprint_is_matched_once(self):
        board = [("r", 0, 0), ("r", 0, 0), ("r", 0, 0), ("r", 0, 0), ("r", 9, 0), ("r", 9, 0)]
        self.assertAlmostEqual(rules.likeness(board, [("r", 0, 0), ("r", 9, 0)]), 2 / 6)

    def test_a_late_package_counts_as_much_as_an_early_one(self):
        shared = scatter(400, seed=3)
        early = [f | dict(x=f["x"] + 1000 + 7 * n) for n, f in enumerate(scatter(400, seed=4))]
        moved = [f | dict(x=f["x"] + 3) for f in shared]
        self.assertAlmostEqual(rules.likeness(rules.places([*early, *shared]), rules.places(moved)), 0.5)

    def test_one_shared_footprint_shows_nothing(self):
        self.assertEqual(rules.likeness([("r", 0, 0), ("r", 9, 0), ("c", 1, 1)], [("r", 0, 0), ("r", 50, 7)]), 0)


class ChoiceTest(unittest.TestCase):
    def choose(self, entries, kept=None, **facts):
        result = rules.choose(entries, facts, kept)
        line = {e["name"]: e for e in entries}
        return result | dict(cells=rules.Counter(rules.cell(line[name]) for name in result["picks"]))

    def test_five_boards_in_each_of_six_cells(self):
        result = self.choose(full_line())
        self.assertEqual(result["cells"], dict.fromkeys(CELLS, 5))
        self.assertEqual(list(result["picks"].values()), rules.SLOTS)
        self.assertEqual(rules.Counter(result["outcome"].values()), {"cell full": 6})
        self.assertNotIn("owner5/board", result["picks"])

    def test_cell_limits(self):
        ends = [(999_999, 0), (1_000_000, 1), (5_000_000, 1), (5_000_001, 2)]
        for size, index in ends:
            self.assertEqual(rules.cell(dict(bytes=size, created="2020-12-31")), ("to 2020", rules.SIZES[index]))
        self.assertEqual(rules.cell(dict(bytes=1, created="2021-01-01"))[0], "from 2021")

    def test_four_boards_from_one_group(self):
        line = [entry(n, group="power") for n in range(5)]
        result = self.choose(line)
        self.assertEqual([len(result["picks"]), result["outcome"]], [4, {"owner4/board": "subject group full"}])

    def test_one_board_per_owner(self):
        line = [entry(0, owner="Same"), entry(1, owner="same") | dict(name="SAME/other")]
        self.assertEqual(self.choose(line)["outcome"], {"SAME/other": "owner already chosen"})

    def test_a_dry_cell_takes_the_next_smaller_size_of_its_age(self):
        dry = ("to 2020", "over 5 MB")
        line = [e for e in full_line(8) if rules.cell(e) != dry] + [entry(900, dry)]
        result = self.choose(line)
        self.assertEqual(result["missing"], 0)
        counts = result["cells"]
        self.assertEqual([counts[dry], counts["to 2020", "1 to 5 MB"], counts["to 2020", "under 1 MB"]], [1, 8, 6])
        self.assertEqual(sum(counts[c] for c in CELLS[3:]), 15)

    def test_reports_a_line_that_is_too_short(self):
        self.assertEqual(self.choose(full_line(4))["missing"], 6)

    def test_a_text_reason_lets_the_next_board_in(self):
        result = self.choose(full_line(), texts={"owner0/board": dict(reason="never built")})
        self.assertEqual(result["outcome"]["owner0/board"], "text: never built")
        self.assertIn("owner5/board", result["picks"])

    def test_relatives_of_old_and_chosen_boards_leave(self):
        places = {seed: rules.places(scatter(20, seed)) for seed in (1, 2)}
        line = [entry(n) for n in range(4)]
        known = {"old": places[1], "owner0/board": places[1], "owner1/board": places[2], "owner2/board": places[2]}
        result = self.choose(line, known=known, retired=["old"])
        self.assertEqual(list(result["picks"]), ["owner1/board", "owner3/board"])
        self.assertEqual(set(result["outcome"].values()), {"relative of another board"})

    def test_an_unreadable_layout_leaves(self):
        self.assertEqual(self.choose([entry(0)], unread={"owner0/board": "layout unreadable"})["outcome"],
                         {"owner0/board": "layout unreadable"})

    def test_a_vanished_board_lets_the_next_one_in(self):
        result = self.choose(full_line(), gone={"owner0/board": "2026-12-24"})
        self.assertEqual(result["outcome"]["owner0/board"], "gone")
        self.assertIn("owner5/board", result["picks"])

    def test_a_withdrawn_board_changes_only_its_own_slot(self):
        line = full_line()
        before = self.choose(line)["picks"]
        kept = {name: slot for name, slot in before.items() if name != "owner1/board"}
        after = self.choose(line, kept, withdrawn={"owner1/board": rules.WITHDRAWAL})
        self.assertEqual(before["owner1/board"], "second-02")
        self.assertEqual(after["picks"], kept | {"owner5/board": "second-02"})
        self.assertEqual(after["outcome"]["owner1/board"], "withdrawn: " + rules.WITHDRAWAL)

    def test_a_replacement_is_judged_in_the_order_of_the_slots(self):
        small, large = scatter(10), [*scatter(10), *scatter(90, seed=5, package="lib:C_0603")]
        line = [entry(n) for n in range(3)]
        for new, later, joins in ((small, large, False), (large, small, False), (small, scatter(10, seed=6), True)):
            known = {"owner1/board": rules.places(later), "owner2/board": rules.places(new)}
            result = self.choose(line, {"owner1/board": "second-02"}, known=known, withdrawn=["owner0/board"])
            self.assertEqual(result["picks"].get("owner2/board"), "second-01" if joins else None)


class GitHub:
    """Serve made-up repositories in the shape of GitHub's answers."""

    def __init__(self):
        self.blobs, self.repositories, self.asked, self.until = {}, {}, [], set()

    def add(self, name, created, layout, notice=MIT):
        files = {"b.kicad_pcb": layout, "b.kicad_sch": b"s", "bom.csv": b"R1", "LICENSE": notice.encode()}
        files["README.md"] = b"A board\x1b[31m ![x](y)<img src=z>"
        self.repositories[name] = dict(created=created, files=files)
        self.blobs |= {blob_id(raw): raw for raw in files.values()}

    def search(self, query, page):
        first, last = query.rpartition("created:")[2].split("..")
        items = [
            dict(full_name=name, created_at=r["created"] + "T00:00:00Z", fork=False, private=False)
            for name, r in self.repositories.items()
            if first <= r["created"] <= last and query.startswith("kicad charger ")
        ]
        return dict(total_count=len(items), incomplete_results=False, items=items)

    def __call__(self, path, limit=0, **query):
        self.asked.append(path)
        if path == "search/repositories":
            return self.search(query["q"], query["page"])
        name = "/".join(path.split("/")[1:3])
        if name not in self.repositories:
            raise curate.Gone
        if "/git/blobs/" in path:
            if path.rpartition("/")[2] not in self.blobs:
                raise curate.Gone
            return dict(content=base64.encodebytes(self.blobs[path.rpartition("/")[2]]).decode())
        if "/git/trees/" in path:
            nodes = [
                dict(path=p, size=max(len(raw), 1), sha=blob_id(raw), type="blob", mode="100644")
                for p, raw in self.repositories[name]["files"].items()
            ]
            nodes.append(dict(path="bom2.csv", size=1, sha="0" * 40, type="blob", mode="120000"))
            return dict(sha="c" * 40, truncated=False, tree=nodes)
        if path.endswith("/commits"):
            self.until.add(query["until"])
            if self.repositories[name]["created"] > "2020":
                return []
            tree, committer = dict(sha="d" * 40), dict(date="2019-04-01T00:00:00Z")
            return [dict(sha="c" * 40, commit=dict(tree=tree, committer=committer))]
        raise AssertionError(path)


def made_up_layout(seed):
    parts = "".join(
        f'(footprint "Lab:P{seed}" (layer "F.Cu") (at {f["x"]} {f["y"]}) (property "Reference" "R{n}"))'
        for n, f in enumerate(scatter(20, seed))
    )
    return f'(kicad_pcb (version 20240108) {parts} (gr_text "{"x" * 20_000}"))'.encode()


class StepsTest(unittest.TestCase):
    """Run every step in turn on made-up repositories."""

    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory())) / "trial"
        self.github = GitHub()
        for n in range(4):
            self.github.add(f"maker{n}/board", "2019-03-03", made_up_layout(n))
        self.github.add("closed/board", "2019-03-03", made_up_layout(8), "All rights reserved")
        self.github.add("named/board", "2019-03-03", made_up_layout(9))
        self.github.add("later/board", "2020-03-03", made_up_layout(10))
        self.old = dict(layouts={}, repositories={"named/board"}, fixed={"old": "2" * 64})
        self.after = "2026-12-24T12:00:00+00:00"
        self.round = curate.round_after(curate.datetime.fromisoformat(self.after).timestamp())
        self.clock = curate.round_time(self.round) - 3600
        signature = "11" * 48
        answer = dict(round=self.round, signature=signature, randomness=curate.digest(bytes.fromhex(signature)))
        for name, value in dict(
            github=self.github,
            web=lambda url: answer,
            now=lambda: curate.datetime.fromtimestamp(self.clock, curate.UTC),
            exclusions=lambda listed: (listed, {"named"}),
            tracked=lambda: {"README.md": "1" * 64},
            old_boards=lambda retired, practice: self.old,
            old_places=lambda old, plan: {"old": rules.places(scatter(20, 0, "Lab:P0"))},
            SEARCH_PAUSE=0,
        ).items():
            self.enterContext(patch.object(curate, name, value))
        for name, value in dict(PER_CELL=1, SIZES=("under 1 MB",) * 3, AGES=("to 2020",) * 2).items():
            self.enterContext(patch.object(rules, name, value))
        self.printed = self.enterContext(redirect_stdout(io.StringIO()))

    def run_step(self, step, *more):
        old = ["--retired", "unused", "--practice", "unused"] if step in ("search", "choose", "layouts") else []
        curate.main([step, str(self.folder), *more, *old])

    def search(self):
        self.run_step("search", "--after", self.after, "--round", str(self.round))

    def read(self, name):
        return json.loads((self.folder / name).read_text())

    def write(self, name, value):
        (self.folder / name).write_text(json.dumps(value))

    def refuses(self, step, message):
        with self.assertRaisesRegex(SystemExit, message):
            self.run_step(step)

    def to_line(self):
        self.search()
        self.clock += 7200
        self.run_step("draw")
        self.run_step("screen")

    def read_waiting(self):
        """Fetch the texts that wait, and write a verdict on each."""
        self.run_step("choose")
        names = self.read("waiting.json")["texts"]
        self.run_step("texts")
        verdict = dict(by="reader", reason=None, why="A photo shows it")
        path = self.folder / "texts.json"
        self.write("texts.json", (json.loads(path.read_text()) if path.exists() else {}) | dict.fromkeys(names, verdict))
        return names

    def freeze(self):
        """Take the steps in turn until a new selection is saved, and return it."""
        before = len(curate.numbered(self.folder, "selection"))
        for _ in range(20):
            self.run_step("choose")
            if len(curate.numbered(self.folder, "selection")) > before:
                return self.read(f"selection-{before + 1}.json")
            if self.read("waiting.json")["texts"]:
                self.read_waiting()
            else:
                self.run_step("layouts")
        self.fail("The steps never end")

    def test_the_plan_holds_all_that_could_steer_the_choice(self):
        self.search()
        plan = self.read("plan.json")
        self.assertEqual([plan["excluded"], plan["excludedOwners"]], [["named/board"], ["named"]])
        self.assertEqual([plan["old"], plan["tracked"]], [self.old["fixed"], {"README.md": "1" * 64}])
        modules = {"blind_inputs.py", "curate.py", "curate_reader.py", "curate_rules.py", "trial_rules.py"}
        modules.add("inventory.py")
        self.assertLessEqual(modules, plan["tools"].keys())
        self.old = self.old | dict(fixed={"old": "3" * 64})
        with self.assertRaisesRegex(SystemExit, "another old"):
            self.search()

    def test_search_prints_the_text_to_post_before_it_asks_github(self):
        with patch.object(curate, "github", side_effect=SystemExit), self.assertRaises(SystemExit):
            self.search()
        printed = self.printed.getvalue()
        for part in (curate.link(self.folder / "plan.json"), f"round {self.round}", "2026-12-24T12:00", "void only if"):
            self.assertIn(part, printed.partition("Post this text")[2])
        self.search()
        last = self.printed.getvalue().rpartition("Post this text")[2]
        for name in ("plan.json", "search.json"):
            self.assertIn(curate.link(self.folder / name), last)

    def test_every_step_stops_on_a_changed_tool_or_record(self):
        self.to_line()
        self.read_waiting()
        self.run_step("layouts")
        with patch.object(curate, "tools", lambda: {"blind_inputs.py": "0" * 64}):
            for step in ("draw", "screen", "choose", "texts", "layouts"):
                self.refuses(step, "tool differs")
        for name in ("plan.json", "search.json", "draw.json", "line.json"):
            path = self.folder / name
            raw = path.read_bytes()
            path.write_bytes(raw + b" ")
            for step in ("draw", "screen", "choose", "texts", "layouts"):
                self.refuses(step, name + " differs")
            path.write_bytes(raw)

    def test_the_line_pins_every_survivor_before_any_layout_is_read(self):
        self.to_line()
        line = self.read("line.json")
        self.assertEqual({e["name"] for e in line["entries"]}, {f"maker{n}/board" for n in range(4)})
        self.assertEqual(
            line["rejected"],
            {
                "closed/board": "licence not on the list",
                "named/board": "excluded repository",
                "later/board": "no commit before the round",
            },
        )
        entry = next(e for e in line["entries"] if e["name"] == "maker1/board")
        layout = made_up_layout(1)
        self.assertEqual([entry["blob"], entry["commit"], entry["licence"]], [blob_id(layout), "c" * 40, "MIT"])
        self.assertEqual(entry["partsLists"], ["bom.csv"])
        self.assertFalse([p for p in self.github.asked if entry["blob"] in p or "named/" in p])

    def test_the_pin_is_the_last_commit_before_the_round(self):
        self.to_line()
        last = curate.datetime.fromtimestamp(curate.round_time(self.round) - 1, curate.UTC)
        self.assertEqual(self.github.until, {last.strftime("%Y-%m-%dT%H:%M:%SZ")})
        self.assertEqual(len([p for p in self.github.asked if p == "repos/maker1/board/commits"]), 1)

    def test_texts_come_before_layouts_and_both_before_the_freeze(self):
        self.to_line()
        self.run_step("choose")
        self.refuses("layouts", "Read the waiting texts first")
        selection = self.freeze()
        self.assertEqual([board["slot"] for board in selection["boards"]], ["second-01"])
        self.assertNotEqual(selection["boards"][0]["name"], "maker0/board")
        self.assertEqual(len(selection["rejected"]) + 1, 7)
        self.assertIn(selection["texts"], [curate.link(path) for path in curate.numbered(self.folder, "texts")])
        self.refuses("choose", "already frozen")
        for path in (self.folder / "reading").iterdir():
            self.assertNotIn("\x1b", path.read_text())
            self.assertIn("![x](y)<img src=z>", path.read_text())

    def test_a_verdict_cannot_change_once_a_layout_is_read(self):
        self.to_line()
        (name, *_) = self.read_waiting()
        fetched = []

        def fetch(*blob):
            fetched.append(len(curate.numbered(self.folder, "texts")))
            return made_up_layout(1)

        with patch.object(curate, "blob", fetch):
            self.run_step("layouts")
        self.assertEqual(fetched, [1])
        texts = self.read("texts.json")
        for changed in ({}, {name: texts[name] | dict(reason="never built")}):
            self.write("texts.json", changed)
            self.refuses("choose", "texts.json may only gain")

    def test_vanished_repositories_layouts_and_licences_let_the_next_one_in(self):
        whole = dict(self.github.repositories)
        fetch = curate.pin

        def pin(name, *rest):
            if name == "maker0/board":
                self.github.repositories.pop(name)
            if name == "closed/board":
                self.github.blobs.pop(blob_id(b"All rights reserved"))
            return fetch(name, *rest)

        with patch.object(curate, "pin", pin):
            self.to_line()
        self.assertEqual(whole.keys() - self.github.repositories.keys(), {"maker0/board"})
        rejected = self.read("line.json")["rejected"]
        self.assertEqual([rejected["maker0/board"], rejected["closed/board"]], ["gone", "gone"])
        self.run_step("choose")
        (first,) = self.read("waiting.json")["texts"]
        self.github.repositories.pop(first)
        self.run_step("texts")
        (second,) = self.read_waiting()
        self.assertNotEqual(second, first)
        self.github.blobs.pop(blob_id(self.github.repositories[second]["files"]["b.kicad_pcb"]))
        self.run_step("layouts")
        selection = self.freeze()
        self.assertEqual([selection["rejected"][first], selection["rejected"][second]], ["gone", "gone"])
        self.assertEqual(selection["gone"].keys(), {first, second})
        self.write("gone.json", {first: selection["gone"][first]})
        self.refuses("choose", "gone.json may only gain")

    def test_only_the_evidence_limit_withdraws_a_board_and_for_good(self):
        self.to_line()
        first = self.freeze()["boards"][0]["name"]
        self.write("withdrawn.json", {first: "too hard to import"})
        self.refuses("choose", "The only reason")
        self.write("withdrawn.json", {"maker0/board": rules.WITHDRAWAL})
        self.refuses("choose", "Only a frozen board")
        self.write("withdrawn.json", {first: rules.WITHDRAWAL})
        second = self.freeze()
        self.assertEqual([(b["slot"], b["name"] == first) for b in second["boards"]], [("second-01", False)])
        self.assertEqual(second["previous"], curate.link(self.folder / "selection-1.json"))
        self.write("withdrawn.json", {})
        self.refuses("choose", "withdrawn.json may only gain")
        self.write("selection-1.json", self.read("selection-1.json") | dict(frozen="earlier"))
        self.refuses("choose", "selection-2.json does not follow")

    def test_a_later_selection_needs_the_same_line_and_the_same_earlier_records(self):
        self.to_line()
        self.freeze()
        for name, message in (("texts-1.json", "texts that changed|does not follow"), ("selection-1.json", "line.json differs")):
            path = self.folder / name
            raw = path.read_text()
            self.write(name, json.loads(raw) | (dict(line="0" * 64) if name.startswith("sel") else dict(note="x")))
            self.refuses("choose", message)
            path.write_text(raw)

    def test_a_changed_page_stops_the_next_step(self):
        self.search()
        self.refuses("draw", "not out yet")
        self.clock += 7200
        self.run_step("draw")
        page = next(p for p in (self.folder / "pages").iterdir())
        page.write_bytes(gzip.compress(b'{"items": []}'))
        self.refuses("screen", "search page changed")

    def test_a_record_is_never_overwritten(self):
        self.to_line()
        with self.assertRaises(FileExistsError):
            self.run_step("draw")

    def test_a_record_appears_whole_or_not_at_all(self):
        self.folder.mkdir()
        path = self.folder / "x.json"
        with patch.object(curate.os, "fsync", side_effect=OSError), self.assertRaises(OSError):
            curate.save(path, 1)
        self.assertFalse(path.exists())
        curate.save(path, 1)
        with self.assertRaises(FileExistsError):
            curate.save(path, 2)
        self.assertEqual(path.read_text(), "1\n")

    def test_a_note_that_a_board_is_gone_is_checked_before_the_freeze(self):
        self.to_line()
        self.run_step("choose")
        (first,) = self.read("waiting.json")["texts"]
        self.write("gone.json", {first: "by hand"})
        with self.assertRaisesRegex(SystemExit, first + " is still on GitHub"):
            self.freeze()
        self.assertEqual(curate.numbered(self.folder, "selection"), [])
        self.write("gone.json", {"made--up/other": "by hand"})
        with self.assertRaisesRegex(SystemExit, "not in line"):
            self.freeze()
        (self.folder / "gone.json").unlink()
        self.assertNotEqual(self.freeze()["rejected"].get(first), "gone")

    def test_a_large_readme_does_not_hide_the_licence(self):
        for repository in self.github.repositories.values():
            repository["files"]["README.md"] = b"r" * 5000
            self.github.blobs[blob_id(b"r" * 5000)] = b"r" * 5000
        self.to_line()
        with patch.object(curate, "TEXT_LIMIT", 4000):
            self.read_waiting()
        (path,) = (self.folder / "reading").iterdir()
        self.assertRegex(path.read_text(), r"(?s)README.*too large to show.*LICENSE.*Permission is hereby granted")

    def test_a_relative_of_an_earlier_board_never_gets_a_slot(self):
        self.to_line()
        (first,) = self.read_waiting()
        entry = next(e for e in self.read("line.json")["entries"] if e["name"] == first)
        self.run_step("layouts")
        places, _ = curate.new_places(curate.layout_file(self.folder, entry), entry["blob"])
        with patch.object(curate, "old_places", lambda old, plan: {"practice-p01": places}):
            selection = self.freeze()
        self.assertEqual(selection["rejected"][first], "relative of another board")

    def test_a_heavy_board_stays_out_of_later_selections(self):
        self.to_line()
        self.read_waiting()
        self.run_step("layouts")
        (heavy,) = {e["name"] for e in self.read("line.json")["entries"] if curate.layout_file(self.folder, e).exists()}
        real = reader.attempt

        def attempt(raw):
            if curate.digest(raw) == curate.digest(self.github.repositories[heavy]["files"]["b.kicad_pcb"]):
                raise reader.Heavy
            return real(raw)

        with patch.object(reader, "attempt", attempt):
            first = self.freeze()
        self.assertEqual([first["heavy"], first["rejected"][heavy]], [[heavy], "too heavy to read"])
        self.write("withdrawn.json", {first["boards"][0]["name"]: rules.WITHDRAWAL})
        second = self.freeze()
        self.assertEqual([second["heavy"], second["rejected"][heavy]], [[heavy], "too heavy to read"])

    def test_only_the_three_text_reasons_count(self):
        self.to_line()
        for text in (dict(by="r", reason="outside its category", why="x"), dict(by="r", reason=None, why=" ")):
            self.write("texts.json", {"maker1/board": text})
            self.refuses("choose", "needs an allowed reason")


class UntrustedTest(unittest.TestCase):
    def test_a_file_must_match_its_blob_id_and_size(self):
        raw = b"layout"
        answer = dict(content=base64.encodebytes(raw).decode())
        with patch.object(curate, "github", return_value=answer):
            self.assertEqual(curate.blob("a/b", blob_id(raw), 6), raw)
            for sha, limit in ((blob_id(b"other"), 6), (blob_id(raw), 5), ("../../x", 6)):
                with self.assertRaises(ValueError):
                    curate.blob("a/b", sha, limit)

    def client(self, script):
        """Stand in for GitHub's client with a small shell script."""
        popen = curate.subprocess.Popen
        return patch.object(curate.subprocess, "Popen", lambda command, **options: popen(["sh", "-c", script], **options))

    def test_an_answer_over_the_limit_is_cut_off(self):
        with self.client("yes"), self.assertRaises(ValueError):
            curate.github("repos/a/b", limit=1000)

    def test_a_passing_fault_is_tried_again_and_never_rejects(self):
        with patch.object(curate, "WAIT", 0), patch.object(curate, "RETRIES", 2):
            with self.client("echo 'gh: API rate limit exceeded (HTTP 403)' >&2; exit 1"), self.assertRaises(SystemExit):
                curate.github("repos/a/b")
            with self.client("echo 'gh: Not Found (HTTP 404)' >&2; exit 1"), self.assertRaises(curate.Gone):
                curate.github("repos/a/b")

    def test_only_control_characters_leave_a_text(self):
        raw = "a\x1b[31m\r\n\tb\u202ec\x07 <img src=x> ![y](z) \u00e9".encode() + b"\xff"
        self.assertEqual(curate.plain(raw), "a[31m\n\tbc <img src=x> ![y](z) \u00e9\ufffd")

    def read(self, raw, sha=None):
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "x.kicad_pcb.gz"
        path.write_bytes(gzip.compress(raw))
        return curate.new_places(path, sha or blob_id(raw))

    def stand_in(self, program):
        """Let another program take the inventory's place in the sandbox."""
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (folder / "curate_reader.py").write_bytes(Path(reader.__file__).read_bytes())
        (folder / "inventory.py").write_text("import json, os, resource, sys\n" + program)
        return patch.object(reader, "__file__", str(folder / "curate_reader.py"))

    def test_the_inventory_s_exit_code_decides(self):
        self.assertEqual(len(self.read(made_up_layout(1))[0]), 20)
        with self.stand_in("print('x' * 5000, file=sys.stderr); sys.exit(3)"):
            self.assertEqual(self.read(b"x"), (None, "layout unreadable"))
        for program in ("sys.exit(1)", "sys.exit('ValueError: x')", "os.kill(os.getpid(), 9)", "os.abort()", "sys.exit(2)"):
            with self.stand_in(program), self.assertRaisesRegex(SystemExit, "broke down"):
                self.read(b"x")

    def test_a_place_that_cannot_be_calculated_with_is_refused(self):
        for place, expected in (("1", None), ("float('nan')", "layout unreadable"), ("float('inf')", "layout unreadable"),
                                ("1e300", "layout unreadable")):
            with self.stand_in(f"print(json.dumps([dict(package='a', x=1, y={place})]))"):
                self.assertEqual(self.read(b"x")[1], expected, place)

    def test_only_the_layout_that_the_line_names_is_read(self):
        with self.assertRaisesRegex(SystemExit, "not the layout"):
            self.read(made_up_layout(1), blob_id(b"another"))

    def test_a_layout_that_hits_a_limit_twice_is_too_heavy(self):
        with self.stand_in("resource.setrlimit(resource.RLIMIT_AS, (1 << 28, 1 << 28)); bytes(1 << 30)"):
            self.assertEqual(self.read(b"x"), (None, "too heavy to read"))
        with self.stand_in("resource.setrlimit(resource.RLIMIT_CPU, (1, 1))\nwhile True: pass") as path:
            program = Path(path)
            program.write_text(program.read_text().replace("CPU = 29", "CPU = 0.5"))
            self.assertEqual(self.read(b"x"), (None, "too heavy to read"))

    def test_a_heavy_layout_gets_one_more_try(self):
        for codes, expected in (([44, 44], rules.HEAVY), ([44, 3], "layout unreadable"), ([44, 0], None)):
            runs = [curate.subprocess.CompletedProcess([], code, b"[]", b"") for code in codes]
            with patch.object(reader.subprocess, "run", side_effect=runs):
                self.assertEqual(self.read(b"x")[1], expected)

    def test_a_reader_that_cannot_run_never_rejects_a_layout(self):
        for fault in (OSError(), curate.subprocess.TimeoutExpired("x", 1)):
            with patch.object(reader.subprocess, "run", side_effect=[fault]), self.assertRaises(SystemExit):
                self.read(b"x")


class ExclusionTest(unittest.TestCase):
    def test_finds_repositories_in_text(self):
        text = "https://github.com/Made--Up/Board/blob/x git@github.com:my--own/mine.git"
        text += " https://raw.githubusercontent.com/made--up/b.c/main/x"
        self.assertEqual(curate.repositories(text), {"made--up/board", "my--own/mine", "made--up/b.c"})

    def test_a_name_in_a_test_file_excludes_nobody(self):
        tree = Path(self.enterContext(tempfile.TemporaryDirectory()))
        paths = ("README.md", "boards/tools/check_x.py", "tests/a.ts", "src/b.test.ts", "src/c.ts")
        for n, path in enumerate(paths):
            (tree / path).parent.mkdir(parents=True, exist_ok=True)
            (tree / path).write_text(f"https://github.com/made--up/r{n}")
        curate.subprocess.run(["git", "init", "-q", tree], check=True)
        curate.subprocess.run(["git", "-C", tree, "add", "."], check=True)
        with patch.object(curate, "TOOLS", tree / "boards/tools"):
            self.assertEqual(curate.named_repositories(), {"made--up/r0", "made--up/r4"})
            self.assertEqual(curate.tracked().keys(), {"README.md", "src/c.ts"})

    def old(self):
        """Write 30 boards of the earlier trial and 42 of the practice round, all of them invented."""
        self.retired, self.practice = (Path(self.enterContext(tempfile.TemporaryDirectory())) for _ in range(2))
        for n in range(30):
            pack = self.retired / f"blind-{n:02}/reports/phase5b"
            pack.mkdir(parents=True)
            source = dict(project=f"https://github.com/Old--Maker/board{n}", url="https://raw.githubusercontent.com/old--maker/x/r/b")
            (pack / "source.json").write_text(json.dumps(source))
            (pack / "board.kicad_pcb.gz").write_bytes(gzip.compress(b"old"))
        self.listed = []
        for n in range(1, 43):
            raw, name = made_up_layout(50 + n) if n < 3 else b"practised %d" % n, f"Practice--Maker/Board{n}"
            path = self.practice / f"src/p{n:02}/board.kicad_pcb.gz"
            path.parent.mkdir(parents=True)
            path.write_bytes(gzip.compress(raw))
            url = f"https://raw.githubusercontent.com/{name}/r/b"
            self.listed.append(dict(id=f"p{n:02}", repository=name, url=url, sha256=curate.digest(raw)))
        self.relist(self.listed)

    def relist(self, listed):
        (self.practice / "boards.json").write_text(json.dumps(dict(boards=listed)))

    def read_old(self):
        return curate.old_boards(self.retired, self.practice)

    def test_every_earlier_board_is_counted_and_fixed(self):
        self.old()
        old = self.read_old()
        self.assertEqual([old["fixed"]["counts"][key] for key in ("earlierTrial", "practiceRound")], [30, 42])
        self.assertLessEqual({"old--maker/board3", "practice--maker/board1", "practice--maker/board42"}, old["repositories"])
        self.assertLessEqual({"blind-00", "blind-29", "practice-p01", "practice-p42", "bme280"}, old["fixed"]["layouts"].keys())
        self.assertEqual(old["fixed"]["layouts"].keys(), old["layouts"].keys())
        self.assertNotIn("Practice--Maker", json.dumps(old["fixed"]))
        path = self.practice / "src/p07/board.kicad_pcb.gz"
        raw = path.read_bytes()
        path.write_bytes(gzip.compress(b"another"))
        with self.assertRaisesRegex(SystemExit, "practice-p07 is not the one"):
            self.read_old()
        path.write_bytes(raw)
        for listed in (self.listed[1:], [self.listed[1], *self.listed[1:]], [self.listed[0] | dict(id="p99"), *self.listed]):
            if listed[0]["id"] == "p99":
                (self.practice / "src/p99").mkdir()
                (self.practice / "src/p99/board.kicad_pcb.gz").write_bytes(gzip.compress(made_up_layout(51)))
            self.relist(listed)
            with self.assertRaisesRegex(SystemExit, "Expected 42"):
                self.read_old()
        self.relist([self.listed[0] | dict(repository="", url="https://example.invalid/x"), *self.listed[1:]])
        with self.assertRaisesRegex(SystemExit, "no GitHub repository"):
            self.read_old()
        (self.retired / "blind-00/reports/phase5b/source.json").unlink()
        with self.assertRaisesRegex(SystemExit, "Expected 30"):
            self.read_old()

    def test_a_copy_of_a_practice_board_is_a_relative(self):
        self.old()
        old = self.read_old()
        old["layouts"] = {name: old["layouts"][name] for name in ("practice-p01", "practice-p02")}
        known = curate.old_places(old, dict(old=old["fixed"]))
        known["made--up/copy"] = rules.places(scatter(20, 52, "Lab:P52"))
        self.assertEqual(rules.relative("made--up/copy", [*old["layouts"]], known, {}), "practice-p02")

    def test_earlier_boards_that_differ_from_the_plan_stop_the_step(self):
        self.old()
        plan = dict(old=self.read_old()["fixed"])
        self.listed[4]["url"] += "x"
        self.relist(self.listed)
        with self.assertRaisesRegex(SystemExit, "differ from the plan"):
            curate.old_places(self.read_old(), plan)
        plan = dict(old=self.read_old()["fixed"])
        (self.retired / "blind-04/reports/phase5b/board.kicad_pcb.gz").write_bytes(gzip.compress(b"new"))
        with self.assertRaisesRegex(SystemExit, "differ from the plan"):
            curate.old_places(self.read_old(), plan)

    def test_new_names_and_origins_of_forks_are_excluded_too(self):
        asked = []

        def github(path):
            asked.append(path)
            return dict(full_name="New/Name", source=dict(full_name="Root/Board"), parent=dict(full_name="Mid/Board"))

        self.old()
        with patch.object(curate, "github", github), patch.object(curate, "own_owner", lambda: "me"), \
             patch.object(curate, "named_repositories", lambda: {"me/secret", "pack/board"}):
            names, owners = curate.exclusions(self.read_old()["repositories"])
        self.assertLessEqual({"old--maker/board3", "pack/board", "new/name", "root/board", "mid/board"}, names)
        self.assertLessEqual({"me", "old--maker", "practice--maker", "pack", "new", "root"}, owners)
        self.assertIn("repos/practice--maker/board42", asked)
        self.assertNotIn("repos/me/secret", asked)


if __name__ == "__main__":
    unittest.main()
