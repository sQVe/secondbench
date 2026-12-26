"""Read and check the blind evaluation's inputs. importer/README.md describes them."""

from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import zlib

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from blind_limits import BOARD_UNSETTLED, FAMILIES
from curate_rules import places, relative
from trial_rules import digest

# Every other file takes the boards' names and number from here.
SLOTS = [f"second-{i:02}" for i in range(1, 31)]
RETIRED = [f"blind-{i:02}" for i in range(1, 31)]
SOURCE = ("board.kicad_pcb.gz", "LICENSE", "source.json")
ANNOTATIONS = ("population.json", "expectations.json", "probes.json")
INPUTS = SOURCE + ANNOTATIONS
CREDITS = ("id", "title", "project", "revision", "url", "sha256", "license", "credit", "licenseUrl")
LABELS = "datasheet standard model bom placement schematic photo layout".split()
# The importer reads the layout too, so a size or lead count from there would only confirm the importer.
BASES = dict(
    fit=LABELS, kind=LABELS, side=LABELS,
    size=("datasheet", "standard", "model", "photo"),
    leads=[label for label in LABELS if label != "layout"],
)
CLAIMS = ("family", "kind", "back", "estimatedSizeMm", "joints", "leadRows")
UNSETTLED = dict(size="estimatedSizeMm", leads="leadRows")
WORKERS = 6
EDGES = 4
FACES = ("front", "back")


class Fault(Exception):
    """The harness itself could not do its work."""


# What odd input or evidence can raise. Each caller reports it against one slot and goes on.
ODD = (ValueError, LookupError, TypeError, AttributeError, ArithmeticError, OSError, EOFError, zlib.error)
# The inventory reader's exit code for a layout that it can't read.
REFUSED = 3


def cause(error, limit=300):
    """Describe a local fault briefly, without private paths or input."""
    if isinstance(error, subprocess.SubprocessError):
        output = (error.stderr or b"").decode(errors="replace").strip()
        kind = "timed out" if isinstance(error, subprocess.TimeoutExpired) else f"exit {error.returncode}"
        text = f"{type(error).__name__}: {kind} {output[-200:]}"
    else:
        text = f"{type(error).__name__}: {error}"
    return text.replace(str(TOOLS.parent), "PROJECT").replace(str(Path.home()), "HOME")[:limit]


def read(path):
    return json.loads(path.read_bytes())


def folder(root, slot):
    return root / slot / "reports/phase5b"


def layout(path):
    with gzip.open(path) as source:
        raw = source.read(32 * 1024**2 + 1)
    if len(raw) > 32 * 1024**2:
        raise ValueError("Source exceeds 32 MiB")
    return raw


def inventory(raw):
    """Read the layout in a sandbox, without the importer."""
    sandbox = "bwrap --unshare-all --clearenv --die-with-parent --new-session --ro-bind /usr/lib /usr/lib"
    sandbox += " --ro-bind-try /usr/lib64 /usr/lib64 --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64"
    sandbox += " --ro-bind /usr/bin/python3 /usr/bin/python3 --ro-bind"
    command = [*sandbox.split(), TOOLS / "inventory.py", "/inventory.py", "/usr/bin/python3", "-I", "/inventory.py"]
    try:
        run = subprocess.run(command, input=raw, capture_output=True, timeout=40)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise Fault(f"The inventory couldn't run: {cause(error)}") from error
    detail = run.stderr.decode(errors="replace").strip()[-200:]
    if run.returncode == REFUSED:
        raise ValueError(f"The inventory refused the layout: {detail}")
    if run.returncode:
        raise Fault(f"The inventory broke down with exit code {run.returncode}: {detail}")
    return json.loads(run.stdout)


def check_source(slot, pack):
    missing = [name for name in SOURCE if not (pack / name).is_file()]
    if missing:
        raise ValueError("Missing " + ", ".join(missing))
    source = read(pack / "source.json")
    absent = [key for key in CREDITS if not isinstance(source.get(key), str) or not source[key].strip()]
    if absent:
        raise ValueError("source.json lacks " + ", ".join(absent))
    if source["id"] != slot:
        raise ValueError("source.json names another slot")
    if not source["url"].startswith("https://") or source["revision"] not in source["url"]:
        raise ValueError("Source URL is not pinned to its revision")
    if not (pack / "LICENSE").read_bytes().strip():
        raise ValueError("Empty licence")
    raw = layout(pack / "board.kicad_pcb.gz")
    if digest(raw) != source["sha256"]:
        raise ValueError("Layout differs from its pinned SHA-256")
    return source, raw


def upstream(url):
    """Reduce a link to its repository, so another file or revision still counts as the same project."""
    host, *path = re.sub(r"^https?://(www\.)?", "", url.lower()).split("/")
    hosts = {"raw.githubusercontent.com": "github.com", "codeload.github.com": "github.com"}
    return "/".join([hosts.get(host, host), *(part.removesuffix(".git") for part in path[:2])])


def earlier_boards(root):
    """List the hash and upstream projects of each board the rules were tuned on, and all their layouts."""
    known, layouts = {}, {}
    for path in [*(TOOLS.parent / "boards").glob("*/trial.json"), *(TOOLS.parent / "boards").glob("*/pack.json")]:
        pack = path.parent
        packed = pack / "board.kicad_pcb.gz"
        raw = layout(packed) if packed.exists() else (pack / "board.kicad_pcb").read_bytes()
        text = path.read_text() + ((pack / "README.md").read_text() if (pack / "README.md").exists() else "")
        links = re.findall(r"https?://[^\s\"'<>)\]]+", text)
        known |= dict.fromkeys({digest(raw), *(upstream(link) for link in links)}, pack.name)
        layouts[pack.name] = places(inventory(raw))

    def retired(slot):
        try:
            source, raw = check_source(slot, folder(root, slot))
        except (ValueError, OSError, EOFError, zlib.error) as error:
            raise ValueError(f"Can't rule out repeats without {slot}: {error}") from error
        return identities(source), places(inventory(raw))

    with ThreadPoolExecutor(WORKERS) as pool:
        for slot, (keys, found) in zip(RETIRED, pool.map(retired, RETIRED), strict=True):
            known |= dict.fromkeys(keys.values(), slot)
            layouts[slot] = found
    return known, layouts


def identities(source):
    project = "project " + source["project"].strip().lower()
    return dict(layout=source["sha256"], upstream=upstream(source["url"]), project=project)


def expand(entries, footprints):
    """Expand a bare repeated designator to every footprint that carries it."""
    groups = defaultdict(list)
    for f in footprints:
        groups[f["reference"]].append(f["name"])
    names = {f["name"] for f in footprints}
    result = [n for entry in entries for n in ([entry] if entry in names else groups.get(entry, [entry]))]
    if len(set(result)) != len(result):
        raise ValueError("Footprint annotated twice")
    if not set(result) <= names:
        raise ValueError("Unknown footprint " + ", ".join(sorted(set(result) - names)[:5]))
    return set(result)


def is_open(pad, side):
    return pad["copper"][side] and pad["mask"][side]


def within(pad, x, y):
    """Test the pad's bounding box. Only a drawn custom shape can leave much of it empty."""
    dx, dy = x - pad["x"], y - pad["y"]
    c, s = math.cos(pad["angle"]), math.sin(pad["angle"])
    left, top, right, bottom = pad["extent"]
    return left <= dx * c - dy * s <= right and top <= dx * s + dy * c <= bottom


def in_bore(pad, x, y):
    if not pad["drill"]:
        return False
    dx, dy = x - pad["x"], y - pad["y"]
    c, s = math.cos(pad["angle"]), math.sin(pad["angle"])
    u, v = abs(dx * c - dy * s), abs(dx * s + dy * c)
    width, height = (size / 2 for size in pad["bore"])
    end = min(width, height)
    return math.hypot(max(u - width + end, 0), max(v - height + end, 0)) < end


def at(point):
    return point["footprint"], point["number"], point["x"], point["y"], point["back"]


def owner(pad):
    return pad["footprint"], pad["number"]


def locate(footprints):
    """List every pad, and look up the pads that could reach a point."""
    pads = [p | dict(footprint=f["name"]) for f in footprints for p in f["pads"]]
    cells = defaultdict(list)
    for p in pads:
        left, top, right, bottom = map(abs, p["extent"])
        reach = math.hypot(max(left, right), max(top, bottom))
        for i in range(math.floor((p["x"] - reach) / 4), math.floor((p["x"] + reach) / 4) + 1):
            for j in range(math.floor((p["y"] - reach) / 4), math.floor((p["y"] + reach) / 4) + 1):
                cells[i, j].append(p)
    return pads, lambda x, y: cells[math.floor(x / 4), math.floor(y / 4)]


def centers(footprints):
    """List the center of every open surface pad with each other pad whose copper may reach it."""
    pads, reaching = locate(footprints)
    found = []
    for p in pads:
        for side in (0, 1):
            if p["drill"] or not is_open(p, side):
                continue
            x, y = p["x"], p["y"]
            near = reaching(x, y)
            others = {owner(q) for q in near if is_open(q, side) and within(q, x, y)} - {owner(p)}
            if any(in_bore(q, x, y) for q in near):
                others = set()
            found.append(dict(footprint=p["footprint"], number=p["number"], x=x, y=y, back=bool(side), others=others))
    return found


def drills(footprints):
    """List each drill center on both faces with every pad that shares the hole there."""
    pads, reaching = locate(footprints)
    found = []
    for p in pads:
        if p["drill"]:
            owners = [owner(q) for q in reaching(p["x"], p["y"]) if in_bore(q, p["x"], p["y"])]
            found += [dict(x=p["x"], y=p["y"], back=back, owners=owners) for back in (False, True)]
    return found


def points(footprints, probes):
    """Every place to probe: the annotated points, both ends of each drill and each open surface pad."""
    groups = dict(probe=probes, drill=drills(footprints), center=centers(footprints))
    return [(kind, point) for kind, group in groups.items() for point in group]


def check_probes(probes, footprints, no_access, sideless):
    pads = {(f["name"], p["number"]) for f in footprints for p in f["pads"] if any(p["copper"])}
    names = {f["name"] for f in footprints}
    seen, spots = set(), set()
    for probe in probes:
        x, y, back, pad, part = (probe[key] for key in ("x", "y", "back", "pad", "part"))
        if not (math.isfinite(x) and math.isfinite(y)) or not isinstance(back, bool) or not probe["point"]:
            raise ValueError("Invalid probe")
        if probe.get("surface") not in (None, "void", "body"):
            raise ValueError("Invalid probe surface")
        if pad is not None and owner(pad) not in pads:
            raise ValueError(f"Unknown probe pad {pad}")
        if part is not None and part not in names:
            raise ValueError(f"Unknown probe part {part}")
        if {part, pad and pad["footprint"]} & sideless:
            raise ValueError(f"Drop the probe at {x}, {y}, because the side of its part is not in the file")
        if (x, y, back) in spots:
            raise ValueError(f"Repeated probe at {x}, {y}")
        spots.add((x, y, back))
        seen.add((back, pad is not None))
    if len({(x, y) for x, y, _ in spots}) < 8:
        raise ValueError("Expected probes at 8 different positions")
    for side, face in enumerate(FACES):
        accessible, reason = (bool(side), True) in seen, no_access.get(face)
        opened = any(is_open(p, side) for f in footprints for p in f["pads"])
        if (bool(side), False) not in seen:
            raise ValueError(f"No blocked probe on the {face}")
        if opened and accessible == bool(reason):
            raise ValueError(f"Give the {face} an accessible probe or a noAccess reason, not both or neither")


def check_centers(entries, footprints):
    """Require a decision wherever another pad may own an automatic point."""
    points = {at(c): c for c in centers(footprints)}
    decided = {at(entry): entry for entry in entries}
    if len(decided) != len(entries) or not decided.keys() <= points.keys():
        raise ValueError("Repeated or unknown entry in centers")
    absent = [key for key, c in points.items() if c["others"] and key not in decided]
    if absent:
        raise ValueError(f"{len(absent)} overlapping pad centers need an entry in centers, first {absent[0]}")
    for key, entry in decided.items():
        possible = points[key]["others"] | {key[:2]}
        owners = entry["owners"]
        if not entry.get("why") or not isinstance(owners, list):
            raise ValueError(f"Pad center {key} needs a reason and a list of every pad that may answer")
        if not {owner(o) for o in owners} <= possible:
            raise ValueError(f"No copper of the named owner reaches pad center {key}")
    return decided


def cited(text, sources, labels=LABELS):
    label, _, rest = str(text or "").partition(" ")
    return label in labels and (label == "layout" or rest.partition(", ")[0] in sources)


def check_unsettled(group):
    """An unsettled claim says why, and how large it could be if it has to count as a miss."""
    name, unsettled = group["references"][0], group.get("unsettled", {})
    if {field for field, key in UNSETTLED.items() if group[key] is None} != unsettled.keys():
        raise ValueError(f"{name}: null and unsettled must name the same claims, size or leads")
    for field, claim in unsettled.items():
        most = claim["atMost"]
        if field == "size":
            bounded = len(most) == 2 and all(math.isfinite(v) and v > 0 for v in most)
        else:
            bounded = type(most) is int and most > 0
        if not claim["why"].strip() or not bounded:
            raise ValueError(f"{name}: an unsettled {field} needs a reason and a positive atMost")


def check_group(group, sources):
    name, basis = group["references"][0], group["basis"]
    kind, family, rows = group["kind"], group["family"], group["leadRows"]
    if family not in FAMILIES or kind not in (*FAMILIES[family], "other"):
        raise ValueError(f"{name}: kind {kind!r} doesn't go with family {family!r}")
    if not isinstance(group["back"], bool) or type(group["joints"]) is not int or group["joints"] < 0:
        raise ValueError(f"{name}: expected a side and a joint count")
    size = group["estimatedSizeMm"]
    if size is not None and (len(size) != 2 or not all(math.isfinite(v) and v > 0 for v in size)):
        raise ValueError(f"{name}: expected a positive width and height")
    if rows is not None and (any(type(n) is not int or n < 1 for n in rows) or rows != sorted(rows)):
        raise ValueError(f"{name}: list visible lead rows smallest first")
    # A module's own edge contacts can show without a joint to the host board.
    if rows and sum(rows) > group["joints"] and not (kind == "module" and len(rows) <= EDGES):
        raise ValueError(f"{name}: more visible leads than joints")
    check_unsettled(group)
    settled = BASES.keys() - group.get("unsettled", {}).keys()
    weak = [field for field in BASES if field in settled and not cited(basis.get(field), sources, BASES[field])]
    if weak:
        raise ValueError(f"{name}: basis needs an accepted label and a listed source for {', '.join(weak)}")
    if size is not None and not basis["size"].partition(", ")[2].strip():
        raise ValueError(f"{name}: the size needs a page or figure and the exact part")


def check_side(group, backs):
    """A side the file can't show needs a source, and a layout that names the other side."""
    why, name = group.get("sideNotInFile"), group["references"][0]
    if why is None:
        return
    if not why.strip() or cited(group["basis"]["side"], (), ("layout",)):
        raise ValueError(f"{name}: sideNotInFile needs a reason and a source for the side")
    if any(backs[ref] == group["back"] for ref in group["references"]):
        raise ValueError(f"{name}: the layout already names this side")


def check_annotations(inputs, footprints):
    """Check that every claim is made or openly withheld. Whether a claim is true needs a reviewer."""
    population, groups = inputs["population.json"], inputs["expectations.json"]
    if not population["annotator"] or not population["references"]:
        raise ValueError("Missing annotator or references")
    if population.get("unassigned"):
        raise ValueError("Some footprints are still unassigned")
    sources = {source["id"] for source in population["references"]}
    doubts = {(n, u["field"]) for u in population["uncertain"] for n in expand(u["names"], footprints)}
    for group in groups:
        check_group(group, sources)
    expected = {
        name: {k: group[k] for k in CLAIMS} | {k: group.get(k) for k in ("unsettled", "sideNotInFile")}
        for group in groups for name in group["references"]
    }
    listed = [name for group in groups for name in group["references"]]
    excluded, optional = (expand(population[key], footprints) for key in ("excluded", "optional"))
    if not listed or len(set(listed)) != len(listed) or expand(listed, footprints) != set(listed):
        raise ValueError("Name each fitted footprint once")
    backs = {f["name"]: f["back"] for f in footprints}
    for group in groups:
        check_side(group, backs)
    if set(listed) & (excluded | optional) or excluded & optional:
        raise ValueError("Footprint annotated twice")
    absent = {f["name"] for f in footprints} - set(listed) - excluded - optional
    if absent:
        raise ValueError("Unannotated footprints " + ", ".join(sorted(absent)[:5]))
    if not set(population["critical"]) <= set(listed):
        raise ValueError("Critical parts must be fitted")
    for name in sorted(excluded | optional):
        label, _, why = population["reasons"].get(name, "").partition(": ")
        if not why.strip() or not cited(label, sources):
            raise ValueError(f"{name}: reasons needs a basis, a colon and a reason")
    linked = {entry["name"]: entry["anchor"] for entry in population["linked"]}
    if not linked.keys() <= optional or not set(linked.values()) <= set(listed):
        raise ValueError("A linked footprint is optional and names a fitted anchor")
    if any((name, "fit") not in doubts for name in optional - linked.keys()):
        raise ValueError("An optional footprint needs a fit entry in uncertain")
    if not all(point["why"].strip() for point in population["dropped"]):
        raise ValueError("Say why each dropped probe was dropped")
    sideless = {name for name, target in expected.items() if target["sideNotInFile"]}
    check_probes(inputs["probes.json"], footprints, population["noAccess"], sideless)
    decided = check_centers(population["centers"], footprints)
    return dict(expected=expected, optional=optional, linked=linked, centers=decided)


def overview(inputs, footprints, claims):
    """Show what a person must still judge, because a complete annotation can be wrong."""
    expected, population = claims["expected"], inputs["population.json"]
    return dict(
        footprints=len(footprints),
        families=dict(sorted(Counter(t["family"] for t in expected.values()).items())),
        excluded={n: population["reasons"][n] for n in sorted(expand(population["excluded"], footprints))},
        linked=claims["linked"],
        **withheld(population, claims),
        otherSideThanLayout=sorted(f["name"] for f in footprints if f["name"] in expected
                                   and f["back"] != expected[f["name"]]["back"]),
        noVisibleLeads=sorted(n for n, t in expected.items() if t["leadRows"] == []),
        fittedButMarkedDnp=sorted(f["name"] for f in footprints if f["dnp"] and f["name"] in expected),
        noAccess=population["noAccess"],
    )


def withheld(population, claims):
    """List everything the reference doesn't claim, because each entry could hide a miss."""
    out = left_out(claims["expected"])
    found = dict(
        optional={name: population["reasons"][name] for name in sorted(claims["optional"])},
        dropped=population["dropped"],
        leftOut=out,
    )
    kinds = Counter("side" if claim == "side" else "unsettled" for part in out.values() for claim in part)
    counts = dict(fitted=len(claims["expected"]), optional=len(found["optional"]), dropped=len(found["dropped"]))
    return found | dict(counts=counts | dict(unsettled=kinds["unsettled"], side=kinds["side"]))


def left_out(expected):
    """List each claim that a score may leave out, with its reason and the most it could be."""
    found = {}
    for name, target in sorted(expected.items()):
        reasons = {
            field: dict(why=claim["why"], atMost=claim["atMost"])
            for field, claim in sorted((target["unsettled"] or {}).items())
        }
        if target["sideNotInFile"]:
            reasons["side"] = dict(why=target["sideNotInFile"])
        if reasons:
            found[name] = reasons
    return found


def check_slot(root, slot):
    """Return a slot's identities, places and review list, or the reason it isn't complete."""
    try:
        return read_slot(root, slot)
    except (*ODD, Fault) as error:
        return cause(error)


def read_slot(root, slot):
    pack = folder(root, slot)
    source, raw = check_source(slot, pack)
    footprints = inventory(raw)
    inputs = {name: read(pack / name) for name in ANNOTATIONS}
    claims = check_annotations(inputs, footprints)
    expected = claims["expected"]
    unsettled = sum(bool(target["unsettled"]) for target in expected.values())
    if unsettled / len(expected) > BOARD_UNSETTLED:
        raise ValueError(f"Replace this board. {unsettled} of {len(expected)} parts are unsettled")
    return identities(source), places(footprints), overview(inputs, footprints, claims)


def check_other(root, slot):
    """Identify a board that isn't being checked, or return None if its slot is empty or unreadable."""
    try:
        source, raw = check_source(slot, folder(root, slot))
        return identities(source), places(inventory(raw))
    except ODD as error:
        if (folder(root, slot) / "source.json").exists():
            print(f"{slot} can't be compared: {cause(error)}", file=sys.stderr)
        return None


def check_slots(root, slots):
    """Return the problems and review lists for these slots, after comparing them with every other board."""
    problems, reviews = {}, {}
    known, layouts = earlier_boards(root)
    others = [slot for slot in SLOTS if slot not in slots]
    with ThreadPoolExecutor(WORKERS) as pool:
        filled = list(pool.map(lambda slot: check_other(root, slot), others))
        checked = list(pool.map(lambda slot: check_slot(root, slot), slots))
    for slot, result in zip(others, filled, strict=True):
        if result:
            known |= dict.fromkeys(result[0].values(), slot)
            layouts[slot] = result[1]
    for slot, result in zip(slots, checked, strict=True):
        if isinstance(result, str):
            problems[slot] = result
            continue
        keys, footprints, reviews[slot] = result
        repeats = [f"same {name} as {known[key]}" for name, key in keys.items() if key in known]
        others, layouts[slot] = list(layouts), footprints
        if kin := relative(slot, others, layouts, {}):
            repeats.append(f"a relative of {kin}")
        if repeats:
            problems[slot] = "Not a new board: " + ", ".join(repeats)
        known |= dict.fromkeys(keys.values(), slot)
    return problems, reviews
