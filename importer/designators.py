"""Read the kind of part from a reference that a person wrote by hand."""

import re

# Only letters that name one kind of part count. J_, S_, H_, MH_ and TP_ can also start the name of a signal, a hole
# or a jumper. A hyphen or a space can join any two words, as in D-SUB.
_LABELLED = re.compile(r"(?:U|IC|R|RN|RV|C|D|LED|Q|L|FB|K|RL|SW|F|T|Y|BZ|LS)(?=_+[^\W_]|_+@|\?$)")


def designator(reference):
    """Return R1 for a reference such as R_GATE or R?, and any other reference unchanged.

    The rules for bodies read only the letters and the digit after them. Never show or store the result.
    """
    letters = _LABELLED.match(reference)
    return f"{letters[0]}1" if letters else reference
