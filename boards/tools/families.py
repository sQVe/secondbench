"""Read what a part is from whole words that its footprint and symbol state about it."""

import re
from typing import NamedTuple

from housings import past

# The caps bound the work for hostile text. A description can be long, but it names the part first.
_TEXT = 200
_FIELDS = 6
_SEARCHED = 64
_FIELD = re.compile(r"(?:description|category|manufacturer|mfr?|package|case/package)(?:[ _]?\d)?", re.I)

# Many parts mention a connector or a switch that they work with, so only the usual designators count.
_CONNECTOR = r"(?:J|P|CN|CON|CONN|X|TB|BT|BAT|USB|SD)\d"
_SWITCH = r"(?:S|SW|KEY|BTN|K|ENC|B)\d"
_CHIP = r"(?:U|IC|Q|D|CR|VR|T|TR)\d"
_CONTACTS = r"[sd\d]p[sd\d]t"


def _words(pattern):
    return re.compile(rf"(?<![a-z])(?:{pattern})(?![a-z])")


# Family, the type of its body, the designators that can carry it, and its words. KiCad, IPC and JEDEC use these.
# A maker's part number is no family.
_FAMILIES = [
    (family, kind, re.compile(reference, re.I), _words(words))
    for family, kind, reference, words in (
        ("terminal", "socket", _CONNECTOR, r"terminal[-_ ]?blocks?|barrier[-_ ]?(?:blocks?|strips?)|screw[-_ ]?term(?:inal)?s?"),
        ("box", "header", _CONNECTOR, r"(?:box|shrouded|idc)[-_ ]?header|idc"),
        ("card", "socket", _CONNECTOR, r"micro[-_ ]?sd|sd[-_ ]?card|sdhc|(?:nano|micro)?[-_ ]?sim[-_ ]?card|nano[-_ ]?sim|smart[-_ ]?card|iso[-_ ]?7816|card[-_ ]?(?:socket|slot|holder|reader)"),
        ("jack", "socket", _CONNECTOR, r"(?:audio|power|barrel|phone|modular)?[-_ ]?jack|rj-?\d+|\dp\dc|trrs?"),
        ("coax", "socket", _CONNECTOR, r"bnc|(?:rp[-_ ]?)?sma|smb|m?mcx|u\.?fl"),
        ("din", "socket", _CONNECTOR, r"(?:mini[-_ ]?)?din[-_ ]?\d(?!\d)"),
        ("usb", "socket", _CONNECTOR, r"(?:micro|mini)?[-_ ]?usb(?:[-_ ]?[abc])?\d?"),
        ("hdmi", "socket", _CONNECTOR, r"hdmi"),
        ("fpc", "socket", _CONNECTOR, r"fpc|ffc"),
        ("jst", "socket", _CONNECTOR, r"jst"),
        ("battery", "socket", _CONNECTOR, r"(?:battery|coin[-_ ]?cell|cell)[-_ ]?(?:holder|retainer|clip)"),
        ("relay", "through", r"(?:K|REL|RL|RLY|RY)\d", r"relays?|relais"),
        ("encoder", "switch", _SWITCH, r"(?:rotary[-_ ]?)?encoder"),
        ("switch", "switch", _SWITCH, rf"sw|(?:dip|slide|toggle)?[-_ ]?switch(?:es)?|(?:push[-_ ]?)?buttons?|tact(?:ile)?|joystick|{_CONTACTS}"),
        ("potentiometer", "through", r"(?:R|RV|VR|P|POT)\d", r"potentiometer|trimmer|trimpot"),
        ("varistor", "through", r"(?:R|RV|VR|VDR)\d", r"varistor"),
        ("buzzer", "through", r"(?:BZ|LS|B)\d", r"buzzer"),
        ("inductor", "inductor", r"(?:L|FB)\d", r"(?:ferrite|inductor|choke)s?|l_\d{4}"),
        ("crystal", "crystal", r"(?:Y|X|Q|XTAL|OSC|G)\d", r"crystals?|x-?tal|oscillators?|resonator|hc-?49"),
        ("led", "led", r"(?:D|LED|DS)\d", r"leds?"),
        ("bga", "leadless", _CHIP, r"[a-z]{0,2}bga|lga|[a-z]{0,3}csp"),
        ("qfn", "leadless", _CHIP, r"[a-z]{0,2}(?:qfn|dfn|qfpn)|[a-z]{1,2}\d?son"),
        ("mems", "leadless", r"(?:MK|MIC)\d", r"mems"),
        ("dpak", "chip", _CHIP, r"to-?(?:252|263|268)(?:aa|ab)?|d\d?-?pak"),
        ("sot", "chip", r"(?:U|IC|Q|D|CR|VR|T|TR|Y|X|XTAL|OSC)\d", r"t?sot-?\d+|sc-?(?:59|70|88|89)a?|to-?(?:236|243|253|261)(?:a[a-d])?"),
        ("diode", "chip", r"(?:D|CR)\d", r"sod-?(?:80|\d{3})|do-?21[4-9][a-z]{0,2}|sm[abc]f?"),
        ("sop", "chip", _CHIP, r"soic|so-?\d+|[a-z]{0,2}sop|lfpak"),
        ("qfp", "chip", _CHIP, r"[a-z]{0,2}qfp"),
        ("dip", "through", r"(?:U|IC|RN)\d", r"[pc]?di[pl]"),
        ("to", "through", _CHIP, r"to-?(?!236|243|252|253|261|263|268|269|277)\d+"),
    )
]  # fmt: skip
_CONTACT_FORM = _words(_CONTACTS)
# This maker is known for terminal blocks, but it calls its plug-in headers connectors.
_PHOENIX = _words(r"phoenix[-_ ]?contact")
_CONNECTS = _words(r"connectors?")
# A description can mention the screw that holds a part down.
_SCREW = _words(r"screw(?![-_ ]?hole)")
_RELAY = _words(r"relays?|relais")
# Old descriptions call every footprint a module, and many chips are converters, so only names count for these.
_MODULE = _words(r"modules?|(?:ac|dc)[-_/ ]?dc[-_ ]?converter|converter[-_ ]?(?:ac|dc)[-_/ ]?dc")
_MODULAR = re.compile(r"(?:U|IC|PS|M|MOD|A)\d", re.I)
_PORT = re.compile(_CONNECTOR, re.I)
_FEMALE = _words(r"(?:pin[-_ ]?)?socket|receptacle|female")
_PIN_HEADER = _words(r"pin[-_ ]?header")
_MALE = _words(r"pin[-_ ]?header|male|plug")
_D_SUB = _words(r"d-?sub(?:miniature)?|d[abce]-?(?:9|15|25|37)")
# These take the place of the part that the other words describe.
_STAND_IN = _words(r"adapt[eo]rs?|heat[-_ ]?sinks?|mounting[-_ ]?holes?|test[-_ ]?points?|stand-?offs?")
_PUSHED = _words(r"push(?:[-_ ]?buttons?)?|buttons?|tact(?:ile)?")
_UNPUSHED = _words(r"slide|toggle|rocker|lever|joystick|dip|[sd]pdt|dpst|encoder|horizontal|angled?|side|lying")
# The viewer draws these from their names, with their leads to the left and right.
_VIEWED = re.compile(
    r"^sot-?23(?:-3)?(?:_|$)|^sot-?23-5$|^(?:d_)?sod-?(?:123|323)f?(?:_|$)"
    r"|(?:^|_)(?:[tv]ssop|lga|qfn|soic)-\d+_\d|^(?:r|c|led)_\d{4}"
)


class Texts(NamedTuple):
    """What a footprint says about itself, in lower case and capped. It never leaves the import."""

    reference: str
    names: tuple
    words: tuple


class Family(NamedTuple):
    """The type of a part's body. The name is empty if the words name several families of one type."""

    name: str
    kind: str
    pushed: bool = False
    families: tuple = ()


def texts(reference, package, value, description, tags, models, fields):
    """Collect the text that can name a part. The library nickname describes a collection, so it is left out."""

    def clean(text):
        parts = text[: 4 * _TEXT].lower().split()
        # The address of a data sheet names its folders, not the part.
        return " ".join(p for p in parts if not re.search(r"://|^www\.|\.pdf", p))[:_TEXT]

    names = [package.rpartition(":")[2]]
    # Several models show the pieces of an assembly, so none of them names the whole.
    if len(models) == 1:
        file = models[0].replace("\\", "/").rpartition("/")[2]
        names.append(re.sub(r"(?:\.[a-z]{3,4}){1,2}$", "", file[-_TEXT:], flags=re.I))
    stated = [text for name, text in fields[:_SEARCHED] if _FIELD.fullmatch(name.strip()[:_TEXT])]
    words = [value, description, tags, *stated[:_FIELDS]]
    return Texts(reference[:_TEXT], tuple(map(clean, names)), tuple(map(clean, words)))


def family(texts):
    """Name the one type that all words of a part agree on, or None."""
    names, everything = " | ".join(texts.names), " | ".join(texts.names + texts.words)
    # A description can mention the holes or the heat sink that a part needs.
    if _STAND_IN.search(names):
        return None
    if _RELAY.search(everything):
        # The contacts of a relay are named like those of a switch.
        everything = _CONTACT_FORM.sub(" ", everything)
    found = {
        name: kind
        for name, kind, reference, words in _FAMILIES
        if reference.match(texts.reference) and words.search(everything)
    }
    if _MODULAR.match(texts.reference) and _MODULE.search(names):
        found["module"] = "module"
    female, male = bool(_FEMALE.search(everything)), bool(_MALE.search(everything))
    kinds = set()
    if _PORT.match(texts.reference):
        if _D_SUB.search(everything):
            if female == male:
                return None
            found["d-sub"] = "socket" if female else "header"
        if _SCREW.search(names) or _PHOENIX.search(everything) and not _CONNECTS.search(everything):
            found["terminal"] = "socket"
        # A pin header can carry the signals of such a port.
        if "usb" in found and male and not _PIN_HEADER.search(everything):
            found["usb"] = "plug"
        elif male:
            kinds.add("header")
    elif not found:
        return None
    if female:
        kinds.add("socket")
    kinds.update(found.values())
    # A module can have the lands of a leadless chip.
    if len(kinds) != 1 or kinds == {"leadless"} and _MODULE.search(everything):
        return None
    pushed = bool(_PUSHED.search(everything)) and not _UNPUSHED.search(everything)
    return Family(next(iter(found)) if len(found) == 1 else "", kinds.pop(), pushed, tuple(found))


def lead_axis(pads, box):
    """Return the axis along which every contact lies past one of two opposite walls, as bent leads do."""
    for axis in (0, 1):
        outs = [past(p, box) for p in pads]
        beyond = [p[axis] < box[axis] or p[axis] > box[axis + 2] for p in pads]
        if all(beyond) and all(not out[1 - axis] and not out[3 - axis] for out in outs):
            sides = {p[axis] > box[axis] for p in pads}
            return axis if len(sides) == 2 else None
    return None


def drawn_as(name, case, said, pads):
    """Return a surface case in the shape of its type, if its contacts lie where that shape shows them."""
    x, y, w, h = case["offsetX"], case["offset"], case["width"] / 2, case["height"] / 2
    box = x - w, y - h, x + w, y + h
    if said.kind == "switch":
        return dict(case, kind="switch") if said.pushed else None
    axis = lead_axis(pads, box)
    if _VIEWED.search(name) and axis != 1:
        return None
    if said.kind == "chip":
        return None if axis is None else dict(case, kind="chip", axis=axis)
    seated = all(all(o < p[2 + i % 2] for i, o in enumerate(past(p, box))) for p in pads)
    if said.kind in ("leadless", "crystal"):
        return dict(case, kind=said.kind) if seated else None
    if said.kind in ("inductor", "led") and len(pads) == 2 and seated:
        a, b = pads
        axis = int(abs(a[0] - b[0]) < 0.05)
        if abs(a[1 - axis] - b[1 - axis]) < 0.05 and min(a[axis], b[axis]) < (x, y)[axis] < max(a[axis], b[axis]):
            return dict(case, kind=said.kind, axis=axis)
    return None


def typed(part, case, said, pads):
    """Give a plain case the type that its words name. It keeps its size, and its shape unless the pads prove better."""
    if not case or not said or case["kind"] not in ("through", "neutral") or said.kind == case["kind"]:
        return case
    # The rows of a module only bound its middle.
    if case["evidence"] == "module-rows":
        return case
    name = part["package"].lower().rpartition(":")[2]
    drilled = all(p["drill"] for p in part["pads"])
    if drilled and said.kind in ("chip", "leadless", "inductor") or not drilled and said.kind == "through":
        return case
    lands = [p for p, land in zip(pads, part["pads"]) if land["number"] and not land["drill"]]
    return not drilled and lands and drawn_as(name, case, said, lands) or dict(case, type=said.kind)
