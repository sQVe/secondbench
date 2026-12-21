"""Estimate finishes for simplified, non-probeable assemblies in model coordinates."""

import numpy as np


def passive_finishes(xyz, normals, triangles, colors):
    # Look for a rectangular top with two narrower, raised, symmetric end bands.
    faces = triangles[(normals[triangles, 2] > 126).all(axis=1)]
    if not len(faces):
        return
    lo, hi = xyz[faces].min(axis=1), xyz[faces].max(axis=1)
    centers = (hi + lo) / 2
    sizes = hi - lo
    for i in np.unique(np.round(centers, 4), axis=0, return_index=True)[1]:
        axis = int(sizes[i, 1] > sizes[i, 0])
        cross = 1 - axis
        length, width = sizes[i, axis], sizes[i, cross]
        if not (0.25 < length < 3 and 1.25 * width < length < 3 * width):
            continue
        delta = centers - centers[i]
        candidates = np.flatnonzero(
            (abs(delta[:, cross]) < width * 0.05)
            & (delta[:, 2] > 0) & (delta[:, 2] < width * 0.3)
            & (sizes[:, cross] >= width) & (sizes[:, cross] < width * 1.4)
            & (sizes[:, axis] < length * 0.45) & (sizes[:, axis] > length * 0.1)
            & (abs(abs(delta[:, axis]) - (length + sizes[:, axis]) / 2) < width * 0.15))
        if not len(candidates):
            continue
        left, right = candidates[delta[candidates, axis].argmin()], candidates[delta[candidates, axis].argmax()]
        if abs(delta[left, axis] + delta[right, axis]) > width * 0.05:
            continue
        if not np.allclose(sizes[left], sizes[right], atol=0.005):
            continue
        local = xyz - centers[i]
        inside = ((abs(local[:, cross]) <= sizes[right, cross] * 0.55)
                  & (local[:, 2] > -sizes[right, cross]) & (local[:, 2] <= delta[right, 2] + 0.001))
        colors[inside & (abs(local[:, axis]) <= length / 2 + 0.001)] = [104, 70, 38]
        for end in (left, right):
            bevel = width * 0.05
            outward = np.sign(delta[end, axis]) * local[:, axis]
            band = inside & (abs(xyz[:, axis] - centers[end, axis]) <= sizes[end, axis] / 2 + bevel)
            band &= outward > length / 2 + 0.001
            colors[band] = [168, 162, 147]
            # Follow the sloped fillet down from the band without tinting the substrate.
            adjacent = triangles[band[triangles].any(axis=1)]
            slope = ((outward > length / 2) & (outward < length / 2 + width)
                     & (abs(local[:, cross]) < width) & (local[:, 2] > -width * 1.5))
            fillets = adjacent[slope[adjacent].all(axis=1)]
            colors[fillets] = [168, 162, 147]


def optical_window(xyz, normals, colors, finish):
    # A recessed, upward-facing circular disk just below the barrel rim.
    metal = (colors == list(bytes.fromhex(finish))).all(axis=1)
    if not metal.any():
        raise ValueError("Missing reviewed optical finish")
    top = xyz[metal, 2].max()
    flat = metal & (normals[:, 2] > 126)
    for z in reversed(np.unique(xyz[flat, 2].round(5))):
        ring = xyz[flat & (abs(xyz[:, 2] - z) < 0.00001), :2]
        if len(ring) < 12:
            continue
        center = ring.mean(axis=0)
        radii = np.linalg.norm(ring - center, axis=1)
        radius = radii.mean()
        if not (0.001 < top - z < radius / 2 and np.ptp(radii) < radius * 0.02):
            continue
        colors[metal] = [91, 91, 94]
        colors[flat & (abs(xyz[:, 2] - z) < 0.00001)] = [235, 235, 235]
        return dict(x=float(center[0]), y=float(center[1]), z=float(z), radius=float(radius))
    raise ValueError("No circular window in reviewed optical finish")
