"""Score recorded evidence. Missing or altered evidence withholds a pass and never earns one."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
import random
from statistics import median

from blind_inputs import ANNOTATIONS, ODD, SLOTS, WORKERS, Fault
from blind_inputs import at, cause, check_annotations, folder, inventory, layout, left_out, owner, points, read
from blind_inputs import withheld
from blind_limits import (
    ALONE_BOARDS, ALONE_PARTS, COLORS, FAMILY_UNSETTLED_LIMIT, GROUPS, INKED, REQUIRED, SHARE, SIDE_LIMIT,
    SIZE_TOLERANCE, UNSETTLED_LIMIT,
)
from blind_run import HARNESS, RULES, VIEWERS
from blind_run import evidence, hashes, identify, import_fault, kept, picture, records, repair_record, repaired
from blind_run import tool_faults, used
from trial_rules import digest, lead_rows

GROUP = {family: name for name, families in GROUPS.items() for family in families}
LEFTOVERS = "leftovers"
COMMON = ("resistor", "capacitor")
RESAMPLES, RANGE, SEED = 4000, 0.95, 2
LEAD_GATES = ("leadArrangements", "visibleLeadArrangements", "individualLeads")
VIEWS = {(mode, back) for mode in ("Microscope", "Boardview", "3D") for back in (False, True)}
CONTACT_ERRORS = ("wrong", "missed", "wrongSurface", "blockedDrills", "wrongDrills", "wrongCenters", "missedCenters")
UNSURE = ("withheldCenters", "sharedDrills")
ISOLATED = dict(workers="pass", sessions="pass")
NOTHING, NUMBER = type(None), (int, float)
PLACEMENT = dict.fromkeys(("bends", "directions", "feet", "fallback", "deposits"), list)
PLACEMENT |= dict(back=bool, family=(str, NOTHING), size=(list, NOTHING))
RAY = dict(kind=str, owner=(list, NOTHING), elevation=(*NUMBER, NOTHING), openBore=(bool, NOTHING))
VIEW = dict(mode=str, back=bool, inked=NUMBER, colors=int, errors=list)


def judge(target, placement):
    """Compare one fitted part. Return whether its body and its lead rows are right, with the drawn rows."""
    kind, size, rows = target["kind"], target["estimatedSizeMm"], target["leadRows"]
    drawn, measured = placement.get("family"), placement.get("size")
    # An estimate of "other" is a guess that names nothing. From a user it says that no listed kind fits.
    vague = drawn in (None, "neutral", "flex") or (drawn == "other" and not placement.get("answered"))
    if not measured or vague:
        body = False
    else:
        near = size and all(abs(a - b) <= SIZE_TOLERANCE * b for a, b in zip(measured, size, strict=True))
        body = bool(near) and drawn == kind and (bool(target["sideNotInFile"]) or placement["back"] == target["back"])

    def drawn_rows(key):
        bends, directions = placement.get(key, []), placement.get("directions", [])
        # Leads on two adjacent sides form no known arrangement, which isn't the same as showing none.
        return sorted(Counter(bends).values()) if bends else lead_rows(directions) or (None if directions else [])

    found = drawn_rows("bends")
    # Older evidence lists only the pins outside a socket's walls.
    whole = drawn_rows("bendsWithSocketPins") if "bendsWithSocketPins" in placement or not placement else None
    right = body and rows is not None and rows == found
    return body, right, body and rows is not None and rows == whole, found


def coverage(expected, placements):
    parts, phantom, joints = [], [], []
    for name, target in expected.items():
        placement, unsettled = placements.get(name, {}), target["unsettled"] or {}
        body, leads, socketed, found = judge(target, placement)
        # A claim that turns into a miss still needs a weight, so the annotator bounds it.
        size = target["estimatedSizeMm"] or unsettled["size"]["atMost"]
        shown = unsettled["leads"]["atMost"] if target["leadRows"] is None else sum(target["leadRows"])
        parts.append(dict(name=name, family=target["family"], body=body, leads=leads, leadsWithSocketPins=socketed,
                          areaMm2=math.prod(size), visibleLeads=shown))
        if sum(len(placement.get(key, [])) for key in ("fallback", "feet", "deposits")) != target["joints"]:
            joints.append(name)
        if target["leadRows"] == [] and found != []:
            phantom.append(name)
    return dict(
        parts=parts,
        leftOut=left_out(expected),
        unresolved=sorted(part["name"] for part in parts if not part["body"]),
        phantomLeads=phantom,
        jointCountDifferences=joints,
        socketPins=all("bendsWithSocketPins" in placement for placement in placements.values()),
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
                owners = {owner(o) for o in decided["owners"]}
                if owners and not hit:
                    # The product names no pad where several share a point, so that is neither right nor missed.
                    result["withheldCenters" if len(owners) > 1 else "missedCenters"].append(place)
            if hit and hit not in owners:
                result["wrongCenters"].append([*place, found])
            counts["reachedCenters"] += hit == owner(point)
    return dict(
        result, probes=counts["probe"], drills=counts["drill"] // 2, padCenters=counts["center"],
        reachedCenters=counts["reachedCenters"],
    )


def mended(digests, repair):
    """Give the tools' digests under the seal, with those that a repair replaced."""
    tools = repair["tools"] if repair else {}
    return {name: tools[name][1] if name in tools else value for name, value in digests.items()}


def altered(root, slot, label, record, original, repair):
    """Name whatever no longer matches the run's record."""
    output = folder(root, slot) / "runs" / label
    changed = [name for name, path in used(root, slot, label) if not path.is_file()
               or digest(path.read_bytes()) != record["slots"][slot].get(name)]
    if record["slots"][slot] != original["slots"][slot]:
        changed.append("inputs since the first run")
    imported = attempted(output)
    attempts = imported.get("attempts")
    # An import without an answer has nothing to check or draw, so such a file means that its record is gone.
    later = [name for name in ("projection.json.gz", "checks.json", "views.json") if (output / name).exists()]
    if "fault" in imported and (later or any(output.glob("*.png"))):
        changed.append("no recorded import behind its results")
    if attempts and "projection" not in imported and not {"rejection", "error"} & attempts[0].keys():
        changed.append("no recorded projection")
    if "projection" in imported:
        if digest(gzip.decompress((output / "projection.json.gz").read_bytes())) != imported["projection"]:
            changed.append("projection")
        for name in ("checks", "views"):
            path = output / f"{name}.json"
            if path.exists() and stated(path, projection=str)["projection"] != imported["projection"]:
                changed.append(f"projection behind {name}")
    if (output / "views.json").exists():
        views = read_views(output)
        redrawn = repair and "views" in repair["filled"].get(slot, ())
        harness = mended(record["harness"], repair if redrawn else None)
        if views["scripts"] != {name: harness[name] for name in VIEWERS}:
            changed.append("view script")
        if views["chrome"] != record["toolchain"]["chrome"]:
            changed.append("Chrome version")
        changed += [f"no recorded {name}" for name in sorted({*map(picture, views["views"])} - views["images"].keys())]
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


def typed(data, name, **types):
    """Return a record whose named fields must all be there with these types."""
    if not isinstance(data, dict) or any(k not in data or not isinstance(data[k], kind) for k, kind in types.items()):
        raise ValueError(f"Malformed {name}")
    return data


def stated(path, **types):
    return typed(read(path), path.name, **types)


def attempted(output):
    """Read the import's record, or the note that it started if it never ended."""
    if not (output / "import.json").exists():
        return stated(output / "started", isolation=dict) | dict(fault=import_fault(output))
    found = stated(output / "import.json", isolation=dict)
    if "fault" in found:
        return typed(found, "import.json", fault=str)
    for attempt in typed(found, "import.json", attempts=list)["attempts"] or [None]:
        typed(attempt, "import.json", sha256=str)
    return found


def read_checks(output):
    path = output / "checks.json"
    if not path.exists():
        return None
    checks = stated(path, projection=str)
    if "failure" in checks:
        return typed(checks, path.name, failure=str)
    typed(checks, path.name, layout=dict, placements=dict, rays=list)
    typed(checks["layout"], path.name, issues=list, pads=int)
    for placement in checks["placements"].values():
        typed(placement, path.name, **PLACEMENT)
    for ray in checks["rays"]:
        typed(ray, path.name, **RAY)
    return checks


def read_views(output):
    path = output / "views.json"
    if not path.exists():
        return None
    views = stated(path, scripts=dict, images=dict, views=list, problems=list, chrome=str)
    for view in views["views"]:
        typed(view, path.name, **VIEW)
    return views


def standalone(output):
    """Return success, failure or unverified with the first reason."""
    if not (output / "started").exists() and not (output / "import.json").exists():
        return "unverified", "Not run"
    found = attempted(output)
    if "fault" in found:
        # It had its one import, and that gave no board.
        return "failure", f"No import: {found['fault']}"
    attempts = found["attempts"]
    if "rejection" in attempts[0] or "error" in attempts[0]:
        return "failure", attempts[0].get("rejection") or attempts[0]["error"]
    if len(attempts) != 2 or attempts[0]["sha256"] != attempts[1]["sha256"]:
        return "failure", "A repeated import gave a different result"
    checks, views = read_checks(output), read_views(output)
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


def import_trouble(output):
    """Name an import that stopped, gave no answer or gave two different ones, with the reason."""
    found = attempted(output)
    if "fault" in found:
        return "unanswered" if (output / "import.json").exists() else "stopped", found["fault"]
    if len({attempt["sha256"] for attempt in found["attempts"]}) != 1:
        first, *others = [a.get("rejection") or a.get("error") or "a board" for a in found["attempts"]]
        return "disagreeing", f"First {first}, then {', '.join(others)}"
    return None


def evaluate(root, slot, label, record, original, repair=None):
    pack, output = folder(root, slot), folder(root, slot) / "runs" / label
    result = dict(slot=slot, standalone="unverified")
    if not (output / "started").exists() and not (output / "import.json").exists():
        return result | dict(reason=standalone(output)[1])
    if trouble := import_trouble(output):
        result["import"] = trouble
    changed = altered(root, slot, label, record, original, repair)
    if changed:
        return result | dict(reason="Changed: " + ", ".join(changed))
    status, reason = standalone(output)
    imported = attempted(output)
    result |= dict(standalone=status, reason=reason, isolation=imported["isolation"])
    result["importMs"] = [a.get("ms") for a in imported.get("attempts", [])]
    footprints = inventory(layout(pack / "board.kicad_pcb.gz"))
    inputs = {name: read(output / name) for name in ANNOTATIONS}
    claims = check_annotations(inputs, footprints)
    checks = read_checks(output) or {}
    result["withheld"] = withheld(inputs["population.json"], claims)
    result["projected"] = "projection" in imported
    if status == "failure" and not result["projected"]:
        # The gate allows a board that fails to import, so its points are listed and aren't errors.
        result["notProbed"] = len(inputs["probes.json"])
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


def settle(parts):
    """Choose which claims leave the count. Name order decides, so nobody chooses."""
    sizes, used, out = Counter(part["family"] for part in parts), Counter(), defaultdict(set)
    for part in sorted(parts, key=lambda part: (part["slot"], part["name"])):
        family = "family", part["family"]
        for claim in sorted(part["claims"]):
            if claim == "side":
                spent = {"side": (len(parts), SIDE_LIMIT)}
            else:
                spent = {
                    "unsettled": (len(parts), UNSETTLED_LIMIT),
                    family: (sizes[part["family"]], FAMILY_UNSETTLED_LIMIT),
                }
            if all((used[key] + 1) / whole <= limit for key, (whole, limit) in spent.items()):
                used.update(spent.keys())
                out[part["slot"], part["name"]].add(claim)
    return out


def tally(parts, out, leads="leads"):
    """List what each part adds to each number: its slot, its family, whether it is right and its weight.

    A left-out claim weighs nothing, but its part still counts towards the size of its family.
    """
    found = {key: [] for key in ("bodies", "area", *LEAD_GATES)}
    for part in parts:
        place, gone = (part["slot"], part["family"]), out.get((part["slot"], part["name"]), set())
        sided = "side" not in part["claims"].keys() - gone
        body, right = part["body"] and sided, part[leads] and sided
        found["bodies"].append((*place, body, 1))
        found["area"].append((*place, body, 0 if "size" in gone else part["areaMm2"]))
        counted = "leads" not in gone
        found["leadArrangements"].append((*place, right, int(counted)))
        if part["visibleLeads"]:
            found["visibleLeadArrangements"].append((*place, right, int(counted)))
            found["individualLeads"].append((*place, right, part["visibleLeads"] * counted))
    return found


def share(entries):
    """Give the right weight, the whole weight and their unrounded ratio."""
    right, whole = (math.fsum(e[3] for e in entries if keep(e)) for keep in (lambda e: e[2], lambda e: True))
    return right, whole, right / whole if whole else None


def verdict(entries, complete=True):
    # A missing slot could move a share either way.
    ratio = share(entries)[2]
    return "unverified" if not complete or ratio is None else "pass" if ratio >= SHARE else "fail"


def worst(verdicts):
    return next((v for v in ("fail", "unverified") if v in verdicts), "pass")


def shown(entries):
    right, whole, ratio = share(entries)
    return [round(right, 1), round(whole, 1), ratio and round(ratio, 4)]


def units(entries):
    """Judge a large family alone, and pool the others so that every part is judged once."""
    families, pools = defaultdict(list), defaultdict(list)
    for entry in entries:
        families[entry[1]].append(entry)
    alone = {
        name: found for name, found in families.items()
        if len(found) >= ALONE_PARTS and len({slot for slot, *_ in found}) >= ALONE_BOARDS
    }
    for name in families.keys() - alone.keys():
        pools[GROUP[name]] += families[name]
    left = [entry for found in pools.values() if len(found) < ALONE_PARTS for entry in found]
    grouped = {f"group: {name}": found for name, found in pools.items() if len(found) >= ALONE_PARTS}
    return alone | grouped | ({f"group: {LEFTOVERS}": left} if left else {}), families


def judge_leads(entries, complete):
    judged, families = units(entries)
    # Every claim of a small unit can be left out, and then nothing is left to judge.
    judged = {name: found for name, found in judged.items() if share(found)[1]}
    verdicts = {name: verdict(found, complete) for name, found in judged.items()}
    return worst(verdicts.values() or ["unverified"]), dict(
        judged={name: [*shown(judged[name]), verdicts[name]] for name in sorted(judged)},
        families={name: shown(families[name]) for name in sorted(families)},
        pooledBelowTarget=sorted(name for name in families.keys() - judged.keys() if verdict(families[name]) == "fail"),
    )


def judge_parts(found, complete):
    """Return the verdict on each number, with its counts."""
    gates = {key: verdict(found[key], complete) for key in ("bodies", "area")}
    counts = {key: shown(found[key]) for key in found}
    leads = {}
    for key in LEAD_GATES:
        gates[key], leads[key] = judge_leads(found[key], complete)
    return dict(gates=gates, counts=counts, leads=leads)


def spread(found, imported):
    """Give each number its range over redrawn sets of whole boards. None of this decides a gate."""
    chosen = found | dict(
        bodiesWithoutResistorsAndCapacitors=[e for e in found["bodies"] if e[1] not in COMMON],
        bodiesOnImportedBoards=[e for e in found["bodies"] if e[0] in imported],
    )
    slots = sorted({slot for slot, *_ in found["bodies"]})
    chance = random.Random(SEED)
    draws = [chance.choices(slots, k=len(slots)) for _ in range(RESAMPLES)] if slots else []

    def limits(measure):
        values = sorted(value for draw in draws if (value := measure(draw)) is not None)
        ends = [(1 - RANGE) / 2, (1 + RANGE) / 2]
        return [round(values[min(int(end * len(values)), len(values) - 1)], 4) for end in ends] if values else None

    result = {}
    for name, entries in chosen.items():
        boards = defaultdict(list)
        for entry in entries:
            boards[entry[0]].append(entry)
        sums = {slot: share(boards[slot])[:2] for slot in slots}

        def ratio(draw, sums=sums):
            whole = sum(sums[slot][1] for slot in draw)
            return sum(sums[slot][0] for slot in draw) / whole if whole else None

        result[name] = [*shown(entries), limits(ratio)]
        if name == "bodies" and slots:
            each = {slot: right / whole for slot, (right, whole) in sums.items()}
            middle = round(median(each.values()), 4)
            result["bodiesOnTheMiddleBoard"] = [middle, limits(lambda draw, each=each: median(each[s] for s in draw))]
    return result


def summarize(results, trusted=True):
    counts = Counter(r["standalone"] for r in results)
    scored = [r["coverage"] for r in results if "coverage" in r]
    contacts = [r["contacts"] for r in results if "contacts" in r]
    complete = len(scored) == len(SLOTS)
    parts = [
        part | dict(slot=r["slot"], claims=r["coverage"]["leftOut"].get(part["name"], {}))
        for r in results if "coverage" in r for part in r["coverage"]["parts"]
    ]
    out = settle(parts)
    found = tally(parts, out)
    main, stricter = judge_parts(found, complete), judge_parts(tally(parts, {}), complete)
    socketed = scored and all(c["socketPins"] for c in scored)
    pinned = tally(parts, out, "leadsWithSocketPins")
    imported = {r["slot"] for r in results if r.get("projected")}

    errors = {key: sum(len(c[key]) for c in contacts) for key in CONTACT_ERRORS}
    probed = complete and counts["unverified"] == 0
    probed = probed and all("contacts" in r for r in results if r["standalone"] == "success" or r.get("projected"))
    separate = all(r.get("isolation") == ISOLATED for r in results)
    reachable = counts["success"] + counts["unverified"] >= REQUIRED
    gates = dict(
        main["gates"],
        standalone="pass" if counts["success"] >= REQUIRED else "unverified" if reachable else "fail",
        contacts="fail" if any(errors.values()) else "pass" if probed else "unverified",
        isolation="pass" if separate else "unverified",
    )
    return dict(
        slots=dict(counts),
        gates=gates,
        result=worst(gates.values()) if trusted else "unverified",
        counts=main["counts"],
        leads=main["leads"],
        # The same numbers with every left-out claim counted as wrong. They decide nothing.
        stricter=stricter,
        # The lead counts if the pins inside upward sockets were visible. They decide nothing either.
        withSocketPins={key: shown(pinned[key]) for key in LEAD_GATES[:2]} if socketed else None,
        leftOutClaims=[
            dict(detail, slot=part["slot"], name=part["name"], claim=claim,
                 counted="left out" if claim in out[part["slot"], part["name"]] else "miss, over the limit")
            for part in sorted(parts, key=lambda part: (part["slot"], part["name"]))
            for claim, detail in sorted(part["claims"].items())
        ],
        withheld={r["slot"]: {k: r["withheld"][k] for k in ("counts", "optional", "dropped")}
                  for r in results if "withheld" in r},
        besideTheGates=spread(found, imported),
        contactErrors=errors,
        **{key: sum(len(c[key]) for c in contacts) for key in UNSURE},
        **{k: sum(c[k] for c in contacts) for k in ("probes", "drills", "padCenters", "reachedCenters")},
        padIdentities=sum(r.get("padIdentities", 0) for r in results),
        packages=[len({p for c in scored for p in c[key]}) for key in ("resolvedPackages", "packages")],
        **{key: sum(len(c[key]) for c in scored)
           for key in ("neutral", "missing", "unexpected", "critical", "phantomLeads", "jointCountDifferences")},
        imports={kind: {r["slot"]: r["import"][1] for r in results if "import" in r and r["import"][0] == kind}
                 for kind in ("stopped", "unanswered", "disagreeing")},
        notProbed={r["slot"]: r["notProbed"] for r in results if "notProbed" in r},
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
    repair = None
    if label == "first":
        try:
            repair = repair_record(root)
            if repair and (repair["tools"], repair["kept"]) != (
                repaired(original, repair["run"]), kept(root, repair["filled"])
            ):
                reasons.append("The repair's record doesn't match the first run")
            if repair and any(not (folder(root, slot) / "runs/first/repair.json").exists() for slot in SLOTS):
                reasons.append("The repair isn't recorded in every slot")
        except ODD as error:
            reasons.append(f"Unusable repair: {cause(error)}")
    if hashes(HARNESS) != mended(record.get("harness", {}), repair):
        reasons.append("The harness changed after this run, so the seal doesn't verify this result")
    if not hashes(RULES) == mended(record.get("rules", {}), repair) == mended(original.get("rules", {}), repair):
        reasons.append("The scoring rules changed after the seal, so it doesn't verify this result")

    def result(slot):
        if slot not in found:
            return dict(slot=slot, standalone="unverified", reason="Not run")
        try:
            return evaluate(root, slot, label, record, original, repair)
        except Fault as error:
            return dict(slot=slot, standalone="unverified", reason=f"Harness fault: {error}", fault=True)
        except ODD as error:
            return dict(slot=slot, standalone="unverified", reason=f"Unusable evidence: {cause(error)}")

    with ThreadPoolExecutor(WORKERS) as pool:
        results = list(pool.map(result, SLOTS))
    summary = summarize(results, trusted=not reasons)
    return results, dict(
        run=label,
        status="replay" if label != "first" else "repaired" if repair else "blind",
        # What the first run lacked, why, and each repaired tool's digest under the seal and now.
        repair=repair and {key: repair[key] for key in ("evidence", "faults", "filled", "tools")},
        toolFaults=tool_faults(root, label),
        seal=approved,
        record=identify(record),
        evidence=evidence(root, label),
        harness=digest(json.dumps(record.get("harness"), sort_keys=True).encode()),
        rules=digest(json.dumps(record.get("rules"), sort_keys=True).encode()),
        changedProduct=record.get("product", {}).get("changed"),
        distrusted=reasons,
        **summary,
    )
