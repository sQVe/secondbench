"""Decide which boards enter a blind trial. importer/README.md states the rule. Nothing here uses the network."""

from collections import Counter, defaultdict
import hashlib
import math
import re

GROUPS = {
    "input": ("keyboard", "macropad", "gamepad"),
    "synth": ("synthesizer", "eurorack", "midi"),
    "audio": ("amplifier", "guitar", "headphone"),
    "motor": ("motor", "stepper", "servo"),
    "power": ("power supply", "charger", "battery", "converter"),
    "controller": ("stm32", "development board", "atmega"),
    "wireless": ("esp32", "esp8266", "zigbee"),
    "logic": ("fpga", "rp2040", "linux"),
    "radio": ("sdr", "lora", "antenna", "radio"),
    "retro": ("z80", "6502", "commodore", "retrocomputing"),
    "instrument": ("oscilloscope", "logic analyzer", "programmer", "multimeter", "debugger"),
    "sensing": ("sensor", "data logger", "temperature"),
    "vehicle": ("robot", "drone", "can bus", "satellite"),
    "display": ("clock", "led matrix", "badge", "watch"),
    "building": ("home automation", "3d printer", "relay", "ethernet"),
}
STARS = 5
SLOTS = [f"second-{number:02}" for number in range(1, 31)]
SMALLEST = 20_000
# The trial's own readers refuse a larger layout.
LARGEST = 32 * 1024**2
AGES = ("to 2020", "from 2021")
SIZES = ("under 1 MB", "1 to 5 MB", "over 5 MB")
PER_CELL = 5
PER_GROUP = 4
RELATIVE = 0.3
# The only reason a frozen board may leave: too much of it can't be settled from sources.
WITHDRAWAL = "more than 5% of its parts are unsettled"
# The reader hit its time or memory limit twice.
HEAVY = "too heavy to read"
TEXT_REASONS = ("no real electronic board", "unclear rights or commercial copy", "never built")

UNFIT = re.compile(r"backup|autosave|panel|template|tutorial|~|(^|[^a-z])bak([^a-z]|$)|(^|/)\.", re.I)
SCHEMATIC = re.compile(r"\.(kicad_)?sch$", re.I)
PARTS_LIST = re.compile(
    r"(^|[^a-z])(bom|ibom|cpl|parts?[-_ ]?list|pick[-_ ]?(and[-_ ]?|n[-_ ]?)?place|bill[-_ ]of[-_ ]materials?)"
    r"([^a-z][^/]*)?\.(csv|tsv|xlsx?|ods|html?|md|txt|pdf)$",
    re.I,
)
NOTICE = re.compile(r"(^|[-_. ])(un)?(licen[cs]e|copying|cern[-_. ]?ohl)", re.I)
NOT_TEXT = re.compile(r"\.(pdf|png|jpe?g|svg|gif|webp|docx?|odt|html?|json|ya?ml|py|sh|js|ts|kicad_\w+)$", re.I)
README = re.compile(r"readme(\.\w+)?$", re.I)

# Each pattern is wording that only the licence itself or its standard notice uses.
LICENCES = {
    "MIT": r"permission is hereby granted, free of charge, to any person obtaining a copy",
    "BSD": r"redistribution and use in source and binary forms",
    "Apache-{}": r"apache license,? version (\d\.\d)",
    "GPL-{}": r"gnu general public license (?:version|v)\s?(\d)"
    r"|gnu general public license as published by the free software foundation[,;]? either version (\d)",
    "CERN-OHL-{}": r"cern open hardware licen[cs]e,? (?:version |v\.? ?)?(1\.\d)|cern[- ]ohl[- ]v?(1\.\d)",
    "CERN-OHL-P-2.0": r"cern open hardware licen[cs]e version 2 - permissive|cern-ohl-p[- ]v?2",
    "CERN-OHL-W-2.0": r"cern open hardware licen[cs]e version 2 - weakly|cern-ohl-w[- ]v?2",
    "CERN-OHL-S-2.0": r"cern open hardware licen[cs]e version 2 - strongly|cern-ohl-s[- ]v?2",
    "Solderpad": r"solderpad hardware licen[cs]e",
    "TAPR": r"tapr open hardware license",
    "CC0": r"cc0 1\.0 universal",
    "CC-BY-SA-{}": r"attribution[- ]+share ?alike (\d\.\d)",
    "CC-BY-{}": r"attribution (\d\.\d) (?:international|unported|generic)",
}
RESTRICTED = re.compile(r"non[- ]?commercial|no[- ]?deriv|commons clause|\bby-n[cd]\b", re.I)
# The GPL names these licences too, but never with a version or publisher behind the name.
OTHER_GPL = re.compile(r"gnu (?:lesser|library|affero) general public license,? (?:version|v ?\d|as published)", re.I)
# The GPL uses the word for a permission, not a limit.
GPL_WORDING = re.compile(r"occasionally and noncommercially|only for noncommercial distribution", re.I)

NAME = re.compile(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
STEP = 0.1


def ticket(value, *key):
    """Give the place in line that the public random value fixes. Nobody can choose it."""
    return hashlib.sha256("".join([value, *key]).encode()).hexdigest()


def frame(found, value):
    """Merge what each search term found and put the repositories in drawn order."""
    repositories = {}
    for group, item in found:
        name = item["full_name"]
        if not NAME.fullmatch(name):
            raise ValueError("GitHub returned an impossible repository name")
        entry = repositories.setdefault(
            name.lower(), dict(name=name, created=item["created_at"][:10], fork=item["fork"], groups=[])
        )
        if group not in entry["groups"]:
            entry["groups"].append(group)
    for name, entry in repositories.items():
        # Several terms can find one repository. The draw picks the group it counts for.
        entry["group"] = min(entry["groups"], key=lambda group: ticket(value, name, group))
        entry["ticket"] = ticket(value, name)
    return sorted(repositories.values(), key=lambda entry: entry["ticket"])


def folders(path):
    parts = path.split("/")[:-1]
    return ["/".join(parts[:depth]) for depth in range(len(parts) + 1)]


def near(files, layout, layouts):
    """Return the files that no other layout in the repository lies closer to."""
    occupied = {folder for path in layouts for folder in folders(path)}
    own = set(folders(layout))
    return [path for path in files if next(f for f in reversed(folders(path)) if f in occupied) in own]


def examine(name, files, value):
    """Return a reason to reject the repository, or the one layout it enters with."""
    layouts = [f for f in files if f["path"].lower().endswith(".kicad_pcb")]
    if not layouts:
        return "no layout", None
    fit = [f for f in layouts if not UNFIT.search(f["path"])]
    if not fit:
        return "only backups, panels, templates or tutorials", None
    large = [f for f in fit if f["size"] >= SMALLEST]
    if not large:
        return "layout under 20 kB", None
    layout = min(large, key=lambda f: ticket(value, name.lower(), "/", f["path"]))
    if layout["size"] > LARGEST:
        return "layout over 32 MiB", None
    layouts = [f["path"] for f in fit]
    schematics = [f["path"] for f in files if SCHEMATIC.search(f["path"]) and not UNFIT.search(f["path"])]
    if not near(schematics, layout["path"], layouts):
        return "no schematic", None
    lists = [f["path"] for f in files if PARTS_LIST.search(f["path"].rpartition("/")[2])]
    lists = near(lists, layout["path"], layouts)
    if not lists:
        return "no parts list", None
    above = folders(layout["path"])
    names = [(f, *f["path"].rpartition("/")[::2]) for f in files]
    notices = [f for f, folder, base in names if folder in above and NOTICE.search(base) and not NOT_TEXT.search(base)]
    if not notices:
        return "no licence file", None
    readmes = [f for f, folder, base in names if folder in above and README.match(base)]
    return None, dict(
        path=layout["path"],
        blob=layout["sha"],
        bytes=layout["size"],
        partsLists=lists[:5],
        notices=[dict(path=f["path"], blob=f["sha"]) for f in notices],
        readmes=[dict(path=f["path"], blob=f["sha"]) for f in readmes],
    )


def licence(text):
    """Name the open licences in a notice. Return None for any other text, or one that limits use."""
    words = re.sub(r"[\s*#=_>]+", " ", text)
    if RESTRICTED.search(GPL_WORDING.sub("", words)) or OTHER_GPL.search(words):
        return None
    found = []
    for name, pattern in LICENCES.items():
        if match := re.search(pattern, words, re.I):
            version = next((group for group in match.groups() if group), "")
            found.append(name.format(version if "." in version else version + ".0"))
    return " AND ".join(found) or None


def cell(entry):
    size = 0 if entry["bytes"] < 1_000_000 else 1 if entry["bytes"] <= 5_000_000 else 2
    return AGES[entry["created"] >= "2021"], SIZES[size]


def places(footprints):
    """Keep each footprint's package and place. A renamed library doesn't make another package."""
    return [(f["package"].rpartition(":")[2].lower(), f["x"], f["y"]) for f in footprints]


def fitting(spots, others, shift):
    """Count the footprints that a shift puts on one of the same package, each used once."""
    free = Counter((package, round(x / STEP), round(y / STEP)) for package, x, y in others)
    count = 0
    for package, x, y in spots:
        column, row = round((x + shift[0]) / STEP), round((y + shift[1]) / STEP)
        for key in ((package, column + i, row + j) for i in (0, -1, 1) for j in (0, -1, 1)):
            if free[key] > 0:
                free[key] -= 1
                count += 1
                break
    return count


def likeness(mine, other):
    """Give the share of `mine` that lies as in `other`, at the best shift and quarter turn."""
    stock = defaultdict(list)
    for package, x, y in other:
        stock[package].append((x, y))
    most = sum(min(n, len(stock.get(package, ()))) for package, n in Counter(p for p, _, _ in mine).items())
    # One footprint always fits somewhere, so it shows nothing.
    if most < 2 or most < RELATIVE * len(mine):
        return 0
    best = 0
    for turn in range(4):
        c, s = round(math.cos(turn * math.pi / 2)), round(math.sin(turn * math.pi / 2))
        spots = [(package, x * c + y * s, y * c - x * s) for package, x, y in mine]
        groups = defaultdict(list)
        for package, x, y in spots:
            groups[package].append((x, y))
        votes = Counter()
        for package, group in groups.items():
            for x, y in group:
                votes.update((round((u - x) / STEP), round((v - y) / STEP)) for u, v in stock.get(package, ()))
        for (i, j), _ in votes.most_common(5):
            best = max(best, fitting(spots, other, (i * STEP, j * STEP)))
    return best / len(mine) if best > 1 else 0


def relative(name, others, known, cache):
    """Return the first board that this layout is a relative of."""
    for other in others:
        if other != name and known.get(other) and (name, other) not in cache:
            cache[name, other] = likeness(known[name], known[other])
        if cache.get((name, other), 0) >= RELATIVE:
            return other
    return None


def kin(name, slot, picks, known, retired, cache):
    """Tell whether a board is a relative of one it joins, or a board in a later slot is a relative of it."""
    if not known.get(name):
        return False
    later = [pick for pick, place in picks.items() if place > slot and known.get(pick)]
    joined = relative(name, [*retired, *picks], known, cache)
    return bool(joined or any(relative(pick, [name], known, cache) for pick in later))


def obstacle(entry, slot, picks, line, facts, cache):
    """Return why this board can't join the boards already chosen, apart from a full cell."""
    name = entry["name"]
    if name in facts["withdrawn"]:
        return "withdrawn: " + WITHDRAWAL
    if name in facts["gone"]:
        return "gone"
    if text := facts["texts"].get(name, {}).get("reason"):
        return "text: " + text
    if name.split("/")[0].lower() in {pick.split("/")[0].lower() for pick in picks}:
        return "owner already chosen"
    if sum(line[pick]["group"] == entry["group"] for pick in picks) >= PER_GROUP:
        return "subject group full"
    if name in facts["unread"]:
        return facts["unread"][name]
    if kin(name, slot, picks, facts["known"], facts["retired"], cache):
        return "relative of another board"
    return None


def choose(entries, facts, kept=None):
    """Fill the cells in drawn order. Each new board takes the first empty slot, and a kept one stays in its slot.

    `facts` holds the `texts`, the `known` places in each layout read so far, the `retired` boards among them, why others
    stay `unread`, and the names that are `gone` or `withdrawn`. The result depends only on the arguments, so asking for
    texts and layouts in turn can't steer it.
    """
    facts = dict(texts={}, known={}, retired=[], unread={}, gone=(), withdrawn=()) | facts
    line = {entry["name"]: entry for entry in entries}
    want = {(age, size): PER_CELL for age in AGES for size in SIZES}
    total = sum(want.values())
    picks, outcome, cache = dict(kept or {}), {}, {}
    while True:
        have = Counter(cell(line[name]) for name in picks)
        for name, entry in line.items():
            if name in picks:
                continue
            slot = min((place for place in SLOTS if place not in picks.values()), default=None)
            reason = "cell full" if slot is None else obstacle(entry, slot, picks, line, facts, cache)
            if reason is None and (len(picks) == total or have[cell(entry)] >= want[cell(entry)]):
                reason = "cell full"
            if reason:
                outcome[name] = reason
                continue
            outcome.pop(name, None)
            picks[name] = slot
            have[cell(entry)] += 1
        short = next(((a, s) for a in AGES for s in (2, 1) if have[a, SIZES[s]] < want[a, SIZES[s]]), None)
        if short is None:
            return dict(picks=picks, outcome=outcome, missing=total - len(picks))
        age, size = short
        gap = want[age, SIZES[size]] - have[age, SIZES[size]]
        want[age, SIZES[size]] -= gap
        want[age, SIZES[size - 1]] += gap
