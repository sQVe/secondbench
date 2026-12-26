"""Every limit, family and group that decides a blind score.

The seal records these values, and a repair can't change them.
"""

from trial_rules import SIZE_TOLERANCE

REQUIRED = 29
SHARE = 0.90
# Claims past a limit count as misses, in name order. The first and last are shares of all fitted parts.
UNSETTLED_LIMIT = 0.02
FAMILY_UNSETTLED_LIMIT = 0.10
SIDE_LIMIT = 0.02
# A board with a larger share of unsettled parts gives its slot to the next board in line.
BOARD_UNSETTLED = 0.05
# A family is judged alone from this many parts on this many boards. Smaller ones share a group.
ALONE_PARTS, ALONE_BOARDS = 20, 3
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
GROUPS = {
    "small leaded chips": "sma smb smc sod sot dpak sop msop qfp plcc array".split(),
    "leadless": "qfn son bga crystal".split(),
    "wires and pins": "radial axial to dip".split(),
    "connectors": "header usb hdmi jack jst fpc terminal microSD card battery coax connector".split(),
    "end-cap chips": "resistor capacitor inductor led".split(),
    "the rest": "button switch module spring other".split(),
}
# In mm, how far an imported pad may lie from the layout's own.
POSITION = 0.002
# A view is blank below this share of drawn pixels or this many colors.
INKED, COLORS = 0.005, 6


def limits():
    """Give the values as JSON reads them back, so that they compare equal to a recorded seal."""
    return {
        name: {key: list(value) for key, value in found.items()} if isinstance(found, dict) else found
        for name, found in globals().items() if name.isupper()
    }
