"""List a layout's footprints, pads and drills without the importer or KiCad.

Runs alone in a sandbox and shares no code with the importer, so it can check the importer's work.
"""

from collections import Counter, defaultdict
import json
import math
import re
import resource
import sys

LIMIT = 32 * 1024**2
# The exit code for a layout that can't be read. Any other failure is a fault of the machine or this script.
REFUSED = 3
TECHNICAL = ("Mask", "Paste", "SilkS", "Adhes", "Fab", "CrtYd", "User")
TOKEN = re.compile(r'"((?:[^"\\]|\\.)*+)"|([()])|([^\s()"][^\s()]*)|"', re.S)


def items(text):
    """Yield each direct child of the board as nested lists, so large zones never accumulate."""
    stack, names = [], {}
    # KiCad skips a line whose first mark is a hash.
    text = re.sub(r"^[ \t]*#.*$", "", text, flags=re.M)
    for match in TOKEN.finditer(text):
        quoted, bracket, word = match.groups()
        if match[0] == '"':
            raise ValueError("Unclosed text")
        if bracket == "(":
            if len(stack) > 128:
                raise ValueError("Nested too deeply")
            stack.append([])
        elif bracket == ")":
            done = stack.pop()
            if len(stack) == 1:
                if done and done[0] == "layers":
                    names = outer_names(done)
                elif done and done[0] in ("footprint", "module"):
                    rename(done, names)
                yield done
            elif stack:
                stack[-1].append(done)
        elif len(stack) != 1:
            stack[-1].append(word if quoted is None else re.sub(r"\\(.)", r"\1", quoted, flags=re.S))
    if stack:
        raise ValueError("Unclosed layout")


def fields(node, *names):
    return [child for child in node if isinstance(child, list) and child and child[0] in names]


def field(node, *names):
    return next(iter(fields(node, *names)), [])


def outer_names(node):
    """Map the board's own names for its outer copper layers. KiCad 5 and earlier use them in every pad."""
    copper = [row[1] for row in node[1:] if len(row) > 2 and row[2] in ("signal", "power", "mixed", "jumper")]
    return {copper[0]: "F.Cu", copper[-1]: "B.Cu"} if len(copper) > 1 else {}


def rename(footprint, names):
    for node in (footprint, *fields(footprint, "pad")):
        for layers in fields(node, "layer", "layers"):
            layers[1:] = [names.get(name, name) for name in layers[1:]]


def identifier(node):
    value = "".join(field(node, "uuid", "tstamp")[1:2]).lower()
    if re.fullmatch(r"[0-9a-f]{8}", value):
        return "00000000-0000-0000-0000-0000" + value
    return value if re.fullmatch(r"[0-9a-f-]{36}", value) else None


def position(node):
    if not field(node, "at"):
        return 0.0, 0.0, 0.0
    x, y, angle = ([float(v) for v in field(node, "at")[1:4] if v != "unlocked"] + [0.0])[:3]
    if not all(map(math.isfinite, (x, y, angle))):
        raise ValueError("A position isn't finite")
    return x, y, math.radians(angle)


def on(layers, side, kind):
    return any(name in (f"{side}.{kind}", f"*.{kind}", f"F&B.{kind}") for name in layers)


def numbers(node):
    return [float(v) for v in node[1:] if isinstance(v, str) and re.fullmatch(r"[-+.\deE]+", v)]


def drawn(node):
    """Yield every coordinate in a custom pad's drawing, with its distance to the drawn edge."""
    half = max(numbers(field(node, "width")) + numbers(field(field(node, "stroke"), "width")), default=0) / 2
    if node[0] == "gr_circle":
        center, end = (numbers(field(node, name)) for name in ("center", "end"))
        half += math.dist(center, end)
    if node[0] in ("gr_arc", "arc"):
        # An arc can bulge past its points, but never by more than their spread.
        points = [numbers(child) for child in fields(node, "start", "mid", "end")]
        half += max(math.dist(a, b) for a in points for b in points)
    for child in node:
        if isinstance(child, list) and child and child[0] in ("xy", "start", "mid", "end", "center"):
            yield numbers(child), half
        elif isinstance(child, list) and child and child[0] in ("pts", "arc"):
            yield from ((point, half + reach) for point, reach in drawn(child))


def extent(node):
    """Bound the copper around the pad's origin before rotation: left, top, right, bottom."""
    # KiCad gives a pad without a size this one.
    width, height = numbers(field(node, "size"))[:2] if field(node, "size") else (1.524, 1.524)
    dx, dy = (numbers(field(field(node, "drill"), "offset")) + [0, 0])[:2]
    skew = (numbers(field(node, "rect_delta")) + [0, 0])[:2]
    right, down = (width + abs(skew[1])) / 2, (height + abs(skew[0])) / 2
    boxes = [(dx - right, dy - down, dx + right, dy + down)]
    for shape in field(node, "primitives")[1:]:
        boxes += [(x - r, y - r, x + r, y + r) for (x, y), r in drawn(shape)]
    lows, highs = [[box[i] for box in boxes] for i in (0, 1)], [[box[i] for box in boxes] for i in (2, 3)]
    return [*map(min, lows), *map(max, highs)]


def read_pad(node, origin):
    """Read a pad as KiCad loads it. Copper follows the pad's type and openings follow its layers."""
    x, y, angle = origin
    dx, dy, turn = position(node)
    # KiCad ignores a drill on a surface pad and plates a hole on both faces, whatever the file says.
    drill = numbers(field(node, "drill")) if node[2] in ("thru_hole", "np_thru_hole") else []
    layers = field(node, "layers")[1:]
    plated, contact = node[2] == "thru_hole", node[2] != "np_thru_hole"
    # It also drops the number of a pad that lists no copper.
    named = not plated or any(name.rpartition(".")[2] not in TECHNICAL for name in layers)
    return dict(
        id=identifier(node),
        number=node[1] if named else "",
        net="".join(field(node, "net")[-1:]) if field(node, "net") else "",
        x=round(x + dx * math.cos(angle) + dy * math.sin(angle), 6),
        y=round(y - dx * math.sin(angle) + dy * math.cos(angle), 6),
        angle=turn,
        extent=extent(node),
        bore=(drill * 2)[:2],
        drill=min(drill[:2], default=0),
        copper=[plated or contact and on(layers, side, "Cu") for side in "FB"],
        mask=[on(layers, side, "Mask") for side in "FB"],
    )


def reference(node):
    named = [f[2] for f in fields(node, "property") if f[1] == "Reference"]
    named += [f[2] for f in fields(node, "fp_text") if f[1] == "reference"]
    return named[0] if named else ""


def read_footprint(node):
    origin = position(node)
    return dict(
        id=identifier(node),
        reference=reference(node),
        package=node[1],
        back="B.Cu" in field(node, "layer")[1:2],
        dnp="dnp" in field(node, "attr"),
        x=origin[0],
        y=origin[1],
        pads=[read_pad(pad, origin) for pad in fields(node, "pad")],
    )


def name_footprints(footprints):
    """Give each footprint a unique name. Only repeated designators need the longer form."""
    repeated = Counter(f["reference"] for f in footprints)
    places = defaultdict(list)
    for index, f in enumerate(footprints):
        if f["id"] is None:
            f["id"] = f"derived:footprint:{index}"
        places[f["id"]].append(f)
    for same in places.values():
        if len(same) > 1:
            for index, f in enumerate(sorted(same, key=lambda f: (f["x"], f["y"]))):
                f["id"] += f":{index}"
    for f in footprints:
        ref = f["reference"]
        f["name"] = ref if repeated[ref] == 1 and ref else f"{ref} ({f['id']})"
    return footprints


def decode(raw):
    """Old versions of KiCad wrote names in the machine's own encoding."""
    raw = raw.removeprefix(b"\xef\xbb\xbf")
    try:
        return raw.decode()
    except UnicodeDecodeError:
        return raw.decode("latin-1")


def inventory(text):
    if not re.match(r"(\s*#.*\n)*\s*\(\s*kicad_pcb\b", text):
        raise ValueError("Not a KiCad layout")
    footprints = [read_footprint(node) for node in items(text) if node and node[0] in ("footprint", "module")]
    return name_footprints(footprints)


if __name__ == "__main__":
    for kind, maximum in (
        (resource.RLIMIT_AS, 2 * 1024**3),
        (resource.RLIMIT_CPU, 30),
        (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(kind, (maximum, maximum))
    raw = sys.stdin.buffer.read(LIMIT + 1)
    try:
        if len(raw) > LIMIT:
            raise ValueError("Layout exceeds the inventory limit")
        found = json.dumps(inventory(decode(raw)), allow_nan=False)
    except (ValueError, LookupError, TypeError, AttributeError, ArithmeticError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(REFUSED)
    print(found)
