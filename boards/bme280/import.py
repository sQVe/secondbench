"""Extract the reviewed KiCad 7 subset for this revision only."""

import hashlib
import json
from pathlib import Path
import shlex
import sys


def approved(data, digest):
    return hashlib.sha256(data).hexdigest() == digest


if not approved(Path("/LICENSE").read_bytes(),
                "8594692bd210dc95139ed54e8ec72bc1f13ca8f02cfd3adad26ee425ef4280b5"):
    sys.exit("Unapproved licence. Expected the reviewed MIT notice.")

source = sys.stdin.buffer.read(100_000)
if not approved(source, "19450fb179450b561f121ddbc5602b49dd72019d0ae3b389184759e080f7ebed"):
    sys.exit("Unreviewed board revision.")


def expressions(tokens):
    result = []
    for token in tokens:
        if token == ")":
            break
        result.append(expressions(tokens) if token == "(" else token)
    return result


def children(node, name):
    return [item for item in node if isinstance(item, list) and item[0] == name]


def field(node, name):
    value, = children(node, name)
    return value[1:]


lexer = shlex.shlex(source.decode(), posix=True)
lexer.wordchars += ".-+*/"
board, = expressions(iter(lexer))
edge, = children(board, "gr_rect")
left, top = map(float, field(edge, "start"))
right, bottom = map(float, field(edge, "end"))
origin = (-left, -top)


def point(node, name="at", offset=origin):
    x, y = map(float, field(node, name))
    return dict(x=round(x + offset[0], 6), y=round(y + offset[1], 6))


def line(node, width, offset=origin):
    return dict(start=point(node, "start", offset), end=point(node, "end", offset),
                width=float(width))


def text(node, label, offset=origin):
    effects = field(node, "effects")
    return dict(**point(node, offset=offset), label=label, left=bool(children(effects, "justify")),
                height=float(field(field(effects, "font"), "size")[0]))


def pad(node, offset):
    width, height = map(float, field(node, "size"))
    radius = 0
    if node[3] == "circle":
        radius = width / 2
    if node[3] == "roundrect":
        radius = min(width, height) * float(field(node, "roundrect_rratio")[0])
    drill = float(field(node, "drill")[0]) if node[2] == "thru_hole" else 0
    return dict(**point(node, offset=offset), width=width, height=height, radius=radius,
                drill=drill, number=node[1], net=field(node, "net")[1], id=field(node, "tstamp")[0])


parts = []
labels = [text(node, node[1]) for node in children(board, "gr_text")]
silk = []
for footprint in children(board, "footprint"):
    position = point(footprint)
    offset = position["x"], position["y"]
    reference, value = children(footprint, "fp_text")
    labels.append(text(reference, reference[2], offset))
    for node in children(footprint, "fp_line"):
        if field(node, "layer") == ["F.SilkS"]:
            silk.append(line(node, field(field(node, "stroke"), "width")[0], offset))
    parts.append(dict(**position, reference=reference[2], value=value[2], package=footprint[1],
                      pads=[pad(node, offset) for node in children(footprint, "pad")]))

tracks = [line(node, field(node, "width")[0]) for node in children(board, "segment")
          if field(node, "layer") == ["F.Cu"]]
vias = [dict(**point(node), size=float(field(node, "size")[0]), drill=float(field(node, "drill")[0]))
        for node in children(board, "via")]
print(json.dumps(dict(width=right-left, height=bottom-top, parts=parts, labels=labels,
                      tracks=tracks, vias=vias, silk=silk)))
