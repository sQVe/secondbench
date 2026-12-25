"""Check how the answers of a user are taken from a reference."""

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assisted import answer, footprints_of, sized, ticks
from blind_score import judge


def target(kind="chip", size=(4, 3), back=False):
    return dict(kind=kind, estimatedSizeMm=size and list(size), leadRows=[], back=back, sideNotInFile=None)


class AssistedTest(unittest.TestCase):
    def given(self, expected, wrong=(), drawn=(), optional=(), homes=None):
        members = {*expected, *drawn}
        claims = dict(expected=expected, optional=set(optional))
        homes = homes or dict.fromkeys(members, False)
        return answer("Lab:Part", members, homes, claims, set(wrong), set(drawn))

    def test_a_right_estimate_needs_no_answer(self):
        self.assertIsNone(self.given({"U1": target()}, drawn=["U1"]))

    def test_one_answer_is_the_one_that_fits_most_parts(self):
        parts = {"U1": target(), "U2": target(size=(5, 5)), "U3": target(size=(5, 5), kind="plug")}
        parts["U4"] = parts["U2"]
        found = self.given(parts, wrong=["U1"])
        self.assertEqual((found["kind"], found["width"], found["height"], found["opposite"]), ("chip", 5, 5, False))

    def test_only_rows_that_mostly_hold_headers_are_ticked(self):
        kinds = dict(J1="header", J2="header", J3="socket", J4="header", D1="led", J6="header")
        claims = dict(expected={name: target(kind) for name, kind in kinds.items()}, optional=set())
        groups = dict(most=["J1", "J2", "J3"], half=["J4", "J5"], led=["D1"], empty=["J7"], answered=["J6"])
        rows = [dict(package=package) for package in groups]
        self.assertEqual(ticks(rows, [dict(package="answered")], groups, claims), [dict(package="most")])

    def test_the_size_is_the_one_that_is_near_enough_for_most_parts(self):
        parts = {f"C{i}": target(size=(width, 2)) for i, width in enumerate((2, 2, 4, 4.1, 4.2))}
        self.assertIn(self.given(parts, wrong=parts)["width"], (4, 4.1, 4.2))

    def test_parts_that_the_file_leaves_out_are_not_asked_about(self):
        def part(name, **layout):
            return dict(reference=name, footprintId=name, package="Lab:Part", layout=dict(dict(dnp=False), **layout))

        parts = [part("R1"), part("R2", dnp=True), part("R3", dnpEvidence="value")]
        names = {(p["reference"], p["footprintId"]): p["reference"] for p in parts}
        groups, homes = footprints_of(dict(parts=parts, back=dict(parts=[])), names)
        self.assertEqual((groups, set(homes)), ({"Lab:Part": {"R1"}}, {"R1", "R2", "R3"}))
        groups, _ = footprints_of(dict(parts=parts[1:], back=dict(parts=[])), names)
        self.assertEqual(groups, {"Lab:Part": {"R2", "R3"}})

    def test_kinds_that_the_page_does_not_offer_become_other(self):
        self.assertEqual(self.given({"J1": target("contact")}, wrong=["J1"])["kind"], "other")
        self.assertEqual(self.given({"J1": target("plug")}, wrong=["J1"])["kind"], "plug")

    def test_a_body_on_the_other_side_is_said_to_be_there(self):
        self.assertTrue(self.given({"U1": target(back=True)}, wrong=["U1"])["opposite"])

    def test_a_drawn_body_that_nobody_fits_is_taken_off(self):
        self.assertEqual(self.given({}, drawn=["J1"]), dict(package="Lab:Part", fitted=False))
        self.assertIsNone(self.given({}, drawn=["J1"], optional=["J1"]))

    def test_the_user_cannot_give_a_size_that_no_source_settles(self):
        self.assertIsNone(self.given({"L1": target(size=None)}, wrong=["L1"]))

    def test_parts_without_a_known_size_can_be_left_out(self):
        parts = [dict(name="R1", body=True, areaMm2=2), dict(name="X1", body=False, areaMm2=90)]
        expected = dict(R1=dict(estimatedSizeMm=[2, 1]), X1=dict(estimatedSizeMm=None))
        self.assertEqual(sized(parts, expected), dict(unknown=1, bodies=1, area=1, passes=True))
        parts[0]["body"] = False
        self.assertEqual(sized(parts, expected), dict(unknown=1, bodies=0, area=0, passes=False))
        self.assertEqual(sized(parts[1:], expected), dict(unknown=1))

    def test_other_counts_only_as_an_answer_with_the_right_size(self):
        wanted = target("other", (9, 9))
        placed = dict(family="other", size=[9, 9], back=False)
        self.assertFalse(judge(wanted, placed)[0])
        self.assertTrue(judge(wanted, dict(placed, answered=True))[0])
        self.assertFalse(judge(wanted, dict(placed, answered=True, size=[9, 14]))[0])
        self.assertFalse(judge(target("plug", (9, 9)), dict(placed, answered=True))[0])


if __name__ == "__main__":
    unittest.main()
