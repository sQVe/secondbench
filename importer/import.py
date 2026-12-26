"""Extract both faces using KiCad 10's board geometry."""

from bisect import bisect_left
from functools import cache
import hashlib
from itertools import chain
import json
from math import hypot
import os
import resource
from pathlib import Path
import sys

preview = sys.argv[1] == "preview"
mode = "standalone" if preview else sys.argv[1]
limit = 32 * 1024**2
# The soft time limit ends the job with its own signal, so a refusal can name it.
processor = 50 if preview else 120
resource.setrlimit(resource.RLIMIT_CPU, (processor, processor + 1))
for kind, maximum in (
    (resource.RLIMIT_AS, (2 if preview else 4) * 1024**3),
    (resource.RLIMIT_FSIZE, 64 * 1024**2),
    (resource.RLIMIT_NOFILE, 256),
    (resource.RLIMIT_CORE, 0),
):
    resource.setrlimit(kind, (maximum, maximum))

source = sys.stdin.buffer.read(limit + 1)
if len(source) > limit:
    sys.exit(17 if preview else 12)
# The owner can agree to an estimated outline for one measurement by naming these exact bytes.
agreed = os.environ.get("ESTIMATE_OUTLINE_SHA256") == hashlib.sha256(source).hexdigest()
estimating = preview and (agreed or sys.argv[2] == "estimate-outline")
sys.path.insert(0, "/")
if preview:
    from preview import DRILLS, NEWER, NO_KICAD, OUTPUT, OUTPUT_LIMIT, check_counts, check_geometry, check_outline, read_layout, saved_by_newer
    source = source.removeprefix(b"\xef\xbb\xbf")
    source, omitted = read_layout(source)

try:
    import pcbnew as k
except ModuleNotFoundError as error:
    if preview and error.name == "pcbnew":
        sys.exit(NO_KICAD)
    raise

from cases import described_size, spend
from connectors import straddle_plug
from families import family, landed, relabelled, suggested, texts, typed
from headers import loose_header, shown_by_model
from housings import housing
from land_patterns import key_socket, key_switch, overlapping
from modules import known_board, names_board, plugged_boards, valued_board
from named_cases import all_lands, box_of, key_over_others, named_case, readable, redrawn, touched, unnamed_case
from stackup import appearance, face_finish
from other_side import Model, body_middles, case_below, hat_socket, move, piece_below
from placement import local, placement_angle
from reconstruct import (
    case_drawing,
    crowded,
    joined_tiles,
    opposite_pair,
    pad_geometry,
    part_role,
    pin_strips,
    reconstruct,
    unpopulated,
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


licences = {
    ("MIT", "ebb3901744654906403da17bb02dc2c1886733a71f7f3b1cf966f2b67d2b2926"),
    ("CC BY-SA 4.0", "e6560063f9b94f2bc9230cd3079a50a077b4c5e04a1137299850e8aa0e73dc85"),
    ("CC BY-SA 4.0", "cc2731bed1b3d28242eaa4bc9992864b28650bdc69fb4c558ce6e0b7bfc74680"),
    ("CC BY-SA 4.0", "60ff0c64f197db99b0f4fe6fbcd2de308117cdd791d99a86edfcaa5c10a82bc6"),
    ("MIT", "8594692bd210dc95139ed54e8ec72bc1f13ca8f02cfd3adad26ee425ef4280b5"),
}
if mode == "standalone":
    pack = dict(title="Standalone preview", licence="Unpublished", credit="Standalone layout")
    notice = b"Private measurement only. No publication rights assumed."
else:
    from steps import convert
    from terminals import candidates, match

    pack = json.loads(Path("/pack.json").read_text())
    notice = Path("/LICENSE").read_bytes()
    if (pack["licence"], digest(notice)) not in licences:
        sys.exit("Unapproved licence or changed notice.")
    if digest(source) != pack["sha256"]:
        sys.exit("Unreviewed board revision.")

Path("board.kicad_pcb").write_bytes(source)
stack = appearance(source)
try:
    board = k.LoadBoard("board.kicad_pcb")
except (OSError, RuntimeError):
    if not preview:
        raise
    board = None
if preview and board is None:
    sys.exit(NEWER if saved_by_newer(source, k.GetMajorMinorVersion()) else 10)
if preview:
    check_counts(board)
outline = k.SHAPE_POLY_SET()
estimated = None
if not board.GetBoardPolygonOutlines(outline, False):
    if not preview:
        sys.exit("Board needs a closed outline.")
    from outer_edge import around_parts, outer_edge, strokes

    estimated = "edge" if strokes(board) else "parts"
    outline = outer_edge(board) if estimated == "edge" else around_parts(board)
    if not outline:
        sys.exit(11)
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


def conductors():
    """Yield everything on a copper layer that has a net. Graphics without a net can bridge two nets."""
    for footprint in footprints:
        for pad in footprint.Pads():
            if pad.GetAttribute() != k.PAD_ATTRIB_NPTH:
                yield pad
        yield from footprint.GraphicalItems()
        yield from footprint.Zones()
    yield from chain(board.GetTracks(), board.Zones(), board.GetDrawings())


def net_copper(copper):
    """Return the copper of each net on one face, apart from the merged copper that the board shows."""
    error = board.GetDesignSettings().m_MaxError
    nets = {}
    for item in conductors():
        if not isinstance(item, k.BOARD_CONNECTED_ITEM) or not item.GetNetname() or not item.IsOnLayer(copper):
            continue
        shapes = nets.setdefault(item.GetNetname(), k.SHAPE_POLY_SET())
        if isinstance(item, k.ZONE):
            item.TransformSolidAreasShapesToPolygon(copper, shapes)
        else:
            item.TransformShapeToPolygon(shapes, copper, 0, error, k.ERROR_INSIDE)
    for shapes in nets.values():
        shapes.Simplify()
        # A hole can cross the edge of a track or overlap another drill.
        if drill_cuts is not None:
            shapes.BooleanSubtract(drill_cuts)
    return [dict(net=net, copper=paths(nets[net])) for net in sorted(nets)]


def rings(polygons):
    result = []
    for index in range(polygons.OutlineCount()):
        lines = [polygons.Outline(index)]
        lines.extend(polygons.Hole(index, i) for i in range(polygons.HoleCount(index)))
        for line in lines:
            result.append([point(line.CPoint(i)) for i in range(line.PointCount())])
    return result


if estimated and not estimating:
    check_outline(rings(outline), mm(bounds.GetWidth()), mm(bounds.GetHeight()))
    sys.exit(16)


def hole_shape(pad):
    shape = k.SHAPE_POLY_SET()
    if not pad.TransformHoleToPolygon(shape, 0, 3000):
        sys.exit(11 if preview else "Invalid drill")
    return shape


def slot(pad):
    size = pad.GetDrillSize()
    return {} if size.x == size.y else dict(slot=rings(hole_shape(pad))[0])


def drawings(fp, angle, *layers):
    center = fp.GetPosition()

    def xy(p):
        return local(mm(p.x-center.x), mm(p.y-center.y), angle)

    lines = []
    for item in fp.GraphicalItems():
        layer = item.GetLayer()
        if layer not in layers or not isinstance(item, k.PCB_SHAPE):
            continue
        shape = item.GetShape()
        if shape == k.SHAPE_T_SEGMENT:
            lines.append([xy(item.GetStart()), xy(item.GetEnd())])
        elif shape in (k.SHAPE_T_RECT, k.SHAPE_T_POLY):
            corners = item.GetRectCorners() if shape == k.SHAPE_T_RECT else item.GetPolyPoints()
            line = [xy(p) for p in corners]
            if line:
                lines.append(line + [line[0]])
        else:
            polygons = k.SHAPE_POLY_SET()
            item.TransformShapeToPolygon(polygons, layer, 0, 5000, k.ERROR_INSIDE)
            for i in range(polygons.OutlineCount()):
                ring = polygons.Outline(i)
                line = [xy(ring.CPoint(j)) for j in range(ring.PointCount())]
                if shape == k.SHAPE_T_CIRCLE and line:
                    line.append(line[0])
                lines.append(line)
    return lines


USER_LAYERS = {k.Dwgs_User, k.Cmts_User, k.Eco1_User, k.Eco2_User, *(getattr(k, f"User_{i}") for i in range(1, 46))}


def user_drawings(fp, angle):
    count = sum(item.GetLayer() in USER_LAYERS for item in fp.GraphicalItems())
    return drawings(fp, angle, *USER_LAYERS) if readable(count) else []


def drawn_mask(mask, openings):
    # A bridge between numbered lands can run through their openings. Only a
    # separate mask drawing identifies another exposed area on the bridge.
    shapes = k.SHAPE_POLY_SET()
    graphics = chain.from_iterable(fp.GraphicalItems() for fp in footprints)
    for item in chain(board.GetDrawings(), graphics):
        if isinstance(item, k.PCB_SHAPE) and item.GetLayer() == mask:
            item.TransformShapeToPolygon(shapes, mask, 0, 3000, k.ERROR_INSIDE)
    if not shapes.OutlineCount():
        return None
    shapes.Simplify()
    shapes.BooleanIntersection(openings)
    return shapes


def drawn_opening(footprint, mask):
    """Return the mask openings that a footprint draws itself."""
    shapes = k.SHAPE_POLY_SET()
    for item in footprint.GraphicalItems():
        if isinstance(item, k.PCB_SHAPE) and item.GetLayer() == mask:
            item.TransformShapeToPolygon(shapes, mask, 0, 3000, k.ERROR_INSIDE)
    return shapes


@cache
def opened(i, mask):
    """Name the numbered surface pads that a footprint opens by a drawing instead of by a setting of the pad."""
    footprint = footprints[i]
    closed = [
        (j, pad) for j, pad in enumerate(footprint.Pads())
        if pad.GetNumber() and pad.GetAttribute() == k.PAD_ATTRIB_SMD and not pad.IsOnLayer(mask)
    ]
    if not closed:
        return frozenset()
    shapes = drawn_opening(footprint, mask)
    return frozenset(j for j, pad in closed if shapes.OutlineCount() and shapes.Contains(pad.GetPosition()))


def contact(pad, copper, clip):
    polygons = k.SHAPE_POLY_SET()
    pad.TransformShapeToPolygon(polygons, copper, 0, 3000)
    size = pad.GetSize()
    drill = pad.GetDrillSize()
    land = dict(
        **point(pad.GetPosition()),
        width=mm(size.x),
        height=mm(size.y),
        outline=rings(polygons),
        drill=mm(min(drill.x, drill.y)),
        **slot(pad),
        number=pad.GetNumber(),
        net=pad.GetNetname(),
        id=pad.m_Uuid.AsString(),
    )
    if clip is not None:
        polygons.BooleanIntersection(clip)
        land["exposed"] = rings(polygons)
    return land


footprints = board.GetFootprints()
if mode != "standalone" and len({fp.m_Uuid.AsString() for fp in footprints}) < len(footprints):
    # Models are assigned by this ID.
    sys.exit("Repeated footprint ID.")

# An explicit marker is only an estimate. Keep it apart from KiCad's own flag, and by position because IDs can repeat.
dnp_evidence = {}
for i, fp in enumerate(footprints):
    marker = unpopulated(fp.GetValue(), [(field.GetName(), field.GetText()) for field in fp.GetFields()])
    if marker and not fp.IsDNP():
        dnp_evidence[i] = dict(dnpEvidence=marker)


def machining_plan(cuts):
    # Overlapping bores form one opening. Preserve every source pad and drill independently.
    material = k.SHAPE_POLY_SET()
    material.BooleanSubtract(outline, cuts)
    if not material.OutlineCount():
        sys.exit(11 if preview else "No laminate left after drilling.")
    plan = []

    def points(line):
        size = line.PointCount()
        if size < 3:
            sys.exit(11 if preview else "Invalid milled edge.")
        return [point(line.CPoint(i)) for i in range(size)]

    for i in range(material.OutlineCount()):
        boundary = points(material.Outline(i))
        holes = [points(material.Hole(i, j)) for j in range(material.HoleCount(i))]
        plan.append(dict(boundary=boundary, holes=holes))
    return dict(milling=plan)


def tooling():
    mounts = []
    cuts = k.SHAPE_POLY_SET()
    samples = slots = 0
    for footprint in footprints:
        for pad in footprint.Pads():
            drill = pad.GetDrillSize()
            if not drill.x:
                continue
            center = pad.GetPosition()
            mount = dict(**point(center), radius=mm(min(drill.x, drill.y)) / 2)
            hole = hole_shape(pad)
            if preview:
                samples += hole.Outline(0).PointCount()
                slots += drill.x != drill.y
                if samples > 64000 or slots > 300:
                    sys.exit(DRILLS)
            if drill.x != drill.y:
                mount["slot"] = rings(hole)[0]
            cuts.AddOutline(hole.Outline(0))
            # A separate even-odd ring would add material where a bore crosses the edge.
            if not outline.Contains(center) or outline.CollideEdge(
                center, None, max(drill.x, drill.y) // 2 + 1
            ):
                outline.BooleanSubtract(hole)
                mount["inOutline"] = True
            mounts.append(mount)
    if not outline.OutlineCount():
        sys.exit(11 if preview else "No laminate left after drilling.")
    if not mounts:
        return mounts, {}, None
    cuts.Simplify()
    if len(mounts) <= 300 and cuts.OutlineCount() == len(mounts):
        return mounts, {}, cuts
    return mounts, machining_plan(cuts), cuts


mounts, milling, drill_cuts = tooling()


if pack.get("modelCatalog") and not pack.get("modelNotice", "").strip():
    sys.exit("Missing STEP attribution.")


def footprint_info(i, fp):
    status = "withheld" if mode == "standalone" else "unresolved"
    inferred = dnp_evidence.get(i, {})
    if fp.IsDNP():
        status = "dnp"
    elif inferred:
        status = "dnp-estimated"
    return dict(id=footprint_ids.get(i, fp.m_Uuid.AsString()), reference=fp.GetReference(), package=fp.GetFPIDAsString(),
                value=fp.GetValue(), back=fp.GetLayer() == k.B_Cu, dnp=fp.IsDNP(), **inferred,
                models=[dict(reference=m.m_Filename, status=status)
                        for m in fp.Models() if m.m_Show],
                pads=[identities.get((i, j), {}).get("id", pad.m_Uuid.AsString()) for j, pad in enumerate(fp.Pads())])


footprint_ids, identities = {}, {}
if mode == "standalone":
    from preview import standalone_ids
    footprint_ids, identities = standalone_ids(source, footprints)

# Record references before conversion rewrites model paths inside the sandbox.
inventory = [footprint_info(i, fp) for i, fp in enumerate(footprints)] if not preview and mode != "publish" else []
audit = {fp["id"]: fp["models"] for fp in inventory}
if mode == "standalone":
    meshes, instances, failed = {}, {}, set()
else:
    meshes, instances, failed = convert(board, pack.get("modelCatalog"), audit, dnp_evidence)
detections = {}
placements = {}
# The parts without a body whose label can still give one, each with the step that tries it.
unfitted = []
# The parts that then still have none, each with the step that takes any clear outline.
undrawn = {k.F_Cu: [], k.B_Cu: []}


# Vias between the lands of KiCad's thermal pads have holes up to 0.3 mm, and the legs of parts start at 0.4 mm.
SMALLEST_LEG = k.FromMM(0.35)


def is_via(pad, lands):
    """Tell a via from a leg beside surface pads of the same number, as of a USB shell."""
    drill = pad.GetDrillSize()
    small = min(drill.x, drill.y) < SMALLEST_LEG
    return drill.x and lands and (small or any(land.HitTest(pad.GetPosition()) for land in lands))


def fitted_contacts(copper, mask, where=k.PAD.GetPosition):
    """Place every contact of the fitted footprints that shows on this face, from left to right with its owner."""
    contacts = []
    for i, fp in enumerate(footprints):
        if fp.IsDNP() or i in dnp_evidence:
            continue
        surface = {}
        for pad in fp.Pads():
            if pad.GetAttribute() == k.PAD_ATTRIB_SMD:
                surface.setdefault(pad.GetNumber(), []).append(pad)
        for j, pad in enumerate(fp.Pads()):
            bare = pad.IsOnLayer(mask) or j in opened(i, mask)
            if pad.GetAttribute() == k.PAD_ATTRIB_NPTH or not (pad.IsOnLayer(copper) and bare):
                continue
            if is_via(pad, surface.get(pad.GetNumber())):
                continue
            p = point(where(pad))
            contacts.append((p["x"], p["y"], i))
    return sorted(contacts)


def middle(pad):
    return pad.GetBoundingBox().GetCenter()


def is_target(i):
    """Tell a bare land that belongs to no part and no net, as a fiducial does."""
    pads = list(footprints[i].Pads())
    return len(pads) == 1 and pads[0].GetNumber() in ("", "~") and not pads[0].GetNetname() and not pads[0].GetDrillSize().x


bare = {i for i in range(len(footprints)) if is_target(i)}
contacts = {k.F_Cu: fitted_contacts(k.F_Cu, k.F_Mask), k.B_Cu: fitted_contacts(k.B_Cu, k.B_Mask)}


# Such a target can lie under a part, so it does not prevent a case.
# The copper of a contact can also lie beside its position.
firm = {
    copper: sorted({c for c in (*contacts[copper], *fitted_contacts(copper, mask, middle)) if c[2] not in bare})
    for copper, mask in ((k.F_Cu, k.F_Mask), (k.B_Cu, k.B_Mask))
}
targets = {
    copper: [contact(footprints[i].Pads()[0], copper, None) for _, _, i in face if i in bare]
    for copper, face in contacts.items()
}


@cache
def lands_of(i, copper):
    return [contact(pad, copper, None) for pad in footprints[i].Pads() if pad.IsOnLayer(copper)]


@cache
def reaches(copper):
    """Return the box around all lands of each footprint on a face, also of parts that are not fitted."""
    found = []
    for i, footprint in enumerate(footprints):
        boxes = [pad.GetBoundingBox() for pad in footprint.Pads() if pad.IsOnLayer(copper)]
        if boxes:
            low = point(k.VECTOR2I(min(b.GetLeft() for b in boxes), min(b.GetTop() for b in boxes)))
            high = point(k.VECTOR2I(max(b.GetRight() for b in boxes), max(b.GetBottom() for b in boxes)))
            found.append((i, low["x"], low["y"], high["x"], high["y"]))
    return found


def neighbours(part, case, copper, owner):
    """Return the lands of each other footprint whose copper can reach under a case."""
    x, y = part["x"], part["y"]
    reach = hypot(abs(case["offsetX"]) + case["width"] / 2, abs(case["offset"]) + case["height"] / 2)
    spend(len(footprints))
    return {
        i: lands_of(i, copper) for i, left, top, right, bottom in reaches(copper)
        if i != owner and left <= x + reach and right >= x - reach and top <= y + reach and bottom >= y - reach
    }  # fmt: skip


@cache
def is_key(i):
    footprint = footprints[i]
    back = footprint.GetLayer() == k.B_Cu
    return key_switch(list(bores(footprint, placement_angle(footprint.GetOrientationDegrees(), back))), back) is not None


def stated(footprint):
    """Read what a footprint says about itself. This text comes from an untrusted file and only selects a type."""
    models = [m.m_Filename for m in footprint.Models() if m.m_Show]
    fields = [(field.GetName(), field.GetText()) for field in footprint.GetFields()]
    return texts(
        footprint.GetReference(), footprint.GetFPIDAsString(), footprint.GetValue(),
        footprint.GetLibDescription(), footprint.GetKeywords(), models, fields,
    )  # fmt: skip


def bores(footprint, angle):
    """Return the holes and lands of a footprint, also those without copper, in its own frame."""
    origin = footprint.GetPosition()
    for pad in footprint.Pads():
        spot, hole = pad.GetPosition() - origin, pad.GetDrillSize()
        place = local(mm(spot.x), mm(spot.y), angle)
        yield pad.GetNumber(), place["x"], place["y"], mm(hole.x), mm(hole.y), pad.GetAttribute() != k.PAD_ATTRIB_NPTH


def projected_footprint(i, copper, legend, pads, copper_only):
    footprint = footprints[i]
    on_face = footprint.GetLayer() == copper
    inferred = dnp_evidence.get(i, {})
    mounted = on_face and not footprint.IsDNP() and not inferred
    models = instances.get(footprint.m_Uuid.AsString(), []) if mounted else []
    if not pads and not copper_only and not models and not on_face:
        return None
    angle = placement_angle(footprint.GetOrientationDegrees(), on_face and copper == k.B_Cu)
    part = dict(
        **point(footprint.GetPosition()),
        reference=footprint.GetReference(),
        value=footprint.GetValue(),
        package=footprint.GetFPIDAsString(),
        angle=angle,
        pads=pads,
        mounted=mounted,
        models=models,
    )
    if copper_only:
        part["copperOnly"] = copper_only
    if footprint.m_Uuid.AsString() in failed and mounted:
        part["modelFallback"] = True
    if on_face:
        fab = drawings(footprint, angle, k.F_Fab if copper == k.F_Cu else k.B_Fab)
        court = drawings(footprint, angle, k.F_CrtYd if copper == k.F_Cu else k.B_CrtYd)
        # Trial imports have no separate footprint inventory.
        if not preview and not any((pads, copper_only, models, fab, court, footprint.IsDNP(), inferred)):
            return None
        part["layout"] = dict(
            fabrication=fab,
            courtyard=court,
            dnp=footprint.IsDNP(),
            **inferred,
            role=part_role(part),
            excludedFromBom=bool(footprint.GetAttributes() & k.FP_EXCLUDE_FROM_BOM),
        )
        if mounted:
            drawing = case_drawing(part, fab)
            ink = drawings(footprint, angle, legend) if not drawing and pads else []

            def blocked(case):
                return crowded(part, case, contacts[copper], i)

            def estimated(part, words):
                estimate = reconstruct(part, drawing, court, ink, blocked)
                estimate = estimate or housing(part, pad_geometry(part), drawing, court, ink, blocked)
                estimate = shown_by_model(estimate, part, [m.m_Filename for m in footprint.Models() if m.m_Show])
                if not models:
                    said = family(words, pad_geometry(part), pads)
                    whole = joined_tiles(part)
                    board = None
                    # A drawing around drilled pins does not show that the board stands above them.
                    if not estimate or estimate["evidence"].startswith("drilled-"):
                        silk = ink or drawings(footprint, angle, legend)
                        files = [m.m_Filename for m in footprint.Models()]
                        board = known_board(part, pad_geometry(part), [*fab, *silk], words.words, files)
                    if board:
                        estimate = board
                    elif estimate:
                        estimate = redrawn(part, estimate, said, drawing, court, blocked)
                    else:
                        whole = all_lands(part)
                        estimate = not said and valued_board(part, pad_geometry(part), [*fab, *silk], blocked)
                        estimate = estimate or named_case(
                            whole, said, drawing, silk, court,
                            lambda case: crowded(part, case, firm[copper], i),
                            lambda: user_drawings(footprint, angle),
                            lambda: targets[copper],
                        )  # fmt: skip
                        files = [(m.m_Filename, m.m_Show) for m in footprint.Models()]
                        estimate = estimate or loose_header(part, pad_geometry(part), fab or silk, words.words, files, blocked)
                    ends = pad_geometry(whole)
                    estimate = typed(whole, estimate, said or landed(words, estimate, ends, whole["pads"], drawing or ink), ends)
                    if not estimate and part_role(part) == "unknown":
                        switch = key_switch(list(bores(footprint, angle)), copper == k.B_Cu)
                        if switch and blocked(switch):
                            switch = key_over_others(part, switch, lambda: neighbours(part, switch, copper, i), is_key)
                        estimate = switch
                return estimate

            def from_drawing():
                whole = all_lands(part)
                case = unnamed_case(
                    whole, words, drawing, ink or drawings(footprint, angle, legend), court,
                    lambda case: neighbours(part, case, copper, i),
                    lambda: user_drawings(footprint, angle),
                    lambda: targets[copper],
                    [m.m_Filename for m in footprint.Models()],
                )  # fmt: skip
                ends = pad_geometry(whole)
                said = case and (family(words, pad_geometry(part), pads) or suggested(words, pin_strips(ends)))
                return typed(whole, case, said, ends)

            def put(case):
                if case:
                    part["fit"] = case
                    if fab and not models and "depth" not in case:
                        size = described_size(footprint.GetLibDescription())
                        if size:
                            part["layout"]["bodySizeMm"] = size

            words = stated(footprint)
            put(estimated(part, words))
            again = relabelled(part, words)
            if again and "fit" not in part:
                unfitted.append((part, lambda: put(estimated(*again))))
            if not models and "fit" not in part:
                undrawn[copper].append((part, lambda: put(from_drawing())))
    if len(models) == 1 and pads and not meshes[models[0]]["terminalFinish"]:
        key = models[0]
        if key not in detections:
            detections[key] = candidates(meshes[key])
        match(part, copper == k.B_Cu, detections[key])
    if mode != "publish":
        part["footprintId"] = footprint_ids.get(i, footprint.m_Uuid.AsString())
    return part


def face(copper, mask, legend):
    parts = []
    openings = layer(mask)
    drawings_on_mask = drawn_mask(mask, openings)
    for i, footprint in enumerate(footprints):
        pads, copper_only = [], []
        for j, pad in enumerate(footprint.Pads()):
            if pad.GetAttribute() == k.PAD_ATTRIB_NPTH or not pad.IsOnLayer(copper):
                continue
            if pad.IsOnLayer(mask):
                lands = pads
                clip = openings if pad.GetSolderMaskExpansion(mask) < 0 else None
            else:
                lands = pads if j in opened(i, mask) else copper_only
                clip = drawings_on_mask
            lands.append(contact(pad, copper, clip) | identities.get((i, j), {}))
        part = projected_footprint(i, copper, legend, pads, copper_only)
        if part is not None:
            placements.setdefault(i, []).append(part)
            parts.append(part)
    vias = [
        dict(**point(via.GetPosition()), drill=mm(via.GetDrillValue()), tented=via.IsTented(copper))
        for via in board.GetTracks()
        if isinstance(via, k.PCB_VIA) and via.IsOnLayer(copper)
    ]
    silk = layer(legend)
    silk.BooleanSubtract(openings)
    return dict(
        finish=face_finish(stack, "F" if copper == k.F_Cu else "B"),
        parts=parts,
        vias=vias,
        copper=paths(layer(copper)),
        nets=net_copper(copper),
        silk=paths(silk),
        openings=paths(openings),
    )


marks = Path("/markings.json")
thickness = mm(board.GetDesignSettings().GetBoardThickness())
front = face(k.F_Cu, k.F_Mask, k.F_SilkS)
rear = face(k.B_Cu, k.B_Mask, k.B_SilkS)


def on_board(part, x, y):
    relative = local(x, y, -part["angle"])
    center = k.VECTOR2I(
        round((part["x"] + relative["x"]) * 1e6) + origin.x,
        round((part["y"] + relative["y"]) * 1e6) + origin.y,
    )
    return outline.Contains(center)


def fitted_below(i, pair):
    """Move a part to its other face if its 3D model or the layout of a HAT shows that it lies there."""
    footprint = footprints[i]
    part, other = sorted(pair, key=lambda p: not p["mounted"])
    models = [
        Model(m.m_Filename, m.m_Offset.z, (m.m_Rotation.x, m.m_Rotation.y), m.m_Scale.z)
        for m in footprint.Models() if m.m_Show
    ]  # fmt: skip
    far = k.B_Cu if footprint.GetLayer() == k.F_Cu else k.F_Cu

    def places():
        lines = [outline.Outline(n) for n in range(outline.OutlineCount())]
        rim = [point(line.CPoint(n)) for line in lines for n in range(line.PointCount())]
        return [tuple(point(p.GetPosition()).values()) for p in footprint.Pads() if p.HasHole()], rim

    hidden = [Path(m.m_Filename.replace("\\", "/")).name for m in footprint.Models() if not m.m_Show]
    texts = footprint.GetLibDescription(), footprint.GetKeywords(), *hidden
    socket = hat_socket(part, other, models, texts, places) if far == k.B_Cu else None
    if socket and not crowded(other, socket, contacts[far], i):
        move(part, other, "hat", socket)
        return True
    piece = piece_below(part, other, models, thickness)
    if not piece:
        return False
    # Paste on one face only shows the face that is soldered.
    pasted = {layer for pad in footprint.Pads() for layer in (k.F_Paste, k.B_Paste) if pad.IsOnLayer(layer)}
    if pasted == {k.F_Paste if far == k.B_Cu else k.B_Paste}:
        return False
    layers = (k.B_Fab, k.B_SilkS, k.B_CrtYd) if far == k.B_Cu else (k.F_Fab, k.F_SilkS, k.F_CrtYd)
    drawn = [drawings(footprint, other["angle"], layer) for layer in layers]
    fields = [(field.GetName(), field.GetText()) for field in footprint.GetFields()]
    words = footprint.GetLibDescription(), footprint.GetKeywords(), fields
    seated = dict(other, mounted=True, layout=dict(role="unknown", fabrication=drawn[0], courtyard=drawn[2]))

    def blocked(case):
        # The usual rules open no target, so none may lie under this part.
        return crowded(other, case, firm[far], i) or touched(other, box_of(case), targets[far])

    def put():
        case = case_below(seated, piece, len(models) == 1, words, drawn, blocked, labelled=True)
        if case:
            other["fit"] = case

    case = case_below(seated, piece, len(models) == 1, words, drawn, blocked)
    if not all(on_board(face, *place) for face, place in body_middles(part, other, case, drawn[0] or drawn[2])):
        return False
    move(part, other, "model", case)
    unfitted.append((other, put))
    return True


def key_seated(i, pair):
    """Return the socket that a key switch plugs into from the other face, its part and the housing of the switch.

    Its lands show the face that it is soldered to.
    """
    footprint = footprints[i]
    part = next((p for p in pair if p["mounted"]), None)
    if not part or part.get("fit") or part["models"] or part["layout"]["role"] != "unknown":
        return None
    surfaces = [p for p in pair if any(not pad["drill"] for pad in p["pads"])]
    if len(surfaces) != 1:
        return None
    face = surfaces[0]
    if any(not pad["drill"] for p in pair if p is not face for pad in p.get("copperOnly", ())):
        return None
    below = (footprint.GetLayer() == k.B_Cu) == (face is part)

    def flat(pads):
        shapes = zip(pads, pad_geometry(dict(face, pads=pads)) or ())
        return [(pad["number"], *shape) for pad, shape in shapes if not pad["drill"]]

    masked = flat(face.get("copperOnly", []))
    found = key_socket(list(bores(footprint, face["angle"])), flat(face["pads"]), not below, masked)
    if not found:
        return None
    case, switch = found
    near, far = (k.B_Cu, k.F_Cu) if below else (k.F_Cu, k.B_Cu)
    if crowded(face, case, firm[near], i) or touched(face, box_of(case), targets[near]):
        return None
    # Another part in the place of the switch shows two ways to use it.
    if crowded(face, switch, firm[far], i):
        return None
    return part, face, case, switch, far


def join_faces(footprint, pair):
    part, other = sorted(pair, key=lambda p: not p["mounted"])
    if not part["mounted"] or part["layout"]["role"] != "unknown":
        return
    if not part["layout"]["fabrication"] and len(part["pads"]) == 2 and len(other["pads"]) == 4:
        layer = k.B_Paste if footprint.GetLayer() == k.F_Cu else k.F_Paste
        paste = [p.GetNumber() for p in footprint.Pads() if p.IsOnLayer(layer)]
        hints = [model.m_Filename for model in footprint.Models() if model.m_Show]
        alternate = opposite_pair(part, other, hints, paste)
        if alternate:
            part["mounted"] = False
            part.pop("fit", None)
            other["mounted"] = True
            other["fit"] = alternate
            return
    if part.get("fit"):
        return

    plug = straddle_plug(part, other, thickness, lambda x, y: on_board(part, x, y))
    if plug:
        part["fit"] = plug
        axis = plug["axis"]
        center, span = ("offset", "height") if axis else ("offsetX", "width")
        edge = plug[center] - plug["opening"] * plug[span] / 2
        part["estimatedTail"] = dict(axis=axis, start=edge)
        other["estimatedTail"] = dict(axis=axis, start=edge if part["angle"] == other["angle"] else -edge)


seated = {i: found for i, pair in placements.items() if (found := key_seated(i, pair))}
for copper, side in (k.F_Cu, front), (k.B_Cu, rear):
    switches = [(p, p["fit"]) for p in side["parts"] if p.get("fit", {}).get("evidence") == "standard-holes"]
    sockets = {id(face): i for i, (_, face, _, _, far) in seated.items() if far == copper}
    switches += [seated[i][1::2] for i in sockets.values()]
    # Two places that cannot hold a switch at once are alternatives, and the file does not say which one is used.
    for part in overlapping(switches):
        if id(part) in sockets:
            del seated[sockets[id(part)]]
        else:
            del part["fit"]

for i, pair in placements.items():
    if i in seated:
        part, face, case, *_ = seated[i]
        if face is part:
            part["fit"] = case
        else:
            move(part, face, "lands", case)
    elif len(pair) == 2 and not fitted_below(i, pair):
        join_faces(footprints[i], pair)


def sketches():
    """Collect the straight strokes on each user layer of the board and the places of texts that name a board."""
    names = [k.Dwgs_User, k.Cmts_User, k.Eco1_User, k.Eco2_User]
    layers = {index: [] for index in (*names, *(getattr(k, f"User_{i}") for i in range(1, 46)))}
    sides = dict.fromkeys(layers) | {k.F_SilkS: False, k.F_Fab: False, k.B_SilkS: True, k.B_Fab: True}
    titles = []
    for item in board.GetDrawings():
        if isinstance(item, k.PCB_TEXT) and item.GetLayer() in sides and names_board(item.GetText(), paired=True):
            spot = tuple(point(item.GetBoundingBox().GetCenter()).values())
            titles.append((spot, sides[item.GetLayer()], item.GetText()))
        # KiCad also counts a text box as a shape.
        if item.GetLayer() not in layers or not isinstance(item, k.PCB_SHAPE) or isinstance(item, k.PCB_TEXTBOX):
            continue
        shape = item.GetShape()
        if shape == k.SHAPE_T_SEGMENT:
            layers[item.GetLayer()].append([point(item.GetStart()), point(item.GetEnd())])
        elif shape in (k.SHAPE_T_RECT, k.SHAPE_T_POLY):
            corners = item.GetRectCorners() if shape == k.SHAPE_T_RECT else item.GetPolyPoints()
            line = [point(p) for p in corners]
            layers[item.GetLayer()].append(line + line[:1])
    return layers.values(), titles


files = {id(part): [m.m_Filename for m in footprints[i].Models()] for i, pair in placements.items() for part in pair}
strokes, titles = sketches()
for part, case in plugged_boards(strokes, rings(outline), (front["parts"], rear["parts"]), titles, files):
    part["fit"] = case

# A label only adds a body, so every rule for the written reference goes first.
for part, put in unfitted:
    if part["mounted"] and "fit" not in part:
        put()

for parts, waiting in ((front["parts"], undrawn[k.F_Cu]), (rear["parts"], undrawn[k.B_Cu])):
    raised = [(p, p["fit"]) for p in parts if "seat" in p.get("fit", {})]
    for part, put in waiting:
        if part["mounted"] and "fit" not in part:
            put()
            # A part that reaches up into a plugged board would show that one of the two is wrong.
            if raised and "fit" in part and any(overlapping([(part, part["fit"]), board]) for board in raised):
                del part["fit"]

result = dict(
    version=1,
    width=mm(bounds.GetWidth()), height=mm(bounds.GetHeight()),
    outline=rings(outline), mounts=mounts, meshes=meshes, **milling,
    thickness=thickness,
    **front,
    back=rear,
    title=pack["title"], licence=pack["licence"], credit=pack["credit"],
    notice=notice.decode() + pack.get("modelNotice", ""),
    markings=json.loads(marks.read_text()) if marks.exists() else [],
)

if preview:
    result["title"] = "Private preview"
    if omitted:
        result["omitted"] = omitted
    if estimated:
        result["outlineEstimated"] = estimated
    check_geometry(result)
elif mode != "publish":
    result = dict(mode=mode, source=digest(source), kicad=k.GetBuildVersion(), board=result,
                  inventory=inventory, catalog=pack.get("modelCatalog"),
                  markings=digest(marks.read_bytes()) if marks.exists() else None,
                  extractorMaxRssKiB=max(resource.getrusage(who).ru_maxrss
                              for who in (resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN)))
payload = json.dumps(result, allow_nan=False)
if preview and len(payload) >= OUTPUT_LIMIT:
    sys.exit(OUTPUT)
print(payload)
