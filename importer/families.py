"""Read what a part is from whole words that its footprint and symbol state about it."""

import re
from typing import NamedTuple

from designators import designator
from housings import past, pin_field
from leadless import bent_leads, flat_terminals, is_radio, outlines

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


# Common letters for a kind of part. The list is chosen, not taken from a standard. Many other designators, such as VO
# or RESET, only say what a part does in the circuit.
_USUAL = re.compile(
    r"(?:A|AE|ANT|AT|B|BAT|BT|BTN|BZ|C|CN|CON|CONN|CP|CR|D|DL|DS|E|ENC|F|FB|FD|FID|FL|G|GPS|H|HS|HY|IC|J|JP|K|KEY"
    r"|L|LD|LED|LS|M|MES|MH|MIC|MK|MOD|MOT|MP|N|NT|OSC|P|POT|PS|Q|R|REL|RL|RLY|RN|RT|RV|RY|S|SC|SD|SH|SP|SW|T|TB|TC"
    r"|TH|TP|TR|U|UN|USB|V|VDR|VR|W|X|XTAL|Y|Z)\d",
    re.I,
)


# These letters have one meaning in most layouts. Others, such as U, K and M, have several.
_LETTERS = [
    (kind, re.compile(rf"(?:{letters})\d", re.I))
    for kind, letters in (("inductor", "L|FB"), ("switch", "S|SW|BTN|KEY"), ("crystal", "Y|XTAL|OSC"))
]


def _words(pattern):
    return re.compile(rf"(?<![a-z])(?:{pattern})(?![a-z])")


# Family, the type of its body, the designators that can carry it, and its words. KiCad, IPC and JEDEC use these.
# A maker's part number is no family, except for the series below.
_FAMILIES = [
    (family, kind, re.compile(reference, re.I), _words(words))
    for family, kind, reference, words in (
        ("terminal", "socket", _CONNECTOR, r"terminal[-_ ]?blocks?|barrier[-_ ]?(?:blocks?|strips?)|screw[-_ ]?term(?:inal)?s?"),
        ("box", "header", _CONNECTOR, r"(?:box|shrouded|idc)[-_ ]?header|idc"),
        ("card", "socket", _CONNECTOR, r"pci[-_ ]?e(?:xpress)?[-_ ]?(?:x\d+[-_ ]?)?(?:socket|slot|connector)|micro[-_ ]?sd|sd[-_ ]?card|sdhc|(?:nano|micro)?[-_ ]?sim[-_ ]?card|nano[-_ ]?sim|smart[-_ ]?card|iso[-_ ]?7816|card[-_ ]?(?:socket|slot|holder|reader)"),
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
        ("diode", "chip", r"(?:D|CR)\d", r"sod-?(?:80|\d{3}[a-z]{0,2})|do-?21[4-9][a-z]{0,2}|sm[abc]f?"),
        ("sop", "chip", _CHIP, r"soic|so-?\d+|[a-z]{0,2}sop|lfpak"),
        ("qfp", "chip", _CHIP, r"[a-z]{0,2}qfp"),
        ("dip", "through", r"(?:U|IC|RN)\d", r"[pc]?di[pl]"),
        ("to", "through", _CHIP, r"to-?(?!236|243|252|253|261|263|268|269|277)\d+"),
    )
]  # fmt: skip
_CARD = next(words for name, _, _, words in _FAMILIES if name == "card")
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
# These words name a part with its own contacts for wires, even if its symbol is described as a pin header.
_WIRED = _words(r"terminal[-_ ]?blocks?|screw(?:[-_ ]?term(?:inal)?s?)?(?![-_ ]?(?:hole|lock|flange|mount))")
# These name contacts for a part that is not on the board.
_LEADS_AWAY = _words(r"headers?|wires?|cables?|strip|breakout")
_D_SUB = _words(r"d-?sub(?:miniature)?|d[abce]-?(?:9|15|25|37)")
# Terminal blocks and headers for plugs of the Würth WR-TBL line, by the six digits after 691. In each of them the
# maker's 3D model, https://github.com/WurthElektronik/KiCad-Library, stands in its own footprint and covers what the
# drawn case hides. Do not add a series without that proof: other models are turned or show contacts, and plugs for a
# cable, coding keys and marker cards share the prefix.
_WURTH_SERIES = frozenset((
    "101710 102710 102810 103110 104700 111710 131710 131810 133710 201520 201720 213510 213610 213710 213810 "
    "214110 214300 216410 216510 216710 216810 216900 216910 218410 221320 235510 236510 241510 241610 241710 "
    "242510 242600 242610 242710 242910 243300 243410 244500 244510 244600 244700 244800 244810 249510 252700 "
    "252710 253400 253410 253500 253510 253600 253700 253710 253900 253910 305130 305140 305330 305340 311400 "
    "311500 311700 312410 312510 312710 313410 313510 313710 314520 317410 317510 317710 318400 318500 318700 "
    "321100 321300 322110 322310 325310 347000 382000 382010 382030 412120 412220 412320 412420 416500 416600 "
    "417220 417320 417420 418220 418320 418420 502710 701110 701130 701140 701340 701350 701530 701540 701550 "
    "701740"
).split())  # fmt: skip
# The fourth digit of the series gives the pitch in millimetres, and the last two digits of the number give the pins.
_WURTH_NUMBER = re.compile(r"(?<![a-z\d])691([0-9]{3}([0-9])[0-9]{2})[01]([0-9]{2})(?:[bs]|mb?)?(?![a-z\d])")
_WURTH_PITCH = {"0": 2.5, "1": 3.5, "2": 7, "3": 3.81, "4": 7.62, "5": 5.08, "6": 10.16, "7": 5, "8": 10, "9": 7.5}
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


def relabelled(part, texts):
    """Return a part and its texts under what its label stands for, such as R1 for R_GATE, or None."""
    read = designator(texts.reference)
    if read == texts.reference or part["layout"]["role"] != "unknown" or not allows(texts.names, read):
        return None
    return dict(part, reference=read, labelled=True), texts._replace(reference=read)


def allows(names, read):
    """Tell whether the names of a part leave its letters their meaning. R_ENC on an encoder is no resistor."""
    stated = " | ".join(names)
    allowed = [bool(reference.match(read)) for _, _, reference, words in _FAMILIES if words.search(stated)]
    # The name of one type can also be that of another, as SMA for a diode and a socket.
    return not allowed or any(allowed)


def numbered(text, pads, lands):
    """Tell whether the one Würth number in a text is a known series and promises the pins that the part has."""
    found = {match.groups() for match in _WURTH_NUMBER.finditer(text)}
    if len(found) != 1:
        return False
    series, pitch, count = found.pop()
    if series not in _WURTH_SERIES or not all(land["drill"] for land in lands):
        return False
    return pin_field(pads, lands, int(count), 1, _WURTH_PITCH[pitch]) is not None


def family(texts, pads=(), lands=()):
    """Name the one type that all words of a part agree on, or None. Only the pads can confirm a part number."""
    names, everything = " | ".join(texts.names), " | ".join(texts.names + texts.words)
    # A description can mention the holes or the heat sink that a part needs.
    if _STAND_IN.search(names):
        return None
    if _RELAY.search(everything):
        # The contacts of a relay are named like those of a switch.
        everything = _CONTACT_FORM.sub(" ", everything)
    usual = _USUAL.match(texts.reference)
    named = {
        name: (kind, words)
        for name, kind, reference, words in _FAMILIES
        if (reference.match(texts.reference) or not usual) and words.search(everything)
    }
    # Without a usual designator less speaks for a type, so one of the names must state it.
    if not usual and not any(words.search(names) for _, words in named.values()):
        return None
    if not usual and "box" not in named and _LEADS_AWAY.search(names):
        return None
    found = {name: kind for name, (kind, _) in named.items()}
    if _MODULAR.match(texts.reference) and _MODULE.search(names):
        found["module"] = "module"
    own = texts.names[0]
    # A card socket is often numbered as a chip. Then only its own name counts, because chips for cards mention them.
    if re.match(r"U\d", texts.reference, re.I) and _CARD.search(own):
        found["card"] = "socket"
    female = bool(_FEMALE.search(everything))
    male = bool(_MALE.search(own if _WIRED.search(own) else everything))
    kinds = set()
    if _PORT.match(texts.reference) or not usual:
        if _D_SUB.search(everything):
            if female == male:
                return None
            found["d-sub"] = "socket" if female else "header"
        if _SCREW.search(names) or _PHOENIX.search(everything) and not _CONNECTS.search(everything):
            found["terminal"] = "socket"
        # Other texts can hold the number of a part that goes with this one.
        if numbered(" | ".join(texts.names + texts.words[:1]), pads, lands):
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


def suggested(texts, board=False):
    """Name the likely type of a part that only its outline shows, from weaker signs than a family needs.

    The words of its own name go first, then rows of pins under a board, then the usual meaning of its designator.
    """
    kinds = {kind for _, kind, _, words in _FAMILIES if words.search(texts.names[0])}
    if len(kinds) == 1:
        return Family("", kinds.pop())
    port = _PORT.match(texts.reference)
    if kinds or board and not port:
        return None if kinds else Family("", "module")
    if port:
        return Family("", "socket")
    return next((Family("", kind) for kind, reference in _LETTERS if reference.match(texts.reference)), None)


def landed(texts, case, pads, lands, drawing=()):
    """Name a leadless chip whose words name no type, if its lands fit no other part."""
    if not case or not pads or case["kind"] != "neutral" or not re.match(r"(?:U|IC|Q)\d", texts.reference, re.I):
        return None
    everything = " | ".join(texts.names + texts.words)
    if _MODULE.search(everything) or is_radio(everything) or any(land["drill"] for land in lands):
        return None
    # A drawing can show the leads around the case.
    if any(bent_leads(pads, box) for box in outlines(drawing)):
        return None
    x, y, w, h = case["offsetX"], case["offset"], case["width"] / 2, case["height"] / 2
    return Family("", "leadless") if flat_terminals(pads, (x - w, y - h, x + w, y + h)) else None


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


# The prefixes of chips that are sold in a DIP, each with the numbers that its makers put behind it. Sockets and
# modules have numbers of the same form under other prefixes: SA143000, DS1009-14, ED3014 and STM32F103.
_CHIP_NUMBERS = (
    # Amplifiers, comparators, timers and sound
    r"TL\d{3}|TLC\d{3,4}|LM\d{3,5}|LF[1-4]\d\d|LMC\d{3,4}|NE[56]\d{2,3}|UA7\d\d|OP\d{2,3}|OPA\d{3,4}|INA1\d\d",
    r"AD[5-8]\d{2,3}|CA3\d{3}|RC4136|(?:J?RC|NJM|BA|KA)45[5-8]\d|TDA\d{4}|PT2\d{3}|XR-?2\d{3}|ICM7\d{3}",
    r"V(?:2164|33[2-8]0)|SSM2\d{3}|CEM33\d\d|AS33\d\d|YM[23]\d{3}|AY-3-89\d\d|SN76\d{3}",
    # Logic
    r"(?:SN|CD|MC|MM|DM|HD|M|N)?[57]4(?:L|S|F|H|C|LS|AS|ALS|HC|HCT|AC|ACT|AHC|AHCT|LV|LVC|ABT|BCT)\d{2,5}|SN74\d{2,3}",
    r"(?:CD|HEF|HCF)4\d{3,4}",
    # Interfaces, drivers, converters and supplies
    r"SN[67]5\d{3,4}|MAX\d{3,4}|MCP\d{3,5}|MCP23S\d\d|UL[NQ]2\d{3}|L272|L29\d|IRS?2\d{3,4}",
    r"TC4\d{3}|PCF8\d{3}|DS13\d\d|(?:ADC|DAC)08\d\d|MC[136]\d{3,4}|LTC?1\d{3}|ICL[78]\d{3}|(?:UCC?|SG)[123][58]\d\d|TL7\d{3}",
    # Optocouplers. A 4n25 is a capacitor.
    r"(?-i:[46]N)\d{2,3}|MOC3\d{3}|PC8\d\d|EL8\d\d|HCPL-?\d{4}|TLP\d{3,4}|CNY(?:17|74)|LTV-?8\d\d",
    # Processors, memories and programmable logic
    r"ATMEGA\d{1,4}|ATTINY\d{1,4}|AT89[CS]\d{2,4}|(?:DS)?PIC\d\d(?:C|CE|F|LF|HV)\d{2,5}",
    r"(?:DS)?PIC\d\dFJ\d{2,3}[A-Z]{2}\d{3}|MSP430[A-Z]\d{3,4}|[DP]8[0-27]C?\d\d|MC68[AB]\d\d|Z80|Z84C\d{2,4}|[RW]65C\d\d|TMS\d{4}|(?:HM|HY|KM)6\d{3,5}|AS[67]C\d{4,5}",
    r"(?:M|AT|AM|CAT|TMS|W|X)?(?:(?:24|27|28|93)C|(?:24|25|93)(?:LC|AA)|2[89]F)\d{2,4}",
    r"(?:GAL|PAL|PALCE|ATF)\d\d[A-Z]{1,2}\d{1,2}",
)
# Letters for the version, the temperature and the package. A dash can add the speed or the package.
_ORDERED = r"(?:[A-Z]{1,4}\d{0,2})?(?:-\d{1,3}[A-Z]{0,3}(?:/S?P)?|-P[CDNU]?|-[CEI]/?S?P|_DIP\d{0,2}|/NOPB|#PBF|\+)?"
# These say that a part is not fitted, even when they are joined to its number.
_UNFITTED = r"(?!.*(?:DN[A-Z]|N[CFMPU]|NO|NOT|NONE|NOFIT|OPEN|OMIT|SKIP)\d*$)"
_CHIP = re.compile(rf"{_UNFITTED}(?:{'|'.join(_CHIP_NUMBERS)}){_ORDERED}", re.I | re.A)


def names_chip(value):
    """Tell whether a value is the number of a chip whose prefix is used for chips in a DIP."""
    return bool(_CHIP.fullmatch(value.strip(" ")))
