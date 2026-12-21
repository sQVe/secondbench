"""Match isolated feet and pins without treating CAD colours as proof of contact."""

import base64
from collections import Counter
from placement import model_axes

import numpy as np

from appearance import islands


def metal_evidence(mesh, count):
    factors = np.full(count, np.nan)
    if "primitives" in mesh:
        ranges = np.frombuffer(base64.b64decode(mesh["primitives"]), "<u4").reshape(-1, 5)
        for start, n, _, _, material in ranges:
            factor = mesh["materials"][material].get("metallicFactor")
            if factor is not None:
                factors[start : start + n] = factor
    return factors


def candidates(mesh):
    def array(key, dtype):
        return np.frombuffer(base64.b64decode(mesh[key]), dtype).reshape(-1, 3)

    xyz = array("positions", "<f4").astype(float)
    triangles = array("indices", "<u4")
    factors = metal_evidence(mesh, len(xyz))
    # Stay below the bend where adjacent leads can join the same moulded body.
    low = triangles[(xyz[triangles, 2] <= 0.35).all(axis=1)]
    if not len(low):
        return [], None
    ids, inverse = np.unique(low, return_inverse=True)
    # CAD tessellation duplicates vertices at changes of surface normal.
    _, welded = np.unique(xyz[ids].round(4), axis=0, return_inverse=True)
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
        # An unclassified round locating post is not enough evidence for a pin.
        if not metallic and len(np.unique(base.round(4), axis=0)) >= 8:
            radius = np.linalg.norm(base - (base.min(axis=0) + base.max(axis=0)) / 2, axis=1)
            if np.ptp(radius) < 0.02:
                continue
        feet.append((vertices, points, metallic))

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
    for vertices, foot, *evidence in feet:
        points = foot[:, :2] @ rotation + [part["x"], part["y"]]
        touched = [pad for pad in pads if overlaps(points, pad)]
        claims.update(pad["id"] for pad in touched)
        if len(touched) != 1:
            continue
        pad = touched[0]
        if pad.get("number") == "":
            continue
        pin = foot.shape[1] == 3 and foot[:, 2].min() < -0.025
        if pin:
            if not pad["drill"] or pad.get("slot"):
                continue
            delta = points - [pad["x"], pad["y"]]
            if np.linalg.norm(delta, axis=1).max() > pad["drill"] / 2:
                continue
        elif pad["drill"] or not contained(points, pad):
            continue
        if evidence and evidence[0]:
            confirmed.add(pad["id"])
        leads.append(dict(padId=pad["id"], vertices=vertices, **({"pin": True} if pin else {})))
    leads = [lead for lead in leads if claims[lead["padId"]] == 1]
    if len(leads) < 2 and not any(l["padId"] in confirmed for l in leads):
        return
    part["estimatedTerminals"] = leads
    if body and len(leads) >= 3:
        part["estimatedBody"] = body
