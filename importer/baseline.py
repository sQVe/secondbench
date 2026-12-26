"""Measure standalone and enriched imports of the same layout without publishing either."""

import argparse
from collections import Counter
import json
from pathlib import Path
import platform
import subprocess
import sys
import time

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from trial_rules import digest

MODES = ("standalone", "enriched")
VERSION = 2


def rules_digest():
    root = TOOLS.parent
    files = [*TOOLS.glob("*.py"), TOOLS / "import.sh", TOOLS / "components.json",
             TOOLS / "measure.ts", TOOLS / "audit.ts", root / "src/core/board.ts", root / "pnpm-lock.yaml"]
    files.extend(p for p in (root / "src/ui/render").glob("*.ts") if not p.name.endswith(".test.ts"))
    return digest(json.dumps([(str(p.relative_to(root)), digest(p.read_bytes()))
                              for p in sorted(files)]).encode())


def expectations(data):
    result = {}
    for group in data:
        width, height = group["estimatedSizeMm"]
        if min(width, height) <= 0 or group["joints"] < 0 or not group["references"]:
            raise ValueError("Invalid population annotation")
        for ref in group["references"]:
            if ref in result:
                raise ValueError(f"Duplicate expectation for {ref}")
            result[ref] = {k: v for k, v in group.items() if k != "references"}
    return result


def source_geometry(board):
    def pads(face):
        # Slotted drill contours are already included in board["mounts"].
        return sorted(
            (
                p["id"],
                p["net"],
                p["number"],
                p["x"],
                p["y"],
                p["drill"],
                p["outline"],
                *([p["exposed"]] if "exposed" in p else []),
            )
            for part in face["parts"]
            for p in part["pads"]
        )

    def face(side):
        return [pads(side), side["copper"], side["openings"], side["silk"], side["vias"]]

    data = [board["outline"], board["mounts"], board["thickness"], face(board), face(board["back"])]
    if "milling" in board:
        data.append(board["milling"])
    return digest(json.dumps(data, sort_keys=True).encode())


def measure(board, probes):
    command = ["node", TOOLS / "measure.ts"]
    run = subprocess.run(
        command, input=json.dumps(dict(board=board, probes=probes)).encode(), capture_output=True, timeout=90
    )
    if run.returncode:
        raise ValueError("Renderer measurement failed: " + run.stderr.decode(errors="replace")[:500])
    measurement = json.loads(run.stdout)
    measured = {}
    opposite = {}
    for face, results in zip((board, board["back"]), measurement["faces"], strict=True):
        for part, result in zip(face["parts"], results, strict=True):
            if part["mounted"]:
                measured[part["footprintId"]] = (part, result)
            elif "estimatedTail" in part:
                opposite[part["footprintId"]] = result
    for key, other in opposite.items():
        _, owner = measured[key]
        for field in ("fallback", "feet", "deposits", "directions"):
            owner[field].extend(other[field])
    audit = measurement["audit"]
    audit["falseContacts"] = sum(r["actual"] is not None and r["actual"] != r["padId"] for r in audit["rays"])
    audit["missedContacts"] = sum(r["actual"] is None and r["padId"] is not None for r in audit["rays"])
    return measured, audit


def body_outcome(fp, part, assets, family):
    if fp["dnp"]:
        return "dnp"
    if assets:
        return "step"
    if family in ("neutral", "flex"):
        return "neutral-envelope"
    if family:
        return "procedural"
    if part.get("pads"):
        return "pads-only"
    if part:
        return "layout-only"
    return "omitted"


def describe(fp, placement, expected, meshes):
    part, measured = placement or ({}, {})
    assets = [meshes[key] for key in part.get("models", [])]
    family = measured.get("family")
    body = body_outcome(fp, part, assets, family)
    issues = []
    if expected and body not in ("step", "procedural"):
        issues.append("missing-body")
    if not expected and body in ("step", "procedural"):
        issues.append("unexpected-body")
    for model in fp["models"]:
        if model["status"] in ("conversion-failed", "incomplete"):
            issues.append("model-fallback")
        elif model["status"] == "unresolved":
            issues.append("unresolved-model")
        elif model.get("match") == "unique-filename":
            issues.append("filename-substitution")
    feet = measured.get("feet", [])
    fallback = measured.get("fallback", [])
    target = expected["joints"] if expected else 0
    deposits = measured.get("deposits", [])
    if len(feet) + len(fallback) + len(deposits) != target:
        issues.append("joint-count")
    if measured.get("conflict"):
        issues.append("footprint-conflict")
    if expected and family and body != "neutral-envelope" and expected["kind"] != family:
        issues.append("family-conflict")
    if expected and expected["family"] == "led":
        issues.append("review-led-material")
    if measured.get("terminals") == "geometry":
        lead = "geometry"
    elif measured.get("terminals") == "reviewed-finish":
        lead = "reviewed-finish"
    elif fallback:
        lead = "package"
    else:
        lead = "unresolved" if target else "not-required"
    role = part.get("layout", {}).get("role", "unknown")
    if body == "omitted":
        reason = "no exposed pads or resolved model"
    elif body == "layout-only":
        reason = role if role != "unknown" else "no exposed pads or resolved model"
    elif body == "neutral-envelope":
        reason = "partial fabrication outline"
    elif body == "pads-only":
        reason = role if role != "unknown" else ("unresolved package" if expected else "no body expected")
    else:
        reason = measured.get("evidence") or body
    estimate = dict(estimate=part["fit"]) if measured.get("evidence") else {}
    return dict(**fp, **estimate, expected=expected, body=body, reason=reason, resolvedFamily=family,
                assets=[a["file"] for a in assets], leads=lead, marking=measured.get("marking"),
                material=measured.get("finish"), materialSource="estimated" if assets or family else None,
                estimatedTint=any("estimatedColors" in a for a in assets),
                solder=dict(expected=target, matchedFeet=feet, procedural=fallback, visualOnly=deposits), issues=sorted(set(issues)))


def summarize(rows):
    population = [r for r in rows if r["expected"]]
    bodies = [r for r in population if r["body"] in ("step", "procedural")]

    resolved = [r for r in bodies if "family-conflict" not in r["issues"]]
    unresolved = [r for r in population if "missing-body" in r["issues"] or "family-conflict" in r["issues"]]

    def area(items):
        sizes = (r["expected"]["estimatedSizeMm"] for r in items)
        return round(sum(w * h for w, h in sizes), 3)

    def packages(items):
        return {r["package"] for r in items}

    return dict(footprints=len(rows), outcomes=dict(Counter(r["body"] for r in rows)),
                drawnBodies=len(bodies), bodies=len(resolved), population=len(population),
                resolvedPackages=len(packages(population) - packages(unresolved)),
                packages=len(packages(population)), resolvedAreaMm2=area(resolved), areaMm2=area(population),
                models=dict(Counter(m["status"] for r in rows for m in r["models"])),
                markings=dict(Counter(r["marking"]["source"] for r in rows if r["marking"])),
                visualOnly=sum(len(r["solder"]["visualOnly"]) for r in rows),
                joints=sum(len(r["solder"]["matchedFeet"]) + len(r["solder"]["procedural"]) + len(r["solder"]["visualOnly"]) for r in rows),
                expectedJoints=sum(r["solder"]["expected"] for r in rows),
                issues=dict(sorted(Counter(issue for r in rows for issue in r["issues"]).items())))


def report(pack, mode, rules):
    start = time.monotonic()
    run = subprocess.run(["sh", TOOLS / "import.sh", pack, mode], capture_output=True, timeout=180)
    elapsed = round((time.monotonic() - start) * 1000)
    if run.returncode:
        raise ValueError(run.stderr.decode(errors="replace")[-500:])
    job = json.loads(run.stdout)
    board = job["board"]
    if job["mode"] != mode or job["source"] != digest((pack / "board.kicad_pcb").read_bytes()):
        raise ValueError("Wrong import mode or source revision")
    if mode == "standalone" and (job["catalog"] or job["markings"] or board["meshes"] or board["markings"]):
        raise ValueError("Standalone import consumed optional assets")
    annotation = (pack / "expectations.json").read_bytes()
    expected = expectations(json.loads(annotation))
    inventory = sorted(job["inventory"], key=lambda fp: fp["id"])
    refs = Counter(fp["reference"] for fp in inventory)
    if any(refs[ref] != 1 for ref in expected) or len({fp["id"] for fp in inventory}) != len(inventory):
        raise ValueError("Missing or ambiguous reference in population or duplicate footprint ID")
    samples = (pack / "probes.json").read_bytes()
    probes = json.loads(samples)
    if not isinstance(probes, list) or not all(isinstance(p, dict) for p in probes):
        raise ValueError("Invalid probe annotations")
    if not any(p.get("padId") for p in probes) or not any(p.get("padId") is None for p in probes):
        raise ValueError("Expected both accessible contacts and blocked probe samples")
    measured, audit = measure(board, probes)
    rows = [describe(fp, measured.get(fp["id"]), expected.get(fp["reference"]), board["meshes"])
            for fp in inventory]
    if mode == "enriched":
        for face in (board, board["back"]):
            for part in face["parts"]:
                del part["footprintId"]
        if board != json.loads((pack / "board.json").read_text()):
            raise ValueError("Enriched extraction differs from published pack")
    return dict(version=VERSION, mode=mode, pack=pack.name, source=job["source"], rules=rules,
                annotations=digest(annotation), probes=digest(samples), catalog=job["catalog"], markings=job["markings"],
                kicad=job["kicad"], node=subprocess.check_output(["node", "-v"], text=True).strip(),
                extractionMs=elapsed, extractorMaxRssKiB=job["extractorMaxRssKiB"],
                python=platform.python_version(), totalMs=round((time.monotonic() - start) * 1000), geometry=source_geometry(board),
                finishes=[board["finish"],board["back"]["finish"]], summary=summarize(rows), audit=audit, footprints=rows)


def snapshot(report):
    # Exclude machine and timing details. Keep individual failures visible in a normal git diff.
    failures = {r["id"]: dict(reference=r["reference"], issues=r["issues"])
                for r in report["footprints"] if r["issues"]}
    outcomes = digest(json.dumps(report["footprints"], sort_keys=True).encode())
    return dict(summary=report["summary"], finishes=report.get("finishes", []), audit=report["audit"], failures=failures, geometry=report["geometry"],
                outcomesSha256=outcomes, version=report["version"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--record", action="store_true", help="write reviewed pack baselines")
    options = parser.parse_args()
    rules = rules_digest()
    errors = 0
    print("Board       Mode        Bodies   Packages    Area mm²       Joints   ms    Max RSS KiB")
    packs = sorted((TOOLS.parent / "boards").glob("*/pack.json"))
    if not packs:
        sys.exit("No published board packs found")
    for manifest in packs:
        pack = manifest.parent
        folder = pack / "reports"
        folder.mkdir(exist_ok=True, mode=0o700)
        pair = {}
        for mode in MODES:
            path = folder / (mode + ".json")
            try:
                result = report(pack, mode, rules)
                audit = result["audit"]
                if audit["falseContacts"]:
                    print(pack.name, mode, "False probe contact", file=sys.stderr)
                    errors += 1
                else:
                    pair[mode] = snapshot(result)
                s = result["summary"]
                print(f"{pack.name:11} {mode:11} {s['bodies']:2}/{s['population']:<5} "
                      f"{s['resolvedPackages']:2}/{s['packages']:<6} {s['resolvedAreaMm2']:6.1f}/{s['areaMm2']:<7.1f} "
                      f"{s['joints']:2}/{s['expectedJoints']:<4} {result['extractionMs']:5} {result['extractorMaxRssKiB']:9}")
                faces = (audit["front"], audit["back"])
                print("   Probes", len(audit["rays"]), "false", audit["falseContacts"],
                      "missed", audit["missedContacts"], "possible collisions", sum(len(f["collisions"]) for f in faces),
                      "overhangs", sum(len(f["overhangs"]) for f in faces))
                for r in result["footprints"]:
                    if r["issues"]:
                        print("  ", r["reference"], ", ".join(r["issues"]))
            except (ValueError, OSError, subprocess.SubprocessError) as error:
                errors += 1
                result = dict(version=VERSION, pack=pack.name, mode=mode, error=str(error))
                print(pack.name, mode, error, file=sys.stderr)
            path.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n")
        if len(pair) != len(MODES):
            continue
        if pair["standalone"]["geometry"] != pair["enriched"]["geometry"]:
            errors += 1
            print(pack.name, "Layout or contact identity changed between modes", file=sys.stderr)
            continue
        baseline = pack / "baseline.json"
        if options.record:
            baseline.write_text(json.dumps(pair, indent=2, sort_keys=True) + "\n")
            continue
        try:
            reviewed = json.loads(baseline.read_text()) if baseline.exists() else None
        except (ValueError, OSError) as error:
            print(pack.name, "Unreadable baseline:", error, file=sys.stderr)
            errors += 1
            continue
        if reviewed != pair:
            print(pack.name, "Baseline changed or missing. Review both reports.", file=sys.stderr)
            errors += 1
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
