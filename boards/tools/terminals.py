"""Estimate isolated surface-mount feet. No model names, colours or net data are used."""

import base64
import math

import numpy as np

from appearance import islands


def candidates(mesh):
    def array(key, dtype):
        return np.frombuffer(base64.b64decode(mesh[key]), dtype).reshape(-1, 3)

    xyz = array("positions", "<f4").astype(float)
    triangles = array("indices", "<u4")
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
        if not -0.025 <= bottom <= 0.04 or points[:, 2].max() < 0.08:
            continue
        base = points[points[:, 2] <= bottom + 0.01, :2]
        if len(base) < 3 or np.linalg.matrix_rank(base - base[0], tol=0.005) < 2:
            continue
        feet.append((vertices, points[:, :2]))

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


def match(part, back, detection):
    feet, body = detection
    pads = [pad for pad in part["pads"] if not pad["drill"] and len(pad["outline"]) == 1]
    if len(feet) < 2 or len(feet) != len(pads):
        return
    angle = math.radians(part["angle"])
    c, s = math.cos(angle), math.sin(angle)
    rotation = np.array([[c, -s], [-s, -c]])
    if back:
        rotation[0] *= -1
    leads = []
    for vertices, foot in feet:
        points = foot @ rotation + [part["x"], part["y"]]
        matches = [pad["id"] for pad in pads if inside(points, pad)]
        if len(matches) != 1:
            return
        leads.append(dict(padId=matches[0], vertices=vertices))
    if len({lead["padId"] for lead in leads}) != len(pads):
        return
    part["estimatedTerminals"] = leads
    if body and len(leads) >= 3:
        part["estimatedBody"] = body
