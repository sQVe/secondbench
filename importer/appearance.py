"""Estimate finishes for simplified, non-probeable assemblies in model coordinates."""

from collections import Counter

import numpy as np


def passive_finishes(xyz, normals, triangles, colors):
    # Look for a rectangular top with two narrower, raised, symmetric end bands.
    faces = triangles[(normals[triangles, 2] > 126).all(axis=1)]
    if not len(faces):
        return
    lo, hi = xyz[faces].min(axis=1), xyz[faces].max(axis=1)
    centers = (hi + lo) / 2
    sizes = hi - lo
    source = colors.copy()
    finishes = source[faces]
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
        if not (finishes[[i, left, right]] == finishes[i, 0]).all():
            continue
        # Only the part's own finish changes, not a neighbour or substrate in another colour.
        own = (source == finishes[i, 0]).all(axis=1)
        local = xyz - centers[i]
        inside = (own & (abs(local[:, cross]) <= sizes[right, cross] * 0.55)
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
            colors[fillets[own[fillets]]] = [168, 162, 147]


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


def islands(triangles):
    neighbors = {}
    for i, face in enumerate(triangles):
        for vertex in face:
            neighbors.setdefault(vertex, []).append(i)
    visited = set()
    for i in range(len(triangles)):
        if i in visited:
            continue
        pending = [i]
        faces = []
        while pending:
            current = pending.pop()
            if current in visited:
                continue
            visited.add(current)
            faces.append(triangles[current])
            for vertex in triangles[current]:
                pending.extend(neighbors.pop(vertex, ()))
        yield np.array(faces)


def aligned_top(xyz, faces, top):
    # The longest boundary segment lies along a straight side, unlike internal diagonals.
    edges = Counter(tuple(sorted((a, b))) for face in faces for a, b in zip(face, np.roll(face, 1)))
    vectors = [xyz[b, :2] - xyz[a, :2] for (a, b), count in edges.items() if count == 1]
    if not vectors:
        return top
    axis = max(vectors, key=np.linalg.norm)
    if min(abs(axis)) < 0.00001:
        return top
    x, y = axis / np.linalg.norm(axis)
    return top @ np.array([[x, -y], [y, x]])


def raised_panels(xyz, normals, triangles, colors):
    """Find shallow rounded rectangles that rise from a matching dark substrate."""
    flat = (normals[:, 2] == 127) & (colors.max(axis=1) < 32)
    sides = {}
    for x, y, z in xyz[abs(normals[:, 2]) < 2].round(4):
        sides.setdefault((x, y), set()).add(z)
    for faces in islands(triangles[flat[triangles].all(axis=1)]):
        z = round(xyz[faces[0, 0], 2], 4)
        ids = np.unique(faces)
        if not 16 <= len(ids) <= 256:
            continue
        top = xyz[ids, :2].round(4)
        aligned = aligned_top(xyz, faces, top)
        lower, upper = aligned.min(axis=0), aligned.max(axis=0)
        size = upper - lower
        if size.min() < 1 or size.max() > 4 * size.min():
            continue
        # A continuous narrow wall distinguishes a panel from a hole or painted outline.
        levels = Counter(level for p in top for level in sides.get(tuple(p), ()))
        if levels[z] < len(top) * 0.9:
            continue
        if not any(count >= 4 and 0.02 < z - base < size.min() * 0.15
                   for base, count in levels.items()):
            continue
        a, b, c = xyz[np.array(faces)].transpose(1, 0, 2)
        area = abs(np.cross(b - a, c - a)[:, 2]).sum() / 2
        if not 0.96 < area / size.prod() < 0.9999:
            continue
        uv = (aligned - lower) / size
        if (np.minimum(uv, 1 - uv).min(axis=1) > 0.08).any():
            continue
        yield ids, uv


def estimate(mesh, xyz, normals, triangles, colors, profile):
    tint = colors.copy()
    # Restrict the search to simplified assemblies. Avoid quadratic work on dense CAD meshes.
    flat = (normals[triangles, 2] > 126).all(axis=1)
    if 1 <= flat.sum() <= 4096:
        passive_finishes(xyz, normals, triangles, tint)
        panels = []
        for ids, uv in raised_panels(xyz, normals, triangles, colors):
            tint[ids] = [190, 186, 178]
            panels.extend([int(i), round(float(u), 5), round(float(v), 5)]
                          for i, (u, v) in zip(ids, uv))
        if panels:
            mesh["panelUV"] = panels
    if profile.get("opticalFinish"):
        mesh["window"] = optical_window(xyz, normals, tint, profile["opticalFinish"])
    return tint
