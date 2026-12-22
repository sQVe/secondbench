"""Score recorded evidence. Missing or altered evidence withholds a pass and never earns one."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
import zlib

from baseline import digest
from blind_checks import points
from blind_inputs import ANNOTATIONS, SLOTS, UNKNOWN, WORKERS, Fault
from blind_inputs import at, cause, check_annotations, folder, inventory, layout, owner, read
from blind_run import HARNESS, RULES, VIEWERS, hashes, identify, records, used
from trial import SIZE_TOLERANCE, lead_rows

REQUIRED = 29
SHARE = 0.90
VIEWS = {(mode, back) for mode in ("Microscope", "Boardview", "3D") for back in (False, True)}
INKED, COLORS = 0.005, 6
CONTACT_ERRORS = ("wrong", "missed", "wrongSurface", "blockedDrills", "wrongDrills", "wrongCenters", "missedCenters")

UNSURE = ("unverifiedCenters", "withheldCenters", "sharedDrills")


def every(*claims):
    """Combine claims that may be unknown: one false claim settles it, then one unknown claim."""
    return False if False in claims else None if None in claims else True


def judge(target, placement):
    """Compare one fitted part. Return its body and its lead arrangement, each None when unknown."""
    kind, size, rows = target["kind"], target["estimatedSizeMm"], target["leadRows"]
    drawn, measured = placement.get("family"), placement.get("size")
    if not measured or drawn in (None, "neutral", "flex", "other"):
        body = False
    else:
        near = size and all(abs(a - b) <= SIZE_TOLERANCE * b for a, b in zip(measured, size, strict=True))
        body = every(kind and drawn == kind, near, placement["back"] == target["back"])
    bends, directions = placement.get("bends", []), placement.get("directions", [])
    # Leads on two adjacent sides form no known arrangement, which isn't the same as showing none.
    found = sorted(Counter(bends).values()) if bends else lead_rows(directions) or (None if directions else [])
    return body, every(body, None if rows is None else rows == found), found


def coverage(expected, placements):
    bodies, unknown, phantom, joints = {}, defaultdict(list), [], []
    leads = defaultdict(Counter)
    for name, target in expected.items():
        rows, placement = target["leadRows"], placements.get(name, {})
        bodies[name], arrangement, found = judge(target, placement)
        for key in UNKNOWN:
            if target[key] is None:
                unknown[key].append(name)
        if sum(len(placement.get(key, [])) for key in ("fallback", "feet", "deposits")) != target["joints"]:
            joints.append(name)
        family = leads[target["family"]]
        family["unknown" if arrangement is None else "total"] += 1
        family["correct"] += arrangement is True
        if rows == []:
            # Showing no leads is an arrangement to get right, but it adds no leads to count.
            phantom += [name] if found != [] else []
            continue
        unsure = rows is None or arrangement is None
        # An uncounted part shows at most one lead for each joint, except on a module's own edges.
        count = sum(rows) if rows else target["joints"]
        family["unboundedLeads"] += rows is None and target["kind"] in ("module", None)
        family["unknownVisible" if unsure else "visible"] += 1
        family["unknownLeads" if unsure else "leads"] += count
        if arrangement:
            family.update(correctVisible=1, correctLeads=count)

    def tally(names):
        sized = [n for n in names if expected[n]["estimatedSizeMm"]]
        areas = {n: math.prod(expected[n]["estimatedSizeMm"]) for n in sized}
        return dict(
            bodies=sum(bodies[n] is True for n in names),
            unknownBodies=sum(bodies[n] is None for n in names),
            population=len(names),
            resolvedAreaMm2=round(sum(area for n, area in areas.items() if bodies[n]), 3),
            unknownAreaMm2=round(sum(area for n, area in areas.items() if bodies[n] is None), 3),
            areaMm2=round(sum(areas.values()), 3),
            unknownSizes=len(names) - len(sized),
        )

    sourced = [n for n in expected if expected[n]["basis"]["size"].split()[0] not in ("estimated", "layout")]
    return dict(
        **tally(list(expected)),
        sourcedSizes=tally(sourced),
        leads={family: dict(counts) for family, counts in leads.items()},
        unresolved=sorted(n for n, right in bodies.items() if right is False),
        undecided=dict(unknown),
        phantomLeads=phantom,
        jointCountDifferences=joints,
    )


def score_contacts(footprints, probes, claims, rays):
    """A contact is wrong when it names a pad that can't be there, whoever's net it shares."""
    planned = points(footprints, probes)
    if [(kind, p["x"], p["y"], p["back"]) for kind, p in planned] != [
        (r["kind"], r["x"], r["y"], r["back"]) for r in rays
    ]:
        raise ValueError("Recorded rays don't match the annotations")
    result = {key: [] for key in CONTACT_ERRORS} | {key: [] for key in UNSURE}
    counts = Counter(kind for kind, _ in planned)
    fitted = claims["expected"].keys() | claims["optional"]
    for (kind, point), ray in zip(planned, rays, strict=True):
        hit, place = tuple(ray["owner"]) if ray["owner"] else None, [point["x"], point["y"], point["back"]]
        found = "/".join(hit or ())
        if kind == "probe":
            want, surface, height = point["pad"] and owner(point["pad"]), point.get("surface"), ray["elevation"]
            if hit and hit != want:
                result["wrong"].append([point["point"], found])
            elif want and not hit:
                result["missed"].append([point["point"]])
            if (surface == "void" and height is not None) or (surface == "body" and not (height or 0) > 0):
                result["wrongSurface"].append([point["point"]])
        elif kind == "drill":
            pins = {(name, number) for name, number in point["owners"] if name in fitted}
            if not ray["openBore"]:
                result["blockedDrills"].append(place)
            if hit and hit not in pins:
                result["wrongDrills"].append([*place, found])
            elif len(pins) > 1:
                result["sharedDrills"].append([*place, found])
        else:
            decided = claims["centers"].get(at(point))
            owners = {owner(point)}
            if decided:
                known = decided["owners"] is not None
                owners = {owner(o) for o in decided["owners"]} if known else owners | set(map(tuple, point["others"]))
                if not known:
                    result["unverifiedCenters"].append([*place, found])
                elif owners and not hit:
                    # The product names no pad where several share a point, so that is neither right nor missed.
                    result["withheldCenters" if len(owners) > 1 else "missedCenters"].append(place)
            if hit and hit not in owners:
                result["wrongCenters"].append([*place, found])
            counts["reachedCenters"] += hit == owner(point)
    return dict(
        result, probes=counts["probe"], drills=counts["drill"] // 2, padCenters=counts["center"],
        reachedCenters=counts["reachedCenters"],
    )


def altered(root, slot, label, record, original):
    """Name whatever no longer matches the run's record."""
    output = folder(root, slot) / "runs" / label
    changed = [name for name, path in used(root, slot, label) if not path.is_file()
               or digest(path.read_bytes()) != record["slots"][slot].get(name)]
    if record["slots"][slot] != original["slots"][slot]:
        changed.append("inputs since the first run")
    evidence = stated(output / "import.json", isolation=dict)
    if "projection" in evidence:
        if digest(gzip.decompress((output / "projection.json.gz").read_bytes())) != evidence["projection"]:
            changed.append("projection")
        for name in ("checks", "views"):
            path = output / f"{name}.json"
            if path.exists() and stated(path, projection=str)["projection"] != evidence["projection"]:
                changed.append(f"projection behind {name}")
    if (output / "views.json").exists():
        views = stated(output / "views.json", scripts=dict, images=dict, views=list, problems=list)
        if views["scripts"] != {name: record["harness"][name] for name in VIEWERS}:
            changed.append("view script")
        if views["chrome"] != record["toolchain"]["chrome"]:
            changed.append("Chrome version")
        changed += [name for name, value in views["images"].items()
                    if not (output / name).is_file() or digest((output / name).read_bytes()) != value]
    return changed


def broken_views(views):
    good = {
        (v["mode"], v["back"])
        for v in views["views"]
        if v["inked"] > INKED and v["colors"] >= COLORS and not v["errors"]
    }
    missing = sorted(f"{mode} {'back' if back else 'front'}" for mode, back in VIEWS - good)
    return missing + [problem[:200] for problem in views["problems"]]


def stated(path, **types):
    """Read an evidence file, whose named fields must have these types."""
    data = read(path)
    if not isinstance(data, dict) or any(not isinstance(data.get(k), kind) for k, kind in types.items()):
        raise ValueError(f"Malformed {path.name}")
    return data


def standalone(output):
    """Return success, failure or unverified with the first reason."""
    if not (output / "import.json").exists():
        return "unverified", "The run stopped during this import" if (output / "started").exists() else "Not run"
    evidence = read(output / "import.json")
    attempts = evidence.get("attempts")
    if not attempts:
        return "unverified", evidence.get("fault", "No import was recorded")
    if "rejection" in attempts[0] or "error" in attempts[0]:
        return "failure", attempts[0].get("rejection") or attempts[0]["error"]
    if len(attempts) != 2 or attempts[0]["sha256"] != attempts[1]["sha256"]:
        return "failure", "A repeated import gave a different result"
    checks, views = (read(p) if (p := output / f"{name}.json").exists() else None for name in ("checks", "views"))
    if checks and "failure" in checks:
        return "failure", checks["failure"]
    if checks and checks["layout"]["issues"]:
        return "failure", "Differs from the layout: " + "; ".join(checks["layout"]["issues"][:3])
    broken = broken_views(views) if views else []
    if broken:
        return "failure", "Blank or failed views: " + "; ".join(broken)
    if not checks or not views:
        return "unverified", "No geometry check" if not checks else "No browser capture"
    return "success", None


def evaluate(root, slot, label, record, original):
    pack, output = folder(root, slot), folder(root, slot) / "runs" / label
    result = dict(slot=slot, standalone="unverified")
    if not (output / "import.json").exists():
        return result | dict(reason=standalone(output)[1])
    changed = altered(root, slot, label, record, original)
    if changed:
        return result | dict(reason="Changed: " + ", ".join(changed))
    status, reason = standalone(output)
    evidence = read(output / "import.json")
    result |= dict(standalone=status, reason=reason, isolation=evidence["isolation"])
    result["importMs"] = [a.get("ms") for a in evidence.get("attempts", [])]
    footprints = inventory(layout(pack / "board.kicad_pcb.gz"))
    inputs = {name: read(output / name) for name in ANNOTATIONS}
    claims = check_annotations(inputs, footprints)
    checks = read(output / "checks.json") if (output / "checks.json").exists() else {}
    result["projected"] = "projection" in evidence
    if "rays" in checks:
        result["contacts"] = score_contacts(footprints, inputs["probes.json"], claims, checks["rays"])
        result["padIdentities"] = checks["layout"]["pads"]
    if status == "unverified" and "rays" not in checks:
        return result
    # A slot that fails to preview still counts every fitted part as missed.
    placements = checks.get("placements", {}) if status != "failure" else {}
    expected = claims["expected"]
    covered = coverage(expected, placements)
    packages = {f["name"]: f["package"] for f in footprints}
    drawn = {name for name, p in placements.items() if p["family"]}
    everything = {packages[name] for name in expected}
    covered |= dict(
        packages=sorted(everything),
        resolvedPackages=sorted(everything - {packages[name] for name in covered["unresolved"]}),
        critical=sorted(set(inputs["population.json"]["critical"]) & set(covered["unresolved"])),
        neutral=sorted(n for n in drawn if placements[n]["family"] in ("neutral", "flex")),
        missing=sorted(expected.keys() - drawn),
        unexpected=sorted(drawn - expected.keys() - claims["optional"]),
    )
    return result | dict(coverage=covered)


def share(right, known, unknown=0):
    """Give the lowest and highest share the unknown claims allow."""
    whole = known + unknown
    return [right / whole, (right + unknown) / whole] if whole else [0.0, 0.0]


def verdict(low, high, complete=True):
    # Neither a missing slot nor an unknown claim can be scored as right or wrong.
    return "unverified" if not complete else "pass" if low >= SHARE else "fail" if high < SHARE else "unverified"


def worst(verdicts):
    return next((v for v in ("fail", "unverified") if v in verdicts), "pass")


def summarize(results, trusted=True):
    counts = Counter(r["standalone"] for r in results)
    scored = [r["coverage"] for r in results if "coverage" in r]
    contacts = [r["contacts"] for r in results if "contacts" in r]
    complete = len(scored) == len(SLOTS)

    def total(rows):
        sums = Counter()
        for row in rows:
            sums.update({k: v for k, v in row.items() if isinstance(v, (int, float))})
        known, area = sums["population"] - sums["unknownBodies"], sums["areaMm2"] - sums["unknownAreaMm2"]
        return dict(
            bodies=[sums["bodies"], sums["population"], *share(sums["bodies"], known, sums["unknownBodies"])],
            areaMm2=[round(sums["resolvedAreaMm2"], 1), round(sums["areaMm2"], 1),
                     *share(sums["resolvedAreaMm2"], area, sums["unknownAreaMm2"])],
            unknownSizes=sums["unknownSizes"],
        )

    totals, sourced = total(scored), total([c["sourcedSizes"] for c in scored])
    families = defaultdict(Counter)
    for c in scored:
        for family, tally in c["leads"].items():
            families[family].update(tally)

    def measured(*counts):
        return [*counts, *share(*counts)]

    # Each list gives the correct, known and unknown count, then the lowest and highest share.
    leads = {
        name: dict(
            arrangements=measured(t["correct"], t["total"], t["unknown"]),
            visible=measured(t["correctVisible"], t["visible"], t["unknownVisible"]),
            individual=measured(t["correctLeads"], t["leads"], t["unknownLeads"]),
            unboundedLeads=t["unboundedLeads"],
        )
        for name, t in sorted(families.items())
    }

    def lead_gate(key):
        verdicts = []
        for family in leads.values():
            _, known, unknown, low, high = family[key]
            if known + unknown:
                bounded = key != "individual" or not family["unboundedLeads"]
                verdicts.append(verdict(low, high, complete and bounded))
        return worst(verdicts or ["unverified"])

    errors = {key: sum(len(c[key]) for c in contacts) for key in CONTACT_ERRORS}
    probed = complete and counts["unverified"] == 0
    probed = probed and all("contacts" in r for r in results if r["standalone"] == "success" or r.get("projected"))
    undecided = sum(len(c["unverifiedCenters"]) for c in contacts)
    separate = all(set(r.get("isolation", {}).values()) == {"pass"} for r in results)
    reachable = counts["success"] + counts["unverified"] >= REQUIRED
    area = verdict(*totals["areaMm2"][2:], complete)
    gates = dict(
        standalone="pass" if counts["success"] >= REQUIRED else "unverified" if reachable else "fail",
        bodies=verdict(*totals["bodies"][2:], complete),
        # An unknown size has no upper limit, so it could move the share of area either way.
        area="unverified" if totals["unknownSizes"] else area,
        leadArrangements=lead_gate("arrangements"),
        visibleLeadArrangements=lead_gate("visible"),
        contacts="fail" if any(errors.values()) else "pass" if probed and not undecided else "unverified",
        isolation="pass" if separate else "unverified",
    )
    strict = lead_gate("individual")
    primary = worst(gates.values()) if trusted else "unverified"
    return dict(
        slots=dict(counts),
        gates=gates | dict(additionalLeadCounts=strict),
        result=worst([primary, strict]) if trusted else "unverified",
        resultWithoutLeadCounts=primary,
        **totals,
        sourcedSizesOnly=sourced,
        leads=leads,
        contactErrors=errors,
        **{key: sum(len(c[key]) for c in contacts) for key in UNSURE},
        **{k: sum(c[k] for c in contacts) for k in ("probes", "drills", "padCenters", "reachedCenters")},
        padIdentities=sum(r.get("padIdentities", 0) for r in results),
        packages=[len({p for c in scored for p in c[key]}) for key in ("resolvedPackages", "packages")],
        **{key: sum(len(c[key]) for c in scored)
           for key in ("neutral", "missing", "unexpected", "critical", "phantomLeads", "jointCountDifferences")},
        undecidedClaims={key: sum(len(c["undecided"].get(key, [])) for c in scored) for key in UNKNOWN},
        unscored=[r["slot"] for r in results if "coverage" not in r],
    )


def score_run(root, label, approved):
    """Score one run against the first run's seal."""
    found, originals = records(root, label), records(root, "first")
    if not found:
        raise ValueError("Nothing was recorded for this run")
    sealed = [record for record in originals.values() if identify(record) == approved]
    readable = [record for record in (sealed or list(originals.values())) if isinstance(record, dict)]
    if not readable:
        raise ValueError("The first run has no readable record")
    original = readable[0]
    record = original if label == "first" else next((r for r in found.values() if isinstance(r, dict)), {})
    reasons = []
    if not sealed or any(other != original for other in originals.values()):
        reasons.append("The first run doesn't carry this seal in every slot")
    if any(other != record for other in found.values()) or label != "first" and record.get("first") != approved:
        reasons.append("This run mixes records or follows another first run")
    if hashes(HARNESS) != record.get("harness"):
        reasons.append("The harness changed after this run")
    if not hashes(RULES) == record.get("rules") == original.get("rules"):
        reasons.append("The scoring rules changed after the seal")

    def result(slot):
        if slot not in found:
            return dict(slot=slot, standalone="unverified", reason="Not run")
        try:
            return evaluate(root, slot, label, record, original)
        except Fault as error:
            return dict(slot=slot, standalone="unverified", reason=f"Harness fault: {error}", fault=True)
        except (ValueError, LookupError, TypeError, AttributeError, OSError, EOFError, zlib.error) as error:
            return dict(slot=slot, standalone="unverified", reason=f"Unusable evidence: {cause(error)}")

    with ThreadPoolExecutor(WORKERS) as pool:
        results = list(pool.map(result, SLOTS))
    files = {
        str(path.relative_to(root)): digest(path.read_bytes())
        for slot in found
        for path in sorted((folder(root, slot) / "runs" / label).iterdir())
    }
    summary = summarize(results, trusted=not reasons)
    return results, dict(
        run=label,
        blind=label == "first",
        seal=approved,
        record=identify(record),
        evidence=digest(json.dumps(files, sort_keys=True).encode()),
        harness=digest(json.dumps(record.get("harness"), sort_keys=True).encode()),
        rules=digest(json.dumps(record.get("rules"), sort_keys=True).encode()),
        changedProduct=record.get("product", {}).get("changed"),
        distrusted=reasons,
        **summary,
    )
