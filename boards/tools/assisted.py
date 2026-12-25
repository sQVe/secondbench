"""Score the private preview after a user has corrected a few footprints. boards/README.md states the rule.

  python3 assisted.py PACK...

A PACK holds board.kicad_pcb.gz, expectations.json, population.json and probes.json, as for a blind trial. The answers
come from the reference, so they stand for a user who measures every part right.
"""

import base64
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import copy
import json
from pathlib import Path
import subprocess
import sys

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import blind_checks
from blind_inputs import Fault, check_annotations, inventory, layout, read
import blind_score
from trial_rules import SIZE_TOLERANCE

CORRECTIONS = 3
TARGET = 0.9
KINDS = set(
    "array capacitor chip crystal header inductor led leadless module plug resistor sensor socket switch through other".split()
)


def ask(**request):
    run = subprocess.run(
        ["node", TOOLS / "assisted.ts"], input=json.dumps(request).encode(), capture_output=True, timeout=180, check=True
    )
    return json.loads(run.stdout)


def footprints_of(board, names):
    """Group the layout's footprints as the page does, and tell which face each one belongs to.

    The page leaves a part that the file marks as not fitted, unless all parts with that footprint are so marked.
    """
    groups, marked, homes = defaultdict(set), defaultdict(set), {}
    for back, face in ((False, board), (True, board["back"])):
        for part in face["parts"]:
            name = names[part["reference"], part["footprintId"]]
            if part.get("layout"):
                homes[name] = back
                absent = part["layout"]["dnp"] or "dnpEvidence" in part["layout"]
                (marked if absent else groups)[part["package"]].add(name)
    return marked | groups, homes


def fits(given, target):
    """Tell whether an answer is right for a part, by the scorer's own tolerance."""
    kind, *size, opposite = given
    near = all(abs(a - b) <= SIZE_TOLERANCE * b for a, b in zip(size, target[1:3], strict=True))
    return near and (kind, opposite) == (target[0], target[3])


def answer(package, members, homes, claims, wrong, drawn):
    """Return what the user says about a footprint, or None if they would leave it as it is.

    One answer covers every part with the footprint, so it is the one that is right for most of them.
    """
    expected = claims["expected"]
    known = [name for name in sorted(members) if name in expected]
    absent = [name for name in members if name not in expected and name not in claims["optional"]]
    if not any(name in wrong for name in known) and not any(name in drawn for name in absent):
        return None
    bodies = [
        (target["kind"], *target["estimatedSizeMm"], target["back"] != homes[name])
        for name in known
        if (target := expected[name])["estimatedSizeMm"]
    ]
    if len(absent) > len(bodies):
        return dict(package=package, fitted=False)
    if not bodies:
        return None
    kind, width, height, opposite = max(bodies, key=lambda given: sum(fits(given, target) for target in bodies))
    kind = kind if kind in KINDS else "other"
    return dict(package=package, fitted=True, kind=kind, width=width, height=height, opposite=opposite)


def ticks(headers, given, groups, claims):
    """Return the bare rows that the user ticks: those where most parts are headers, if not answered already."""
    answered = {found["package"] for found in given}
    kinds = {name: target["kind"] for name, target in claims["expected"].items()}
    return [
        header
        for header in headers
        if header["package"] not in answered
        and 2 * sum(kinds.get(name) == "header" for name in groups[header["package"]]) > len(groups[header["package"]])
    ]


def bodied(parts):
    """Tell how many bodies are right, by number and by area, and whether that meets the target."""
    right = [part["areaMm2"] for part in parts if part["body"]]
    bodies, area = len(right) / len(parts), sum(right) / sum(part["areaMm2"] for part in parts)
    return dict(bodies=bodies, area=area, passes=bodies >= TARGET and area >= TARGET)


def sized(parts, expected):
    """Score only the parts whose size the reference states. No drawing of the others can count as right."""
    known = [part for part in parts if expected[part["name"]]["estimatedSizeMm"]]
    return dict(unknown=len(parts) - len(known), **(bodied(known) if known else {}))


def measure(board, footprints, claims, probes):
    checks = blind_checks.check(copy.deepcopy(board), footprints, probes)
    if "failure" in checks:
        raise ValueError(checks["failure"])
    parts = blind_score.coverage(claims["expected"], checks["placements"])["parts"]
    contacts = blind_score.score_contacts(footprints, probes, claims, checks["rays"])
    result = dict(
        parts=len(parts),
        **bodied(parts),
        leads=sum(part["leads"] for part in parts) / len(parts),
        wrong=len(contacts["wrong"]),
        missed=len(contacts["missed"]),
        sized=sized(parts, claims["expected"]),
    )
    wrong = {part["name"] for part in parts if not part["body"]}
    return result, wrong, {name for name, found in checks["placements"].items() if found["family"]}


def score(pack):
    """Measure one board as imported, and again after the user's first corrections in the page's own order."""
    raw = layout(pack / "board.kicad_pcb.gz")
    footprints = inventory(raw)
    claims = check_annotations(
        {name: read(pack / name) for name in ("expectations.json", "population.json", "probes.json")}, footprints
    )
    probes = read(pack / "probes.json")
    opened = ask(layout=base64.b64encode(raw).decode())
    if "refusal" in opened:
        return dict(refusal=opened["refusal"], passes=False)
    board = opened["board"]
    names = {(f["reference"], f["id"]): f["name"] for f in footprints}
    groups, homes = footprints_of(board, names)
    plain, wrong, drawn = measure(board, footprints, claims, probes)
    answers = [answer(package, groups[package], homes, claims, wrong, drawn) for package in opened["order"]]
    every = [found for found in answers if found]
    given = every[:CORRECTIONS]
    seen = answers.index(given[-1]) + 1 if len(given) == CORRECTIONS else len(answers)
    corrected = measure(ask(board=board, corrections=given)["board"], footprints, claims, probes)[0]
    ticked = ticks(opened["headers"], given, groups, claims)
    headed = measure(ask(board=board, corrections=given + ticked)["board"], footprints, claims, probes)[0]
    full = measure(ask(board=board, corrections=every)["board"], footprints, claims, probes)[0]
    return dict(
        outlineEstimated=board.get("outlineEstimated", False),
        questions=len(opened["order"]),
        seen=seen,
        corrections=len(given),
        without=plain,
        corrected=corrected,
        ticks=len(ticked),
        ticked=headed,
        answers=len(every),
        answered=full,
        passes=corrected["passes"],
    )


def attempt(pack):
    try:
        return score(pack)
    except (Fault, KeyError, ValueError, subprocess.SubprocessError) as error:
        return dict(fault=f"{type(error).__name__}: {error}", passes=False)


def main():
    packs = [Path(argument) for argument in sys.argv[1:]]
    with ThreadPoolExecutor(5) as pool:
        boards = dict(zip((pack.name for pack in packs), pool.map(attempt, packs), strict=True))
    print(json.dumps(dict(boards=boards, passed=sum(board["passes"] for board in boards.values())), indent=1))


if __name__ == "__main__":
    main()
