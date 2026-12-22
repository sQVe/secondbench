"""Read and check the blind evaluation's inputs. boards/README.md describes them."""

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
from baseline import digest

SLOTS = [f"blind-{i:02}" for i in range(1, 31)]
SOURCE = ("board.kicad_pcb.gz", "LICENSE", "source.json")
ANNOTATIONS = ("population.json", "expectations.json", "probes.json")
INPUTS = SOURCE + ANNOTATIONS
CREDITS = ("id", "title", "project", "revision", "url", "sha256", "license", "credit", "licenseUrl")
LABELS = "datasheet standard bom placement schematic photo layout estimated".split()
CLAIMS = ("family", "kind", "back", "estimatedSizeMm", "joints", "leadRows", "basis")
UNKNOWN = dict(kind="kind", estimatedSizeMm="size", leadRows="leads")
# The reference guide fixes these families and the kinds each may take.
FAMILIES = {
    **{name: (name,) for name in "resistor capacitor inductor led array crystal module".split()},
    **{name: ("chip",) for name in "sod sma smb smc sot dpak sop msop qfp plcc".split()},
    **{name: ("leadless",) for name in "qfn son bga".split()},
    **{name: ("through",) for name in "radial axial to dip".split()},
    "header": ("header", "socket"),
    "usb": ("socket", "plug"),
    "connector": ("socket", "plug", "header"),
    **{name: ("socket",) for name in "hdmi jack jst fpc terminal microSD card battery coax".split()},
    **{name: ("switch",) for name in "button switch".split()},
    "spring": ("contact",),
    "other": ("other",),
}
WORKERS = 6
EDGES = 4


class Fault(Exception):
    """The harness itself could not do its work."""
FACES = ("front", "back")


def cause(error, limit=300):
    """Describe a local fault briefly, without private paths or input."""
    if isinstance(error, subprocess.SubprocessError):
        output = (error.stderr or b"").decode(errors="replace").strip()
        kind = "timed out" if isinstance(error, subprocess.TimeoutExpired) else f"exit {error.returncode}"
        text = f"{type(error).__name__}: {kind} {output[-200:]}"
    else:
        text = f"{type(error).__name__}: {error}"
    return text.replace(str(TOOLS.parents[1]), "PROJECT").replace(str(Path.home()), "HOME")[:limit]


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
    if run.returncode:
        raise ValueError("Independent inventory failed: " + run.stderr.decode(errors="replace")[-200:])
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


def arrangement(footprints):
    """Identify a layout by its packages and their relative places, whatever its bytes or origin."""
    left, top = (min((f[axis] for f in footprints), default=0) for axis in ("x", "y"))
    places = [(f["package"], f["back"], round(f["x"] - left, 2), round(f["y"] - top, 2)) for f in footprints]
    return digest(json.dumps(sorted(places)).encode())


def earlier_boards():
    """List the hash, arrangement and upstream projects of each board the rules were tuned on."""
    known = {}
    for path in [*TOOLS.parent.glob("*/trial.json"), *TOOLS.parent.glob("*/pack.json")]:
        pack = path.parent
        packed = pack / "board.kicad_pcb.gz"
        raw = layout(packed) if packed.exists() else (pack / "board.kicad_pcb").read_bytes()
        text = path.read_text() + ((pack / "README.md").read_text() if (pack / "README.md").exists() else "")
        links = re.findall(r"https?://[^\s\"'<>)\]]+", text)
        keys = {digest(raw), arrangement(inventory(raw)), *(upstream(link) for link in links)}
        known |= dict.fromkeys(keys, pack.name)
    return known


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


def check_probes(probes, footprints, no_access):
    pads = {(f["name"], p["number"]) for f in footprints for p in f["pads"] if any(p["copper"])}
    seen, places = set(), set()
    for probe in probes:
        x, y, back, pad = probe["x"], probe["y"], probe["back"], probe["pad"]
        if not (math.isfinite(x) and math.isfinite(y)) or not isinstance(back, bool) or not probe["point"]:
            raise ValueError("Invalid probe")
        if probe.get("surface") not in (None, "void", "body"):
            raise ValueError("Invalid probe surface")
        if pad is not None and owner(pad) not in pads:
            raise ValueError(f"Unknown probe pad {pad}")
        if (x, y, back) in places:
            raise ValueError(f"Repeated probe at {x}, {y}")
        places.add((x, y, back))
        seen.add((back, pad is not None))
    if len({(x, y) for x, y, _ in places}) < 8:
        raise ValueError("Expected probes at 8 different positions")
    for side, face in enumerate(FACES):
        accessible, reason = (bool(side), True) in seen, no_access.get(face)
        opened = any(is_open(p, side) for f in footprints for p in f["pads"])
        if (bool(side), False) not in seen:
            raise ValueError(f"No blocked probe on the {face}")
        if opened and accessible == bool(reason):
            raise ValueError(f"Give the {face} an accessible probe or a noAccess reason, not both or neither")


def check_centers(entries, footprints, doubts):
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
        if not entry.get("why") or not (owners is None or isinstance(owners, list)):
            raise ValueError(f"Undecided pad center {key}")
        if owners is None and (key[0], "probe") not in doubts:
            raise ValueError(f"A null owner of pad center {key} needs a probe entry in uncertain")
        if owners and not {owner(o) for o in owners} <= possible:
            raise ValueError(f"No copper of the named owner reaches pad center {key}")
    return decided


def cited(text, sources):
    label, _, source = str(text or "").partition(" ")
    return label in LABELS and (label in ("layout", "estimated") or source in sources)


def check_group(group, sources, doubts):
    name, basis = group["references"][0], group["basis"]
    kind, family, rows = group["kind"], group["family"], group["leadRows"]
    if family not in FAMILIES or kind is not None and kind not in (*FAMILIES[family], "other"):
        raise ValueError(f"{name}: kind {kind!r} doesn't go with family {family!r}")
    if not isinstance(group["back"], bool) or type(group["joints"]) is not int or group["joints"] < 0:
        raise ValueError(f"{name}: expected a side and a joint count")
    size = group["estimatedSizeMm"]
    if size is not None and (len(size) != 2 or not all(math.isfinite(v) and v > 0 for v in size)):
        raise ValueError(f"{name}: expected a positive width and height")
    if rows is not None and (any(type(n) is not int or n < 1 for n in rows) or rows != sorted(rows)):
        raise ValueError(f"{name}: list visible lead rows smallest first")
    # A module's own edge contacts can show without a joint to the host board, but only a source can tell.
    sourced = str(basis.get("leads")).split()[0] not in ("layout", "estimated")
    own_edges = kind == "module" and rows and len(rows) <= EDGES and sourced
    if rows and sum(rows) > group["joints"] and not own_edges:
        raise ValueError(f"{name}: more visible leads than joints")
    weak = [field for field in ("fit", "kind", "size", "leads") if not cited(basis.get(field), sources)]
    if weak:
        raise ValueError(f"{name}: basis needs a label and a listed source for {', '.join(weak)}")
    for key, field in UNKNOWN.items():
        if group[key] is None and any((ref, field) not in doubts for ref in group["references"]):
            raise ValueError(f"{name}: a null {key} needs an entry in uncertain")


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
        check_group(group, sources, doubts)
    expected = {name: {k: group[k] for k in CLAIMS} for group in groups for name in group["references"]}
    listed = [name for group in groups for name in group["references"]]
    excluded, optional = (expand(population[key], footprints) for key in ("excluded", "optional"))
    if not listed or len(set(listed)) != len(listed) or expand(listed, footprints) != set(listed):
        raise ValueError("Name each fitted footprint once")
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
    check_probes(inputs["probes.json"], footprints, population["noAccess"])
    decided = check_centers(population["centers"], footprints, doubts)
    return dict(expected=expected, optional=optional, linked=linked, centers=decided)


def overview(inputs, footprints, claims):
    """Show what a person must still judge, because a complete annotation can be wrong."""
    expected, population = claims["expected"], inputs["population.json"]
    doubtful = {key: sorted(n for n, t in expected.items() if t[key] is None) for key in UNKNOWN}
    return dict(
        footprints=len(footprints),
        families=dict(sorted(Counter(t["family"] for t in expected.values()).items())),
        excluded={n: population["reasons"][n] for n in sorted(expand(population["excluded"], footprints))},
        optional={n: population["reasons"][n] for n in sorted(claims["optional"])},
        linked=claims["linked"],
        unknown={key: names for key, names in doubtful.items() if names},
        noVisibleLeads=sorted(n for n, t in expected.items() if t["leadRows"] == []),
        fittedButMarkedDnp=sorted(f["name"] for f in footprints if f["dnp"] and f["name"] in expected),
        undecidedCenters=[list(key) for key, c in claims["centers"].items() if c["owners"] is None],
        noAccess=population["noAccess"],
    )


def unknown_claims(review):
    """List the claims that stay unverified. An unknown size or center rules out a pass."""
    return review["unknown"] | ({"centers": review["undecidedCenters"]} if review["undecidedCenters"] else {})


def check_slot(root, slot):
    """Return a slot's identities and review list, or the reason it isn't complete."""
    try:
        return read_slot(root, slot)
    except (ValueError, LookupError, TypeError, AttributeError, OSError, EOFError, zlib.error, Fault) as error:
        return cause(error)


def read_slot(root, slot):
    pack = folder(root, slot)
    source, raw = check_source(slot, pack)
    footprints = inventory(raw)
    inputs = {name: read(pack / name) for name in ANNOTATIONS}
    claims = check_annotations(inputs, footprints)
    keys = dict(layout=source["sha256"], arrangement=arrangement(footprints), upstream=upstream(source["url"]))
    keys["project"] = "project " + source["project"].strip().lower()
    return keys, overview(inputs, footprints, claims)


def check_slots(root, slots):
    """Return the problems and review lists for these slots, after comparing them with every other board."""
    problems, reviews, known = {}, {}, earlier_boards()
    with ThreadPoolExecutor(WORKERS) as pool:
        checked = list(pool.map(lambda slot: check_slot(root, slot), slots))
    for slot, result in zip(slots, checked, strict=True):
        if isinstance(result, str):
            problems[slot] = result
            continue
        keys, reviews[slot] = result
        repeats = [f"same {name} as {known[key]}" for name, key in keys.items() if key in known]
        if repeats:
            problems[slot] = "Not a new board: " + ", ".join(repeats)
        known |= dict.fromkeys(keys.values(), slot)
    return problems, reviews
