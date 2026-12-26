"""Compare one imported projection with the independent inventory, and probe it."""

from collections import Counter, defaultdict
import math
from statistics import median

from baseline import measure, source_geometry
from blind_inputs import Fault, points
from blind_limits import POSITION


def compare(footprints, board):
    """Match every imported pad and drill to the independent inventory, up to one translation."""
    faces = (board, board["back"])
    source, imported = defaultdict(list), defaultdict(list)
    for f in footprints:
        for p in f["pads"]:
            for side in (0, 1):
                if p["copper"][side]:
                    source[side, f["reference"], p["number"]].append(p | dict(footprint=f["name"]))
    for side, face in enumerate(faces):
        for part in face["parts"]:
            for p in [*part["pads"], *part.get("copperOnly", ())]:
                imported[side, part["reference"], p["number"]].append(p)
    # Repeated designators can leave no pad with a name of its own, so pair equal groups in order.
    common = [k for k in source.keys() & imported.keys() if len(source[k]) == len(imported[k])]
    if not common:
        raise ValueError("No pads in common with the layout")

    def offset(axis):
        pairs = [zip(*(sorted(p[axis] for p in pads[k]) for pads in (source, imported)), strict=True) for k in common]
        return median(want - found for pair in pairs for want, found in pair)

    shift = [offset(axis) for axis in ("x", "y")]
    issues, owners, nets = [], {}, defaultdict(set)
    for key in sorted(source.keys() | imported.keys()):
        rest = list(imported[key])
        for want in source[key]:
            at = [want["x"] - shift[0], want["y"] - shift[1]]
            near = [p for p in rest if max(abs(p["x"] - at[0]), abs(p["y"] - at[1])) <= POSITION]
            near = [p for p in near if abs(p["drill"] - want["drill"]) <= POSITION]
            found = next((p for p in near if want["id"] in (p["id"], p.get("sourceId"))), None)
            found = found or next((p for p in near if not want["id"] and p["id"].startswith("derived:")), None)
            if found is None:
                issues.append(f"pad {key} at {want['x']}, {want['y']}")
                continue
            rest.remove(found)
            nets[want["net"]].add(found["net"])
            owner = (want["footprint"], want["number"])
            if owners.setdefault(found["id"], owner) != owner:
                issues.append(f"shared pad ID {found['id']}")
        issues += [f"extra pad {key}" for _ in rest]
    renamed = [name for names in nets.values() for name in names]
    if any(len(names) > 1 for names in nets.values()) or len(set(renamed)) != len(renamed):
        issues.append("merged or split nets")
    drills = [(p["x"] - shift[0], p["y"] - shift[1]) for f in footprints for p in f["pads"] if p["drill"]]
    holes = [(m["x"], m["y"]) for m in board["mounts"]]
    # Tiny differences can sort holes in one row or column in another order, so take the nearest one.
    left_over = list(holes)
    for drill in drills:
        nearest = min(left_over, key=lambda hole: math.dist(drill, hole), default=None)
        if nearest and math.dist(drill, nearest) <= 2 * POSITION:
            left_over.remove(nearest)
    if len(drills) != len(holes) or left_over:
        issues.append("drills")
    refs = Counter(p["reference"] for face in faces for p in face["parts"] if "layout" in p)
    if refs != Counter(f["reference"] for f in footprints):
        issues.append("footprints")
    return dict(issues=issues, pads=len(owners), drills=len(holes), shift=shift), owners


def gauge(board, rays):
    """Measure the drawn board. A script that breaks down says nothing about the import."""
    try:
        return measure(board, rays)
    except (ValueError, LookupError) as error:
        raise Fault(f"The measurement broke down: {error}") from error


def check(board, footprints, probes):
    """Return the evidence that scoring needs from one projection."""
    result = dict(geometry=source_geometry(board))
    if board["meshes"] or board["markings"] or board["licence"] != "Unpublished":
        return result | dict(failure="Private import used optional assets")
    planned = points(footprints, probes)
    try:
        matched, owners = compare(footprints, board)
        left, top = matched["shift"]
        rays = [
            dict(x=p["x"] - left, y=p["y"] - top, back=p["back"], padId=None, bore=kind == "drill")
            for kind, p in planned
        ]
        measured, audit = gauge(board, rays)
        names = {(f["reference"], f["id"]): f["name"] for f in footprints}
        placements = {}
        for key, (part, found) in measured.items():
            name = names.get((part["reference"], key))
            if name is None or name in placements:
                raise ValueError("Imported footprint identity differs from the layout")
            placements[name] = {k: found[k] for k in found if k != "marking"}
    except (ValueError, KeyError) as error:
        return result | dict(failure=f"Projection check failed: {error}")
    hits = [
        dict(kind=kind, x=p["x"], y=p["y"], back=p["back"], elevation=ray["elevation"], openBore=ray.get("openBore"))
        | dict(owner=owners.get(ray["actual"], ["unknown", ray["actual"]]) if ray["actual"] else None)
        for (kind, p), ray in zip(planned, audit["rays"], strict=True)
    ]
    return result | dict(layout=matched, placements=placements, rays=hits, front=audit["front"], back=audit["back"])
