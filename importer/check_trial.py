"""Reproduce the observed layout patterns with unrelated names and dimensions."""

from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import baseline
from reconstruct import reconstruct, role
from trial import lead_rows, score


def land(x, y, w=0.8, h=0.32, drill=0, pin="1"):
    shape = [dict(x=x + i * w / 2, y=y + j * h / 2) for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
    return dict(x=x, y=y, outline=[shape], number=pin, drill=drill)


def frame(left, top, right, bottom):
    corners = [
        dict(x=x, y=y) for x, y in ((left, top), (right, top), (right, bottom), (left, bottom), (left, top))
    ]
    return [[a, b] for a, b in zip(corners, corners[1:])]


def estimate(name, pads, fab, ref="U8"):
    part = dict(reference=ref, package=name, value="", mounted=True, angle=0, x=0, y=0, pads=pads)
    return reconstruct(part, fab, [])


class TrialTest(unittest.TestCase):
    def test_maskless_land_changes_include_the_opening_and_copper_shape(self):
        from trial import contacts

        def fingerprint(pad):
            part = dict(reference="X7", footprintId="a", copperOnly=[pad])
            return contacts(dict(parts=[part], back=dict(parts=[])), "copperOnly")

        pad = dict(land(2, 4), id="trace", net="VCC")
        for changed in (
            dict(pad, net="GND"),
            dict(pad, outline=land(2, 4, 0.9)["outline"]),
            dict(pad, exposed=land(2, 4, 0.1)["outline"]),
        ):
            self.assertNotEqual(fingerprint(pad), fingerprint(changed))

    def test_population_must_match_the_annotated_side(self):
        target = dict(kind="chip", family="sod", estimatedSizeMm=[2, 1], joints=0, back=True)
        measured = dict(family="chip", size=[2, 1], back=True)
        self.assertEqual(score({"D1": target}, {"D1": measured})["bodies"], 1)
        self.assertEqual(score({"D1": target}, {"D1": dict(measured, back=False)})["bodies"], 0)

    def test_leads_and_joints_on_the_wrong_face_earn_nothing(self):
        target = dict(kind="chip", family="sop", estimatedSizeMm=[2, 1], joints=2, leadRows=[1, 1], back=True)
        found = dict(family="chip", size=[2, 1], bends=[0, 1], feet=["a", "b"], back=True)
        right, wrong = (score({"U1": target}, {"U1": dict(found, back=back)}) for back in (True, False))
        self.assertEqual((right["leadGaps"], right["jointCountDifferences"]), ([], []))
        self.assertEqual((wrong["leadGaps"], wrong["jointCountDifferences"]), (["U1"], ["U1"]))
        self.assertEqual(wrong["visibleLeads"]["sop"], dict(correct=0, total=1))

    def test_one_broken_baseline_does_not_stop_the_other_boards(self):
        face = dict(collisions=[], overhangs=[])
        audit = dict(falseContacts=0, missedContacts=0, rays=[], front=face, back=face)
        summary = Counter(resolvedAreaMm2=0, areaMm2=0)
        measured = dict(audit=audit, summary=summary, footprints=[], extractionMs=0, extractorMaxRssKiB=0)
        printed = io.StringIO()
        with TemporaryDirectory() as folder:
            packs = [Path(folder) / "boards" / name for name in "abcd"]
            for pack in packs:
                pack.mkdir(parents=True)
                (pack / "pack.json").write_text("{}")
            (packs[0] / "baseline.json").write_text("{")
            (packs[1] / "baseline.json").mkdir()
            (packs[2] / "baseline.json").write_text(json.dumps(dict.fromkeys(baseline.MODES, dict(geometry=1))))
            fakes = dict(
                TOOLS=Path(folder) / "importer", report=lambda *_: dict(measured), rules_digest=str,
                snapshot=lambda _: dict(geometry=1),
            )
            with patch.multiple(baseline, **fakes), patch.object(sys, "argv", ["baseline.py"]):
                with redirect_stdout(printed), redirect_stderr(printed):
                    self.assertEqual(baseline.main(), 1)
        lines = printed.getvalue().splitlines()
        self.assertEqual([line[0] for line in lines if "Unreadable baseline" in line], ["a", "b"])
        self.assertEqual([line[0] for line in lines if "Baseline changed or missing" in line], ["d"])

    def test_repeated_designators_only_disambiguate_excluded_footprints(self):
        from trial import index_placements

        measured = {str(i): (dict(reference="REF**"), dict(family=None)) for i in range(3)}
        self.assertEqual(len(index_placements(measured, {"REF**": 3})), 3)
        for repeated in ({}, {"REF**": 2}):
            with self.assertRaises(ValueError):
                index_placements(measured, repeated)

    def test_closed_frame_separates_a_button_or_socket_from_the_projecting_detail(self):
        body = frame(-3, -1.5, 3, 1.5)
        details = [[dict(x=x, y=-1.5), dict(x=x, y=-2.2)] for x in (-1, 1)]
        pads = [land(-3.2, 0), land(3.2, 0)]
        button = estimate("Switch:SW_SPST", pads, body + details, "SW4")
        self.assertEqual((button["kind"], button["width"], button["height"]), ("switch", 6, 3))
        self.assertIsNone(estimate("Switch:SW_SPST", pads, body[1:] + details, "SW4"))
        row = [land(x, 0, 0.8, 4) for x in (-2, 0, 2)]
        socket = estimate("PinSocket_1x03_Horizontal_SMD", row, body + details, "J8")
        self.assertEqual((socket["kind"], socket["opening"]), ("socket", -1))
        self.assertIsNone(estimate("PinSocket_1x03_Horizontal_SMD", row, body, "J8"))
        self.assertIsNone(estimate("PinSocket_1x03_Horizontal_SMD", row, body[1:] + details, "J8"))

    def test_right_angle_connectors_need_an_offset_fabrication_outline(self):
        pads = [land(x, y, 1.4, 1.4, 0.8) for x in (0, 2) for y in (0, 2, 4)]
        for prefix, start, kind, sign in (("PinHeader", 3, "header", 1), ("PinSocket", -5, "socket", -1)):
            name = prefix + "_2x03_P2.00mm_Horizontal"
            body = frame(start, -1, start + 3, 5)
            fit = estimate(name, pads, body, "J6")
            self.assertEqual((fit["kind"], fit["axis"], fit["opening"]), (kind, 0, sign))
            self.assertEqual((fit["width"], fit["height"], fit["pitch"]), (3, 6, 2))
            self.assertIsNone(estimate(name, pads, [], "J6"))
            self.assertIsNone(estimate(name, pads[:-1], body, "J6"))
            self.assertIsNone(estimate(name, pads, frame(-1, -1, 3, 5), "J6"))
            self.assertIsNone(estimate("PinHeader_Vertical", pads, body, "J6"))

    def test_vertical_pair_uses_the_measured_axis(self):
        body = frame(0.5, -1.5, 1.5, 1.5)
        pads = [land(1, y) for y in (-1.5, 1.5)]
        fit = estimate("Plain", pads, body, "C1")
        self.assertEqual((fit["axis"], fit["kind"], fit["offsetX"]), (1, "capacitor", 1))
        skew = estimate("Plain", [pads[0], land(0.4, 1.5)], body, "C1")
        self.assertNotEqual(skew["kind"], "capacitor")

    def test_crystal_needs_a_body_and_balanced_terminals(self):
        body = frame(-2, -1, 2, 1)
        pads = [land(x, y) for x in (-1.6, 1.6) for y in (-0.65, 0.65)]
        for pair in (pads, [land(-1.5, 0), land(1.5, 0)]):
            self.assertEqual(estimate("Crystal_SMD", pair, body, "Y1")["kind"], "crystal")
        self.assertIsNone(estimate("Crystal_SMD", pads, [], "Y1"))
        self.assertNotEqual(estimate("Crystal_SMD", pads[:-1], body, "Y1")["kind"], "crystal")

    def test_led_array_needs_four_separate_pads_and_a_lens_size(self):
        pads = [land(x, y) for x in (-1, 1) for y in (-0.4, 0.4)]
        frame4 = frame(-1, -0.65, 1, 0.65)
        for name, fab in (("LED:LED_4", frame4), ("LED-SMD_4P-L2.0-W1.3", [])):
            self.assertEqual(estimate(name, pads, fab, "D4")["kind"], "led")
            self.assertNotEqual((estimate(name, pads[:-1], fab, "D4") or {}).get("kind"), "led")
        self.assertIsNone(estimate("LED:LED_4", pads, [], "D4"))

    def test_two_terminal_footprint_with_only_end_strokes_is_not_a_body(self):
        fab = [[dict(x=x, y=-0.2), dict(x=x, y=0.2)] for x in (-1, 1)]
        self.assertIsNone(estimate("SOD-323F", [land(-1, 0), land(1, 0)], fab, "D8"))

    def test_four_sides_require_complete_regular_leads_outside_the_body(self):
        body = frame(-2, -3, 4, 3)
        pads = [land(x, y) for x in (-2.45, 4.45) for y in (-1.5, -0.5, 0.5, 1.5)]
        pads += [land(x, y, 0.32, 0.8) for y in (-3.45, 3.45) for x in (-0.5, 0.5, 1.5, 2.5)]
        fit = estimate("Lab:Custom", pads, body)
        self.assertEqual((fit["kind"], fit["evidence"], fit["offsetX"]), ("chip", "perimeter-rows", 1))
        thermal = land(1.01, 0, 2, 2, pin="EP")
        hole = land(1, 0, 0.7, 0.7, 0.3, "EP")
        self.assertEqual(estimate("Lab:LQFP", [thermal, hole, *pads], body), fit)
        for variant in (pads[:-1], [*pads[:-1], land(2.2, 3.45, 0.32, 0.8)]):
            self.assertEqual(estimate("Lab:LQFP", variant, body)["kind"], "neutral")

    def test_central_thermal_drills_do_not_remove_the_housing(self):
        body = frame(-2, -2, 2, 2)
        pads = [
            land(x, y, pin=str(i + 1))
            for i, (x, y) in enumerate((x, y) for x in (-2.4, 2.4) for y in (-1, 0, 1))
        ]
        thermal = land(0, 0, 2, 2, pin="7")
        hole = land(0, 0, 0.7, 0.7, 0.3, "7")
        for name, kind in (("TSSOP-6", "chip"), ("QFN-6", "leadless")):
            with self.subTest(name=name):
                fit = estimate(name, [*pads, thermal, hole], body)
                self.assertEqual(fit["kind"], kind)
                self.assertIsNone(estimate(name, [*pads, thermal, dict(hole, number="8")], body))
                self.assertIsNone(estimate(name, [*pads, thermal, land(3, 0, 0.7, 0.7, 0.3, "7")], body))

    def test_multiple_thermal_lands_must_explain_every_drill(self):
        body = frame(-3, -3, 3, 3)
        pads = [
            land(x, y, pin=str(i))
            for i, (x, y) in enumerate(((x, y) for x in (-2.9, 2.9) for y in (-1, 0, 1)), 1)
        ]
        left, right = land(-1, 0, 1.5, 4, pin="EP1"), land(1, 0, 1.5, 4, pin="EP2")
        first = land(-1, 1, 0.5, 0.5, 0.3, "EP1")
        second = land(1, -1, 0.5, 0.5, 0.3, "EP2")

        def place(*extra):
            return estimate("Any:QFN-6-2EP", [first, *pads, right, *extra], body)

        self.assertEqual((place(second, left) or {}).get("kind"), "leadless")
        for bad in (
            dict(second, net="other"),
            dict(second, number="EP1"),
            dict(second, slot=second["outline"][0]),
            land(1.7, -1, 0.5, 0.5, 0.3, "EP2"),
        ):
            self.assertIsNone(place(left, bad))
        self.assertIsNone(place(left, second, right))

    def test_thermal_land_can_be_drawn_in_several_pieces(self):
        body = frame(-2, -2, 2, 2)
        pads = [
            land(x, y, 0.5, 0.3, pin=str(i))
            for i, (x, y) in enumerate(((x, y) for x in (-1.9, 1.9) for y in (-1, 0, 1)), 1)
        ]
        center, wing = land(0, 0, 1.6, 2.4, pin="7"), land(0, 1.5, 0.3, 0.7, pin="7")
        via = land(0.4, 0.5, 0.5, 0.5, 0.3, "7")
        fitted = estimate("Any:SON-6-1EP", [via, wing, *pads, center], body)
        self.assertEqual((fitted or {}).get("kind"), "leadless")
        for bad in (land(0, 1.5, 0.5, 0.5, 0.3, "7"), dict(via, net="other")):
            self.assertIsNone(estimate("Any:SON-6-1EP", [via, bad, wing, *pads, center], body))

    def test_land_outside_the_case_is_kept_when_it_shares_the_thermal_number(self):
        body = frame(-2, -2, 2, 2)
        places = [(x, y) for x in (-2.4, 2.4) for y in (-1, 0, 1)]
        bank = [land(x, y, pin=str(i)) for i, (x, y) in enumerate(places, 1)]
        thermal, hole = land(0, 0, 2, 2, pin="7"), land(0, 0, 0.7, 0.7, 0.3, "7")
        fit = estimate("Any:TSSOP-6-1EP", [*bank, thermal, hole], body)
        self.assertEqual(fit["evidence"], "opposing-rows")
        shared = [*bank[:-1], dict(bank[-1], number="7"), thermal, hole]
        self.assertEqual(estimate("Any:TSSOP-6-1EP", shared, body), fit)
        for place in ((2.4, 1.7, 0.6, 0.3), (0, 2.4, 0.4, 0.6), (0, 1.9, 0.4, 0.6), (3, 0, 0.7, 0.7)):
            stray = land(*place, pin="7")
            for name, kind in (("Any:TSSOP-6-1EP", "neutral"), ("Any:QFN-6-1EP", "leadless")):
                self.assertEqual(estimate(name, [*bank, thermal, hole, stray], body)["kind"], kind)

    def test_leadless_variants_require_a_matching_seat_and_surrounding_lands(self):
        body = frame(-2.1, -1.5, 2.1, 1.5)
        pads = [
            land(x, y, 0.55, 0.3, pin=str(i))
            for i, (x, y) in enumerate(((x, y) for x in (-2, 2) for y in (-1, 0, 1)), 1)
        ]
        for package in ("Lab:PG-TDSON-6", "Other:VSONP-6", "Lab:TISON-6", "Package_SON:Device"):
            self.assertEqual(estimate(package, pads, body)["kind"], "leadless")
            for other in ([*pads[:2], land(2, 0)], [*pads[:-1], land(4, 0)]):
                self.assertEqual((estimate(package, other, body) or {}).get("kind"), "neutral")
            drilled = [*pads, land(0, 0, drill=0.5)]
            self.assertIsNone(estimate(package, drilled, body))
        grid = [land(x, y, 0.32, 0.32) for x in (-1.5, 0, 1.5) for y in (-1, 0, 1)]
        for package in ("Lab:LFCSP-9", "Vendor:Logic_CSP-9"):
            self.assertEqual(estimate(package, grid, body)["kind"], "leadless")
            self.assertIsNone(estimate(package, grid, []))
        self.assertNotEqual(estimate("Lab:TESTSON-Regular", pads, body)["kind"], "leadless")

    def test_module_with_shared_lands_gets_only_a_conservative_envelope(self):
        pads = [land(x, y) for x in (-5, 5) for y in range(-4, 5)]
        thermal = land(0, 0, 2.5, 2.5)
        fit = estimate("RF:Module_Castellated", [*pads, thermal], [])
        self.assertEqual((fit["kind"], fit["width"]), ("neutral", 10))
        self.assertIsNone(estimate("RF:Module_Castellated", [*pads[1:], thermal], []))
        self.assertIsNone(estimate("RF:Module_Castellated", pads, []))

    def test_anchored_shields_need_paired_tabs_and_a_separate_signal_bank(self):
        signals = [land(x, -3, 0.4, 1, pin=str(x + 3)) for x in range(-2, 3)]
        tabs = [land(x, y, 1, 1.5, 0.6, "SH") for x in (-4, 4) for y in (-2, 2)]
        fab = frame(-4.2, -3.2, 4.2, 4)
        fit = estimate("USB:Receptacle", [*signals, *tabs], fab, "J2")
        self.assertEqual((fit["kind"], fit["axis"], fit["opening"]), ("socket", 1, 1))
        self.assertIsNone(estimate("USB:Receptacle", [*signals, *tabs[:2]], fab, "J2"))
        self.assertIsNone(estimate("USB:Receptacle", [*signals, *tabs[:-1]], fab, "J2"))
        self.assertIsNone(estimate("USB:Receptacle", [*signals, *tabs], [], "J2"))
        self.assertIsNone(estimate("Custom:Component", [*signals, *tabs], [], "J2"))

    def test_programming_lands_have_no_installed_socket(self):
        self.assertEqual(role("Connector:Tag-Connect_TC2050-IDC-FP_2x05", "J2"), "test-point")
        self.assertEqual(role("Connector:IDC_2x05", "J2"), "unknown")

    def test_lead_score_checks_sides_and_excludes_neutral_bodies(self):
        self.assertEqual(lead_rows([0, 1.5708]), [])
        self.assertEqual(lead_rows([1.5708, -1.5708]), [1, 1])
        target = dict(kind="chip", family="qfp", estimatedSizeMm=[8, 8], joints=4, leadRows=[1] * 4)
        result = dict(family="chip", size=[8, 8], directions=[0, 1.5708, -1.5708, 3.1416])
        self.assertEqual(score({"U1": target}, {"U1": result})["leadGaps"], [])
        for variant in (dict(result, family="neutral"), dict(result, size=[4, 4]), {}):
            measured = score({"U1": target}, {"U1": variant})
            self.assertEqual((measured["bodies"], measured["resolvedAreaMm2"]), (0, 0))
