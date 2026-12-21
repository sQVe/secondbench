"""Extract a reviewed front layer using KiCad 10's board geometry."""

import hashlib
import json
from pathlib import Path
import sys

import pcbnew as k


def digest(data):
    return hashlib.sha256(data).hexdigest()


licences = {
    ("CC BY-SA 4.0", "60ff0c64f197db99b0f4fe6fbcd2de308117cdd791d99a86edfcaa5c10a82bc6"),
    ("MIT", "8594692bd210dc95139ed54e8ec72bc1f13ca8f02cfd3adad26ee425ef4280b5"),
}
pack = json.loads(Path("/pack.json").read_text())
notice = Path("/LICENSE").read_bytes()
if (pack["licence"], digest(notice)) not in licences:
    sys.exit("Unapproved licence or changed notice.")

source = sys.stdin.buffer.read()
if digest(source) != pack["sha256"]:
    sys.exit("Unreviewed board revision.")

Path("board.kicad_pcb").write_bytes(source)
board = k.LoadBoard("board.kicad_pcb")
outline = k.SHAPE_POLY_SET()
if not board.GetBoardPolygonOutlines(outline, False):
    sys.exit("Board needs a closed outline.")
bounds = outline.BBox()
origin = bounds.GetOrigin()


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


def rings(polygons):
    result = []
    for index in range(polygons.OutlineCount()):
        lines = [polygons.Outline(index)]
        lines.extend(polygons.Hole(index, i) for i in range(polygons.HoleCount(index)))
        for line in lines:
            result.append([point(line.CPoint(i)) for i in range(line.PointCount())])
    return result


def contact(pad):
    polygons = k.SHAPE_POLY_SET()
    pad.TransformShapeToPolygon(polygons, k.F_Cu, 0, 3000)
    size = pad.GetSize()
    drill = pad.GetDrillSize()
    if drill.x != drill.y:
        sys.exit("Slotted drill requires an explicit cutout.")
    return dict(**point(pad.GetPosition()), width=mm(size.x), height=mm(size.y),
                outline=rings(polygons), drill=mm(drill.x), number=pad.GetNumber(),
                net=pad.GetNetname(), id=pad.m_Uuid.AsString())


parts = []
mounts = []
for footprint in board.GetFootprints():
    pads = []
    for pad in footprint.Pads():
        if pad.GetAttribute() == k.PAD_ATTRIB_NPTH:
            drill = pad.GetDrillSize()
            if drill.x != drill.y:
                sys.exit("Unsupported slotted mounting hole.")
            mounts.append(dict(**point(pad.GetPosition()), radius=mm(drill.x)/2))
        elif pad.IsOnLayer(k.F_Cu) and pad.IsOnLayer(k.F_Mask):
            pads.append(contact(pad))
    if not pads:
        continue
    parts.append(dict(**point(footprint.GetPosition()), reference=footprint.GetReference(),
                      value=footprint.GetValue(), package=footprint.GetFPIDAsString(),
                      angle=footprint.GetOrientationDegrees(), pads=pads,
                      front=footprint.GetLayer() == k.F_Cu))

vias = [dict(**point(via.GetPosition()), drill=mm(via.GetDrillValue()),
             tented=via.IsTented(k.F_Cu))
        for via in board.GetTracks() if isinstance(via, k.PCB_VIA) and via.IsOnLayer(k.F_Cu)]
silk = layer(k.F_SilkS)
silk.BooleanSubtract(layer(k.F_Mask))
marks = Path("/markings.json")
print(json.dumps(dict(width=mm(bounds.GetWidth()), height=mm(bounds.GetHeight()),
                      outline=rings(outline), parts=parts, vias=vias, mounts=mounts,
                      copper=paths(layer(k.F_Cu)), silk=paths(silk),
                      title=pack["title"], licence=pack["licence"], credit=pack["credit"],
                      notice=notice.decode(), markings=json.loads(marks.read_text()) if marks.exists() else [])))
