"""Replay the development cohort through the private worker, without publication or sidecars."""

from collections import Counter
import gzip
import json
import math
from pathlib import Path
import subprocess
import sys

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from baseline import digest, expectations, measure, rules_digest, source_geometry

SIZE_TOLERANCE = 0.20


def contacts(board, field="pads"):
    def nm(mm):
        return round(mm * 1_000_000)

    rows = sorted(
        (
            side,
            part["reference"],
            part["footprintId"],
            pad["id"],
            pad["number"],
            pad["net"],
            nm(pad["x"]),
            nm(pad["y"]),
            nm(pad["drill"]),
            "slot" in pad,
            *((pad["outline"], pad.get("exposed", [])) if field == "copperOnly" else ()),
        )
        for side, face in (("F", board), ("B", board["back"]))
        for part in face["parts"]
        for pad in part.get(field, ())
    )
    return digest(json.dumps(rows, sort_keys=True, separators=(",", ":")).encode())


def lead_rows(angles):
    # Normalize rotation, but don't count two adjacent rows as opposite sides.
    directions = Counter(round(angle / (math.pi / 2)) % 4 for angle in angles)
    if len(directions) == 2 and max(directions) - min(directions) != 2:
        return []
    return sorted(directions.values())


def score(expected, placements):
    missing, leads, joints = [], [], []
    families = {}
    resolved_area = total_area = 0
    for ref, target in expected.items():
        result = placements.get(ref, {})
        size = target["estimatedSizeMm"]
        area = math.prod(size)
        total_area += area
        body = result.get("family")
        if (
            body == target["kind"]
            and ("back" not in target or target["back"] == result.get("back"))
            and body not in ("neutral", "flex")
            and result.get("size")
            and all(abs(a - b) <= SIZE_TOLERANCE * b for a, b in zip(result["size"], size, strict=True))
        ):
            resolved_area += area
        else:
            missing.append(ref)
        if "leadRows" in target:
            bends = result.get("bends", [])
            rows = sorted(Counter(bends).values()) if bends else lead_rows(result.get("directions", []))
            counts = families.setdefault(target["family"], dict(correct=0, total=0))
            counts["total"] += 1
            if rows == target["leadRows"] and result.get("family") == target["kind"]:
                counts["correct"] += 1
            else:
                leads.append(ref)
        if sum(len(result.get(key, [])) for key in ("fallback", "feet", "deposits")) != target["joints"]:
            joints.append(ref)
    return dict(
        population=len(expected),
        bodies=len(expected) - len(missing),
        areaMm2=round(total_area, 3),
        resolvedAreaMm2=round(resolved_area, 3),
        unresolved=sorted(missing),
        leadGaps=sorted(leads),
        jointCountDifferences=sorted(joints),
        visibleLeads=families,
    )


def check_surfaces(probes, rays):
    mismatches = []
    for probe, hit in zip(probes, rays, strict=True):
        surface = probe.get("surface")
        if surface not in (None, "void", "body"):
            raise ValueError("Invalid probe surface")
        elevation = hit["elevation"]
        if (
            (probe.get("bore") and not hit.get("openBore"))
            or (surface == "void" and elevation is not None)
            or (surface == "body" and (elevation is None or elevation <= 0))
        ):
            mismatches.append(probe["point"])
    return mismatches


def index_placements(measured, repeated):
    results = {}
    seen = Counter()
    for key, (part, result) in measured.items():
        ref = part["reference"]
        seen[ref] += 1
        if seen[ref] > repeated.get(ref, 1):
            raise ValueError("Ambiguous trial designator")
        name = f"{ref} ({key})" if ref in repeated else ref
        if name in results:
            raise ValueError("Duplicate placement")
        results[name] = result
    return results


def check_population(spec, expected, parts):
    annotated = [*expected, *spec["excluded"], *spec.get("optional", [])]
    repeated = spec.get("repeatedExcluded", {})
    if (
        len(set(annotated)) != len(annotated)
        or len(annotated) + sum(repeated.values()) != spec["footprints"]
        or set(annotated).intersection(repeated)
        or any(count < 2 for count in repeated.values())
        or not expected
        or not set(spec["critical"]) <= expected.keys()
    ):
        raise ValueError("Missing population annotation")
    owners = [p for p in parts if "layout" in p]
    if len({p["footprintId"] for p in owners}) != spec["footprints"]:
        raise ValueError("Lost or duplicated footprint identity")
    if Counter(p["reference"] for p in owners) != Counter(annotated) + Counter(repeated):
        raise ValueError("Footprint inventory differs from the layout")
    return annotated, repeated


def measure_trial(board, probes, check_bores):
    if len({(p["back"], p["padId"] is None) for p in probes}) != 4:
        raise ValueError("Expected accessible and blocked points on both faces")
    centers = []
    if check_bores:
        centers = [
            dict(x=mount["x"], y=mount["y"], back=back, padId=None, bore=True)
            for mount in board["mounts"]
            for back in (False, True)
        ]
    measured, audit = measure(board, probes + centers)
    bores = audit["rays"][len(probes) :]
    audit["rays"] = audit["rays"][: len(probes)]
    audit["boreChecks"] = len(bores)
    if any(not ray.get("openBore") or ray["actual"] is not None for ray in bores):
        raise ValueError("Blocked drill or probeable drill center")
    audit["wrongSurface"] = check_surfaces(probes, audit["rays"])
    return measured, audit


def evaluate(pack, spec, board):
    if board["meshes"] or board["markings"] or board["licence"] != "Unpublished":
        raise ValueError("Unexpected enrichment")
    parts = [part for face in (board, board["back"]) for part in face["parts"]]
    covered = {pad["id"] for part in parts for pad in part.get("copperOnly", ())}
    if covered or "copperOnlySha256" in spec:
        if contacts(board, "copperOnly") != spec.get("copperOnlySha256"):
            raise ValueError("Copper-only pads changed")
    if (
        contacts(board) != spec["contactsSha256"]
        or len(board["mounts"]) != spec["drills"]
        or sum("slot" in m for m in board["mounts"]) != spec["slots"]
    ):
        raise ValueError("Source pads, nets or drills changed")
    expected = expectations(json.loads((pack / "expectations.json").read_bytes()))
    annotated, repeated = check_population(spec, expected, parts)
    probes = json.loads((pack / "probes.json").read_bytes())
    measured, audit = measure_trial(board, probes, spec.get("checkBores", False))
    placements = index_placements(measured, repeated)
    if not expected.keys() <= placements.keys() or any(
        p["reference"] not in annotated and p["reference"] not in repeated for p, _ in measured.values()
    ):
        raise ValueError("Missing or ambiguous trial designator")
    coverage = score(expected, placements)
    visible = {pad["id"] for part in parts for pad in part["pads"]}
    coverage["padIdentities"] = len(visible)
    coverage["additionalCopperIdentities"] = len(covered - visible)
    packages = {p["reference"]: p["package"] for p, _ in measured.values() if p["reference"] in expected}
    distinct = set(packages.values())
    coverage["packages"] = len(distinct)
    coverage["resolvedPackages"] = len(distinct - {packages[ref] for ref in coverage["unresolved"]})
    coverage["critical"] = sorted(set(spec["critical"]) & set(coverage["unresolved"]))
    drawn = {ref for ref, result in placements.items() if result["family"]}
    coverage["optionalDrawn"] = sorted(drawn.intersection(spec.get("optional", [])))
    coverage["unexpected"] = sorted(drawn - expected.keys() - set(coverage["optionalDrawn"]))
    coverage["neutral"] = sorted(ref for ref in drawn if placements[ref]["family"] in ("neutral", "flex"))
    coverage["missing"] = sorted(expected.keys() - drawn)
    coverage["estimatedFinishes"] = dict(Counter(placements[ref]["finish"] for ref in drawn))
    geometry = source_geometry(board)
    regressions = {}
    for key in ("unresolved", "leadGaps", "jointCountDifferences"):
        additional = sorted(set(coverage[key]) - set(spec["knownGaps"][key]))
        if additional:
            regressions[key] = additional
    if geometry != spec["geometrySha256"]:
        regressions["geometry"] = geometry
    return dict(
        coverage=coverage, geometry=geometry, audit=audit, placements=placements, regressions=regressions
    )


def trial(pack):
    spec = json.loads((pack / "trial.json").read_bytes())
    with gzip.open(pack / "board.kicad_pcb.gz") as source:
        raw = source.read(4 * 1024**2 + 1)
    if digest(raw) != spec["sha256"] or digest((pack / "LICENSE").read_bytes()) != spec["licenceSha256"]:
        raise ValueError("Unreviewed source or licence")
    job = subprocess.run(["node", TOOLS / "trial.ts"], input=raw, capture_output=True, timeout=60)
    if job.returncode:
        raise ValueError(job.stderr.decode(errors="replace")[:500])
    data = json.loads(job.stdout)
    board = data["preview"]
    result = dict(
        importMs=data["importMs"],
        source=spec["sha256"],
        layoutVersion=spec["layoutVersion"],
        footprints=spec["footprints"],
        initiallyBlind=spec["initiallyBlind"],
    )
    if isinstance(board, str):
        if board != spec.get("rejection"):
            raise ValueError(board)
        return dict(**result, rejection=board)
    if "rejection" in spec:
        raise ValueError("Previously rejected layout needs new annotations")
    return dict(**result, **evaluate(pack, spec, board))


def main():
    cases = sorted(TOOLS.parent.glob("*/trial.json"))
    if len(cases) != 6:
        sys.exit("Expected six development cases")
    errors = 0
    rules = rules_digest()
    usable = 0
    for case in cases:
        pack = case.parent
        try:
            report = trial(pack)
            if "rejection" in report:
                print(pack.name, "Rejected:", report["rejection"])
            else:
                usable += 1
                scorecard, audit = report["coverage"], report["audit"]
                print(
                    pack.name,
                    f"{scorecard['bodies']}/{scorecard['population']} bodies",
                    f"{scorecard['resolvedAreaMm2'] / scorecard['areaMm2']:.1%} area",
                    f"{scorecard['resolvedPackages']}/{scorecard['packages']} packages",
                    len(audit["rays"]),
                    "probes,",
                    audit["falseContacts"],
                    "wrong,",
                    audit["missedContacts"],
                    "missed,",
                    report["importMs"],
                    "ms",
                )
                if scorecard["critical"]:
                    print("  Critical gaps:", ", ".join(scorecard["critical"]))
                if (
                    audit["falseContacts"]
                    or audit["missedContacts"]
                    or audit["wrongSurface"]
                    or scorecard["unexpected"]
                    or report["regressions"]
                ):
                    print(pack.name, "Review", pack / "reports/trial.json", file=sys.stderr)
                    errors += 1
        except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
            report = dict(error=str(error))
            errors += 1
            print(pack.name, error, file=sys.stderr)
        folder = pack / "reports"
        folder.mkdir(exist_ok=True, mode=0o700)
        (folder / "trial.json").write_text(
            json.dumps(dict(**report, rules=rules), indent=2, sort_keys=True) + "\n"
        )
    print(f"{usable}/{len(cases)} usable development previews")
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
