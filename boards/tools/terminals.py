"""Match isolated feet and pins without treating CAD colours as proof of contact."""

import base64
from collections import Counter
from typing import NamedTuple

from placement import model_axes

import numpy as np

from appearance import islands


class Foot(NamedTuple):
    vertices: list[int]
    points: np.ndarray
    metallic: bool = False
    section: np.ndarray | None = None


def metal_evidence(mesh, count):
    factors = np.full(count, np.nan)
    if "primitives" in mesh:
        ranges = np.frombuffer(base64.b64decode(mesh["primitives"]), "<u4").reshape(-1, 5)
        for start, n, _, _, material in ranges:
            factor = mesh["materials"][material].get("metallicFactor")
            if factor is not None:
                factors[start : start + n] = factor
    return factors


def bore_section(faces):
    # A tapered lead can clear the drill at its tip but intersect the rim at the board.
    adjacent = np.roll(faces, -1, axis=1)
    crossing = (faces[:, :, 2] < 0) & (adjacent[:, :, 2] >= 0)
    reverse = (adjacent[:, :, 2] < 0) & (faces[:, :, 2] >= 0)
    start, end = faces[crossing | reverse], adjacent[crossing | reverse]
    fraction = -start[:, 2:] / (end[:, 2:] - start[:, 2:])
    rim = start[:, :2] + fraction * (end[:, :2] - start[:, :2])
    return np.vstack((faces[faces[:, :, 2] < 0, :2], rim))


def candidates(mesh):
    def array(key, dtype):
        return np.frombuffer(base64.b64decode(mesh[key]), dtype).reshape(-1, 3)

    xyz = array("positions", "<f4").astype(float)
    triangles = array("indices", "<u4")
    factors = metal_evidence(mesh, len(xyz))
    # Stay below the bend where adjacent leads can join the same moulded body.
    # A straight post may span the board plane in a single long triangle.
    heights = xyz[triangles, 2]
    low = triangles[(heights <= 0.35).all(axis=1) | (heights < -0.025).any(axis=1)]
    if not len(low):
        return [], None
    ids, inverse = np.unique(low, return_inverse=True)
    # CAD tessellation duplicates vertices at changes of surface normal.
    _, representatives, welded = np.unique(xyz[ids].round(4), axis=0, return_index=True, return_inverse=True)
    groups = {}
    for vertex, key in zip(ids, welded):
        groups.setdefault(key, []).append(int(vertex))
    feet = []
    for cluster in islands(welded[inverse.reshape(-1, 3)]):
        vertices = sorted(i for key in np.unique(cluster) for i in groups[key])
        points = xyz[vertices]
        bottom = points[:, 2].min()
        if bottom > 0.04 or points[:, 2].max() < 0.08:
            continue
        base = points[points[:, 2] <= bottom + 0.01, :2]
        if len(base) < 3 or np.linalg.matrix_rank(base - base[0], tol=0.005) < 2:
            continue
        evidence = factors[vertices]
        if (evidence < 0.2).any():
            continue
        metallic = bool((evidence >= 0.5).all())
        if bottom < -0.025:
            section = bore_section(xyz[ids[representatives[cluster]]])
            feet.append(Foot(vertices, points, metallic, section))
            continue
        # A round surface boss without metal evidence is not a terminal.
        if not metallic and len(np.unique(base.round(4), axis=0)) >= 8:
            radius = np.linalg.norm(base - (base.min(axis=0) + base.max(axis=0)) / 2, axis=1)
            if np.ptp(radius) < 0.02:
                continue
        feet.append(Foot(vertices, points, metallic))

    top = xyz[(array("normals", "i1")[:, 2] == 127) & (xyz[:, 2] >= xyz[:, 2].max() - 0.01), :2]
    body = None
    if len(top) >= 3:
        size = np.ptp(top, axis=0)
        center = (top.min(axis=0) + top.max(axis=0)) / 2
        if size.min() >= 1 and (abs(center) < size * 0.1).all():
            body = dict(width=round(float(size[0]), 4), height=round(float(size[1]), 4))
    return feet, body


def inside(points, pad):
    ring = np.array([(p["x"], p["y"]) for p in pad["outline"][0]])
    if len(ring) < 3 or (points.min(axis=0) < ring.min(axis=0) - 1e-5).any():
        return False
    if (points.max(axis=0) > ring.max(axis=0) + 1e-5).any():
        return False
    edges = np.roll(ring, -1, axis=0) - ring
    delta = points[:, None, :] - ring
    cross = edges[:, 0] * delta[:, :, 1] - edges[:, 1] * delta[:, :, 0]
    return (cross >= -1e-7).all() or (cross <= 1e-7).all()


def overlaps(points, pad):
    ring = pad["outline"][0]
    return all(
        points[:, axis].min() < max(p[key] for p in ring)
        and points[:, axis].max() > min(p[key] for p in ring)
        for axis, key in enumerate(("x", "y"))
    )


def hull(points):
    """Return the corners of the smallest convex shape around the points, counterclockwise with Y up."""
    order = [tuple(p) for p in np.unique(points, axis=0)]
    corners = []
    for row in (order, order[::-1]):
        chain = []
        for x, y in row:
            while len(chain) > 1:
                (a, b), (c, d) = chain[-2:]
                if (c - a) * (y - b) - (d - b) * (x - a) > 0:
                    break
                chain.pop()
            chain.append((x, y))
        corners += chain[:-1]
    return np.array(corners)


def touches(points, pad):
    """Tell whether a foot covers any of a pad's copper, not only its bounding box."""
    if not overlaps(points, pad):
        return False
    corners = hull(points)
    sides = np.roll(corners, -1, axis=0) - corners

    def inward(vectors):
        return sides[:, 0] * vectors[:, 1] - sides[:, 1] * vectors[:, 0]

    x, y = corners.mean(axis=0)
    within = False
    for ring in pad["outline"]:
        for a, b in zip(ring, ring[1:] + ring[:1]):
            start, step = np.array([a["x"], a["y"]]), np.array([b["x"] - a["x"], b["y"] - a["y"]])
            # Clip the edge of the copper to the foot.
            low, high = 0, 1
            for depth, slope in zip(inward(start - corners), inward(np.tile(step, (len(corners), 1)))):
                if abs(slope) < 1e-12:
                    high = high if depth > 1e-9 else 0
                elif slope > 0:
                    low = max(low, -depth / slope)
                else:
                    high = min(high, -depth / slope)
            if high - low > 1e-6:
                return True
            if (a["y"] > y) != (b["y"] > y) and x < a["x"] + (y - a["y"]) * step[0] / step[1]:
                within = not within
    return within


def contained(points, pad):
    # A conservative rectangle avoids accepting a cluster across a concave notch.
    if len(pad["outline"]) == 1 and inside(points, pad):
        return True
    lo, hi = points.min(axis=0), points.max(axis=0)
    for i, ring in enumerate(pad["outline"]):
        winding = False
        for a, b in zip(ring, ring[1:] + ring[:1]):
            x, y = a["x"], a["y"]
            u, v = b["x"], b["y"]
            if min(x, u) <= hi[0] and max(x, u) >= lo[0] and min(y, v) <= hi[1] and max(y, v) >= lo[1]:
                return False
            if (y > lo[1]) != (v > lo[1]) and lo[0] < x + (u - x) * (lo[1] - y) / (v - y):
                winding = not winding
        if winding != (i == 0):
            return False
    return True


def match(part, back, detection):
    feet, body = detection
    pads = [pad for pad in part["pads"] if pad["outline"]]
    rotation = np.array(model_axes(part["angle"], back))
    leads = []
    claims = Counter()
    confirmed = set()
    for foot in feet:
        points = foot.points[:, :2] @ rotation + [part["x"], part["y"]]
        touched = [pad for pad in pads if touches(points, pad)]
        claims.update(pad["id"] for pad in touched)
        if len(touched) != 1:
            continue
        pad = touched[0]
        if pad.get("number") == "":
            continue
        pin = foot.section is not None
        if pin:
            if not pad.get("number") or not pad["drill"] or pad.get("slot"):
                continue
            if not contained(points, pad):
                continue
            delta = foot.section @ rotation + [part["x"] - pad["x"], part["y"] - pad["y"]]
            if np.linalg.norm(delta, axis=1).max() > pad["drill"] / 2:
                continue
        elif pad["drill"] or not contained(points, pad):
            continue
        if foot.metallic:
            confirmed.add(pad["id"])
        leads.append(dict(padId=pad["id"], vertices=foot.vertices, **({"pin": True} if pin else {})))
    leads = [lead for lead in leads if claims[lead["padId"]] == 1]
    if len(leads) < 2 and not any(l["padId"] in confirmed for l in leads):
        return
    part["estimatedTerminals"] = leads
    if body and len(leads) >= 3:
        part["estimatedBody"] = body
