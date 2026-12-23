"""Rehearse the blind evaluation on invented layouts: rehearse_blind.py NEW_FOLDER [CASE].

The layouts and their annotations come from one description, so each fact is known without an import.
Nothing here reads a release slot. The cases are independent and can run side by side, except `repair`.
It changes a script in this checkout for a while, so it needs a checkout of its own.
"""

import gzip
import json
import os
from pathlib import Path
import random
import signal
import subprocess
import sys
import time
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import blind_run
from blind_inputs import RETIRED, SLOTS, folder
from trial_rules import digest

CELL = 14
EMPTY = "J8"


def smd(number, x, y, width, height):
    return dict(number=number, x=x, y=y, size=(width, height), drill=0)


def pair(offset, width, height):
    return [smd("1", -offset, 0, width, height), smd("2", offset, 0, width, height)]


def pins(count):
    return [dict(number=str(i + 1), x=0, y=2.54 * i, size=(1.7, 1.7), drill=1) for i in range(count)]


def package(name, family, kind, body, rows, pads, middle=0):
    return dict(name=name, family=family, kind=kind, body=body, rows=rows, pads=pads, middle=middle)


PACKAGES = dict(
    R=package("Resistor_SMD:R_0603_1608Metric", "resistor", "resistor", (1.6, 0.8), [1, 1], pair(0.825, 0.8, 0.95)),
    C=package("Capacitor_SMD:C_0805_2012Metric", "capacitor", "capacitor", (2, 1.25), [1, 1], pair(0.95, 1, 1.45)),
    D=package("LED_SMD:LED_0603_1608Metric", "led", "led", (1.6, 0.8), [1, 1], pair(0.7875, 0.875, 0.95)),
    Q=package(
        "Package_TO_SOT_SMD:SOT-23", "sot", "chip", (1.3, 2.9), [1, 2],
        [smd("1", -0.9375, -0.95, 1.475, 0.6), smd("2", -0.9375, 0.95, 1.475, 0.6), smd("3", 0.9375, 0, 1.475, 0.6)],
    ),
    U=package(
        "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "sop", "chip", (3.9, 4.9), [4, 4],
        [smd(str(i + 1), -2.475, 1.27 * i - 1.905, 1.95, 0.6) for i in range(4)]
        + [smd(str(8 - i), 2.475, 1.27 * i - 1.905, 1.95, 0.6) for i in range(4)],
    ),
    N=package(
        "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm", "qfn", "leadless", (3, 3), [],
        [smd(str(4 * side + i + 1), *place, *size) for side in range(4) for i in range(4)
         for along in [0.5 * i - 0.75]
         for place, size in [[((-1.45, along), (0.9, 0.25)), ((along, 1.45), (0.25, 0.9)),
                              ((1.45, -along), (0.9, 0.25)), ((-along, -1.45), (0.25, 0.9))][side]]]
        + [smd("17", 0, 0, 1.7, 1.7)],
    ),
    X=package("Lab:Unrecognizable", "sop", "chip", (3, 3), [1, 1], pair(1, 0.6, 0.6)),
    J=package(
        "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical", "header", "header", (2.54, 10.16), [4],
        pins(4), 3.81,
    ),
    NT=package("NetTie:Test_Pad_1.0x1.0mm", None, None, (1, 1), [], [smd("1", 0, 0, 1, 1)]),
    TP=package("TestPoint:TestPoint_Pad_3.0x3.0mm", None, None, (3, 3), [], [smd("1", 0, 0, 3, 3)]),
)


def write_part(part, index):
    spec, side = PACKAGES[part["type"]], "B" if part["back"] else "F"
    x, y, angle = part["at"]
    (width, height), middle = spec["body"], spec["middle"]
    lines = [
        f'(footprint "{spec["name"]}" (layer "{side}.Cu") (uuid "{digest(repr((index, x, y)).encode())[:8]}'
        f'-0000-4000-8000-{index:012}") (at {x} {y} {angle})',
        f'(property "Reference" "{part["ref"]}" (at 0 0 {angle}) (layer "{side}.SilkS"))',
    ]
    if part["ref"] == EMPTY:
        lines.append("(attr through_hole dnp)")
    if spec["family"] and part["type"] != "X":
        corners = f"(start {-width / 2} {middle - height / 2}) (end {width / 2} {middle + height / 2})"
        lines.append(f'(fp_rect {corners} (stroke (width 0.1) (type solid)) (fill no) (layer "{side}.Fab"))')
    for pad in spec["pads"]:
        layers = '"*.Cu" "*.Mask"' if pad["drill"] else f'"{side}.Cu" "{side}.Mask" "{side}.Paste"'
        shape = f"thru_hole circle {{}} (drill {pad['drill']})" if pad["drill"] else "smd rect {}"
        place = f"(at {pad['x']} {pad['y']} {angle}) (size {pad['size'][0]} {pad['size'][1]})"
        lines.append(f'(pad "{pad["number"]}" {shape.format(place)} (layers {layers}))')
    return "\n  ".join(lines) + ")"


def describe(seed, extra=("N",)):
    """Choose parts, places, rotations and sides. Test pads and one empty header stay unfitted."""
    chance = random.Random(seed)
    types = ["R", "R", "C", "D", "Q", "U", "J", "J", "TP", "TP"] + chance.choices("RCDQU", k=2 + seed % 5) + list(extra)
    cells = chance.sample([(column, row) for column in range(5) for row in range(4)], len(types))
    parts = []
    for index, (kind, (column, row)) in enumerate(zip(types, cells, strict=True)):
        angle = 0 if kind == "J" else chance.choice([0, 90, 180, 270])
        at = (110 + CELL * column + chance.randrange(100) / 100, 60 + CELL * row + chance.randrange(100) / 100, angle)
        back = kind == "TP" and index == 9 or kind in "RCDQ" and index > 5 and chance.random() < 0.4
        parts.append(dict(type=kind, ref=f"{kind}{index + 1}", at=at, back=back))
    # A small pad inside TP9's land gives the board one center with two honest owners.
    x, y, _ = parts[8]["at"]
    return [*parts, dict(type="NT", ref="NT1", at=(x + 0.75, y, 0), back=False)]


def write_layout(parts, outline=True):
    edge = '(gr_rect (start 100 50) (end 180 115) (stroke (width 0.1) (type solid)) (fill no)'
    edge += ' (layer "Edge.Cuts"))'
    layers = '(0 "F.Cu" signal) (2 "B.Cu" signal) (1 "F.Mask" user) (3 "B.Mask" user) (5 "F.SilkS" user)'
    layers += ' (7 "B.SilkS" user) (13 "F.Paste" user) (15 "B.Paste" user) (25 "Edge.Cuts" user)'
    layers += ' (35 "F.Fab" user) (33 "B.Fab" user)'
    head = f'(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (layers {layers})'
    body = [write_part(part, index) for index, part in enumerate(parts)]
    return "\n".join([head, *body, *([edge] if outline else []), ")\n"]).encode()


def annotate(parts, sideless=()):
    """State the truth from the same description. J8 is the empty header, and TP10 is on the rear."""
    fitted = [p for p in parts if p["type"] not in ("TP", "NT") and p["ref"] != EMPTY]
    basis = dict.fromkeys(("fit", "kind", "side", "size", "leads"), "standard S1") | dict(size="standard S1, table 1")
    groups = [
        dict(
            references=[p["ref"]], family=spec["family"], kind=spec["kind"], back=p["back"], leadRows=spec["rows"],
            estimatedSizeMm=list(spec["body"]), joints=len(spec["pads"]), basis=basis,
        ) | (dict(back=not p["back"], sideNotInFile="Drawn on the other face") if p["ref"] in sideless else {})
        for p in fitted
        for spec in [PACKAGES[p["type"]]]
    ]
    places = {p["ref"]: p["at"] for p in parts}
    (x, y, _), (u, v, _), (s, t, _) = places[EMPTY], places["TP9"], places["TP10"]

    def probe(point, x, y, back, ref=None, number="1"):
        return dict(point=point, x=x, y=y, back=back, part=ref,
                    pad=dict(footprint=ref, number=number) if ref else None)

    probes = [probe("ring", x + 0.65, y, back, EMPTY) for back in (False, True)]
    probes += [probe("empty hole", x, y + 2.54, back) for back in (False, True)]
    probes += [probe("test pad", u, v, False, "TP9"), probe("behind it", u, v, True)]
    probes += [probe("rear pad", s, t, True, "TP10"), probe("rear pad's front", s, t, False)]
    probes += [probe("bare board", *place, back) for place, back in (((102, 52), False), ((178, 113), True))]
    probes += [probe("ring end", x, y + 7.62 + 0.65, False, EMPTY, "4"), probe("off board", 95, 45, False)]
    reasons = dict(TP9="layout: test pad", TP10="layout: test pad", NT1="layout: pad inside TP9")
    reasons[EMPTY] = "bom S1: marked DNP"
    population = dict(
        annotator="generator", references=[dict(id="S1", url="https://example.invalid/rules")], critical=["U6"],
        excluded=list(reasons), optional=[], reasons=reasons, noAccess={}, linked=[], uncertain=[], centers=[],
        dropped=[],
    )
    x, y, _ = places["NT1"]
    owners = [dict(footprint=name, number="1") for name in ("TP9", "NT1")]
    center = dict(footprint="NT1", number="1", x=x, y=y, back=False)
    population["centers"] = [center | dict(owners=owners, why="Both lands are exposed here")]
    return {"population.json": population, "expectations.json": groups, "probes.json": probes}


def write_slot(root, slot, parts, sideless=(), **options):
    pack, raw = folder(root, slot), write_layout(parts, **options)
    pack.mkdir(parents=True)
    source = dict.fromkeys(("title", "project", "credit"), f"Synthetic {slot}") | dict(license="CC0-1.0")
    source |= dict(id=slot, revision="r1", sha256=digest(raw), licenseUrl="https://example.invalid/licence")
    source["url"] = f"https://example.invalid/synthetic/{slot}/r1/board.kicad_pcb"
    (pack / "board.kicad_pcb.gz").write_bytes(gzip.compress(raw, mtime=0))
    (pack / "LICENSE").write_text("Synthetic layout\n")
    for name, data in (annotate(parts, sideless) | {"source.json": source}).items():
        (pack / name).write_text(json.dumps(data))
    return pack


def write_slots(root, rejected=(), extra=("N",), sideless=()):
    """Fill every slot, and the first trial's, which the seal compares them with."""
    for seed, slot in enumerate([*SLOTS, *RETIRED]):
        parts = describe(seed, extra)
        marked = [parts[0]["ref"]] if slot in sideless else []
        write_slot(root, slot, parts, marked, outline=slot not in rejected)


def cli(root, *args, wait=True, **environment):
    """Run the real command line."""
    process = subprocess.Popen(
        [sys.executable, "-B", TOOLS / "blind.py", "--root", root, *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
        env=os.environ | environment,
    )
    if not wait:
        return process
    printed = process.communicate()[0]
    return process.returncode, printed


def expect(name, found, wanted):
    if found != wanted:
        sys.exit(f"BAD {name}: {found} instead of {wanted}")
    print("ok ", name, found, flush=True)


def seal(root):
    code, printed = cli(root, "seal")
    expect("seal exit", code, 0)
    return printed.split()[-1]


def score(root, value, *args):
    code, printed = cli(root, "score", "--seal", value, *args)
    return code, json.loads(printed)


def stop_when(process, reached):
    while process.poll() is None and not reached():
        time.sleep(0.02)
    os.killpg(process.pid, signal.SIGKILL)
    process.wait()


def altered(path, change):
    """Swap a file's bytes for one check, then put them back."""
    original = path.read_bytes()
    path.unlink()
    changed = change(original)
    if changed is not None:
        path.write_bytes(changed)

    def restore():
        path.unlink(missing_ok=True)
        blind_run.save(path, original)

    return restore


def without(*path):
    """Remove one named field from a record."""
    def change(raw):
        record = json.loads(raw)
        inner = record
        for key in path[:-1]:
            inner = inner[key]
        del inner[path[-1]]
        return json.dumps(record).encode()

    return change


def rehearse_pass(root):
    """Sound boards, with a stop while one is being drawn. Then alter the evidence and replay."""
    write_slots(root, sideless=SLOTS[:1])
    value = seal(root)
    expect("replay before first", cli(root, "replay", "early")[0], 3)
    third = folder(root, SLOTS[2]) / "runs/first"
    stop_when(cli(root, "first", "--seal", value, wait=False), (third / "checks.json").exists)
    expect("stages left after the stop", blind_run.pending(third), ["views"])
    expect("score of a partial run", score(root, value)[0], 2)
    expect("first resumed", cli(root, "first", "--seal", value)[0], 0)
    code, result = score(root, value)
    summary = result["summary"]
    print(json.dumps(summary, indent=1))
    expect("every board", (code, summary["slots"]), (0, dict(success=len(SLOTS))))
    expect("claims left out", [(c["slot"], c["claim"]) for c in summary["leftOutClaims"]], [(SLOTS[0], "side")])

    pack, output = folder(root, SLOTS[1]), folder(root, SLOTS[1]) / "runs/first"
    for path, change in (
        (output / "expectations.json", lambda raw: raw.replace(b"[1, 1]", b"[2, 2]")),
        (output / "probes.json", lambda raw: raw + b" "),
        (output / "views.json", lambda raw: raw.replace(b"views.ts\": \"", b"views.ts\": \"0")),
        (output / "projection.json.gz", lambda raw: gzip.compress(b"{}")),
        (output / "3D-back.png", lambda raw: raw[:-1]),
        (output / "views.json", lambda raw: None),
        (output / "checks.json", lambda raw: None),
        (output / "import.json", lambda raw: b"{}"),
        (output / "import.json", without("projection")),
        (output / "import.json", lambda raw: None),
        (output / "checks.json", without("layout", "issues")),
        (output / "views.json", without("images", "3D-back.png")),
        (output / "run.json", without("toolchain", "chrome")),
        (pack / "board.kicad_pcb.gz", lambda raw: raw + b" "),
    ):
        restore = altered(path, change)
        code, result = score(root, value)
        restore()
        detail = result["slots"][1].get("reason") or result["summary"]["distrusted"][0]
        expect(f"altered {path.name}: {detail[:70]}", code, 2)
    first = score(root, value)[1]["summary"]["evidence"]
    expect("evidence after restoring", first, summary["evidence"])
    restore = altered(pack / "probes.json", lambda raw: raw + b" ")
    expect("replay of a repeated slot", cli(root, "replay", "twice", SLOTS[0], SLOTS[0])[0], 3)
    expect("replay of two slots", cli(root, "replay", "later", SLOTS[0], SLOTS[1])[0], 0)
    restore()
    code, result = score(root, value, "--run", "later")
    expect("replayed slot", result["slots"][0]["standalone"], "success")
    expect("replayed slot with new probes", result["slots"][1]["reason"], "Changed: inputs since the first run")
    expect("replay score", (code, result["summary"]["status"]), (2, "replay"))
    expect("first run after the replay", score(root, value)[1]["summary"]["evidence"], first)


def rehearse_view(root):
    """Sound boards and one whose browser has no WebGL. Its contacts still count."""
    write_slots(root)
    value = seal(root)
    normal, last = blind_run.draw, []

    def draw(projection):
        last.append(projection)
        # Preflight draws once before the slots.
        return normal(projection, ("--disable-3d-apis",)) if len(last) == len(SLOTS) + 1 else normal(projection)

    with patch.object(blind_run, "draw", draw):
        expect("first", blind_run.first(root, value), {})
    code, result = score(root, value)
    print(json.dumps(result["summary"], indent=1))
    print(result["slots"][-1]["reason"])
    expect("failed slot still has contacts", result["slots"][-1]["contacts"]["probes"], 12)
    expect("one failed view", (code, result["summary"]["slots"]), (0, dict(success=len(SLOTS) - 1, failure=1)))


def rehearse_failure(root):
    """Two rejected layouts and one import that is stopped partway."""
    write_slots(root, rejected=SLOTS[:2])
    value = seal(root)
    third = folder(root, SLOTS[2]) / "runs/first"
    stop_when(cli(root, "first", "--seal", value, wait=False), (third / "started").exists)
    expect("first resumed", cli(root, "first", "--seal", value)[0], 3)
    code, result = score(root, value)
    print(json.dumps(result["summary"], indent=1))
    print([slot["reason"] for slot in result["slots"][:3]])
    expect("stopped import isn't repeated", (third / "import.json").exists(), False)
    expect("score without a sandbox tool", cli(root, "score", "--seal", value, PATH="/nowhere")[0], 3)
    counts = dict(success=len(SLOTS) - 3, failure=3)
    expect("failed boards", (code, result["summary"]["slots"]), (1, counts))
    expect("points not probed", result["summary"]["notProbed"], dict.fromkeys(SLOTS[:3], 12))
    expect("no gate without a verdict", "unverified" in result["summary"]["gates"].values(), False)


def rehearse_repair(root):
    """One slot whose views come out blank and a script that then breaks. A repair fills in only the others."""
    write_slots(root)
    value = seal(root)
    script = TOOLS / "views.ts"
    normal, sound, drawings = blind_run.draw, digest(script.read_bytes()), []

    def broken(projection):
        drawings.append(projection)
        if len(drawings) == 1:
            # Preflight draws its retired board first.
            return normal(projection)
        if len(drawings) == 2:
            return normal(projection, ("--disable-3d-apis",))
        raise blind_run.Fault("The view script broke down")

    with patch.object(blind_run, "draw", broken):
        expect("faults", len(blind_run.first(root, value)), len(SLOTS) - 1)
    published = blind_run.evidence(root, "first")
    blank = (folder(root, SLOTS[0]) / "runs/first/views.json").read_bytes()
    repair = ("repair", "--seal", value, "--evidence", published)
    expect("repair without a changed tool", cli(root, *repair)[0], 3)
    raw = script.read_bytes()
    try:
        script.write_bytes(raw + b"// repaired\n")
        code, printed = cli(root, *repair)
        expect("start notice", (code, digest(script.read_bytes()) in printed), (0, True))
        expect("nothing measured yet", blind_run.evidence(root, "first"), published)
        expect("repair", cli(root, *repair, "--published")[0], 0)
        code, result = score(root, value)
        expect("second repair", cli(root, *repair, "--published")[0], 3)
    finally:
        script.write_bytes(raw)
    summary = result["summary"]
    print(json.dumps(summary, indent=1))
    expect("repaired score", (code, summary["status"]), (0, "repaired"))
    expect("boards", summary["slots"], dict(success=len(SLOTS) - 1, failure=1))
    expect("filled", summary["repair"]["filled"], dict.fromkeys(SLOTS[1:], ["views"]))
    expect("first evidence", summary["repair"]["evidence"], published)
    expect("old digest", summary["repair"]["tools"]["boards/tools/views.ts"][0], sound)
    expect("blank views kept", (folder(root, SLOTS[0]) / "runs/first/views.json").read_bytes() == blank, True)


def rehearse_threshold(root):
    """Every import works, but two parts a board have packages the importer can't recognize."""
    write_slots(root, extra=("N", "X", "X"))
    value = seal(root)
    expect("another browser than the sealed one", cli(root, "first", "--seal", value, CHROME="/usr/bin/true")[0], 3)
    expect("nothing recorded", (folder(root, SLOTS[0]) / "runs").exists(), False)
    expect("first", cli(root, "first", "--seal", value)[0], 0)
    code, result = score(root, value)
    summary = result["summary"]
    print(json.dumps(summary, indent=1))
    expect("every preview", (code, summary["slots"]), (1, dict(success=len(SLOTS))))
    failed = sorted(name for name, verdict in summary["gates"].items() if verdict != "pass")
    missed = ["area", "bodies", "individualLeads", "leadArrangements", "visibleLeadArrangements"]
    expect("failed gates", failed, missed)


CASES = {
    "threshold": rehearse_threshold,
    "pass": rehearse_pass,
    "view": rehearse_view,
    "failure": rehearse_failure,
    "repair": rehearse_repair,
}


if __name__ == "__main__":
    if len(sys.argv) < 2 or not set(sys.argv[2:]) <= CASES.keys():
        sys.exit(__doc__)
    for case in sys.argv[2:] or CASES:
        place = Path(sys.argv[1]).resolve() / case
        place.mkdir(parents=True)
        CASES[case](place)
