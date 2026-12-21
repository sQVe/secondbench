"""Extract the reviewed GM-702B front using KiCad 10's board geometry."""

import hashlib
import json
from pathlib import Path
import sys

import pcbnew as k


def digest(data):
    return hashlib.sha256(data).hexdigest()


if digest(Path("/LICENSE").read_bytes()) != "60ff0c64f197db99b0f4fe6fbcd2de308117cdd791d99a86edfcaa5c10a82bc6":
    sys.exit("Unapproved licence. Expected SparkFun CC BY-SA 4.0 hardware terms.")

source = sys.stdin.buffer.read(1_000_000)
if digest(source) != "7b70fa67529a5ddd0d8175475771721af6c1776944a71bd21b00b88db76070f7":
    sys.exit("Unreviewed board revision.")

Path("board.kicad_pcb").write_bytes(source)
board = k.LoadBoard("board.kicad_pcb")
edge, = [item for item in board.GetDrawings() if item.GetLayer() == k.Edge_Cuts]
origin = edge.GetStart()


def mm(distance):
    return distance / 1_000_000


def point(position):
    return dict(x=mm(position.x - origin.x), y=mm(position.y - origin.y))


def layer(index):
    polygons = k.SHAPE_POLY_SET()
    board.ConvertBrdLayerToPolygonalContours(index, polygons)
    polygons.Simplify()
    return polygons


def contour(line):
    points = []
    for index in range(line.PointCount()):
        p = line.CPoint(index)
        points.append(f"{mm(p.x-origin.x):g},{mm(p.y-origin.y):g}")
    return "M" + " ".join(points) + "Z"


def paths(polygons):
    paths = []
    for index in range(polygons.OutlineCount()):
        outline = contour(polygons.Outline(index))
        holes = [contour(polygons.Hole(index, i)) for i in range(polygons.HoleCount(index))]
        paths.append(outline + "".join(sorted(holes)))
    return sorted(paths)


def contact(pad):
    size = pad.GetSize()
    width, height = mm(size.x), mm(size.y)
    if pad.GetOrientationDegrees() % 180:
        width, height = height, width
    radius = 0
    if pad.GetShape() == k.PAD_SHAPE_CIRCLE:
        radius = width / 2
    elif pad.GetShape() == k.PAD_SHAPE_ROUNDRECT:
        radius = mm(pad.GetRoundRectCornerRadius())
    elif pad.GetShape() != k.PAD_SHAPE_RECT:
        sys.exit("Unsupported pad shape")
    return dict(**point(pad.GetPosition()), width=width, height=height, radius=radius,
                drill=mm(pad.GetDrillSize().x), number=pad.GetNumber(),
                net=pad.GetNetname(), id=pad.m_Uuid.AsString())


def estimated_body(footprint):
    package = footprint.GetFPIDAsString().split(":")[1]
    if "0603" in package:
        kind = {"R": "resistor", "C": "capacitor", "LED": "led"}[package.split("_")[0]]
        return dict(kind=kind, width=1.6, height=0.8, offset=0)
    if package.startswith("JST_"):
        return dict(kind="socket", width=5.9, height=4.2, offset=2.6)
    if package == "GM-X02":
        return dict(kind="sensor", width=5, height=5, offset=0)
    if package.startswith("TSSOP"):
        return dict(kind="chip", width=3, height=3, offset=0)
    if package == "SOT23-5":
        return dict(kind="chip", width=1.6, height=2.9, offset=0)
    return None


parts = []
mounts = []
for footprint in board.GetFootprints():
    if footprint.GetLayer() != k.F_Cu or not footprint.Pads():
        continue
    pads = [contact(pad) for pad in footprint.Pads()]
    if footprint.GetValue() == "Standoff":
        mounts.extend(dict(x=p["x"], y=p["y"], radius=p["drill"]/2) for p in pads)
        continue
    parts.append(dict(**point(footprint.GetPosition()), reference=footprint.GetReference(),
                      value=footprint.GetValue(), package=footprint.GetFPIDAsString(),
                      angle=footprint.GetOrientationDegrees(), pads=pads,
                      estimatedBody=estimated_body(footprint)))

vias = [dict(**point(via.GetPosition()), drill=mm(via.GetDrillValue()))
        for via in board.GetTracks() if isinstance(via, k.PCB_VIA)]
silk = layer(k.F_SilkS)
silk.BooleanSubtract(layer(k.F_Mask))
end = point(edge.GetEnd())
print(json.dumps(dict(width=end["x"], height=end["y"], parts=parts, vias=vias,
                      mounts=mounts, copper=paths(layer(k.F_Cu)), silk=paths(silk))))
