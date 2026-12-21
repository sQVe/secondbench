"""Tessellate approved STEP files with KiCad. No model path from a board is opened."""

import base64
import gzip
import hashlib
import math
import json
from pathlib import Path
import struct
import subprocess

import numpy as np
import pcbnew as k

from appearance import estimate
from profiles import profiles, resolver


def transform(node):
    if "matrix" in node:
        return np.array(node["matrix"]).reshape(4, 4).T
    x, y, z, w = node.get("rotation", [0, 0, 0, 1])
    cross = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    matrix = np.eye(4)
    matrix[:3, :3] = (np.eye(3) + 2 * (w * cross + cross @ cross)) * node.get("scale", 1)
    matrix[:3, 3] = node.get("translation", 0)
    return matrix


def encode(values, dtype):
    return base64.b64encode(np.concatenate(values).astype(dtype).tobytes()).decode()


def unpack(data, templates):
    size = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20+size])
    binary = memoryview(data)[28+size:]

    def read(index):
        a = doc["accessors"][index]
        view = doc["bufferViews"][a["bufferView"]]
        dtype = np.dtype({5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[a["componentType"]])
        width = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        offset = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = view.get("byteStride", width * dtype.itemsize)
        return np.ndarray((a["count"], width), dtype, binary, offset, (stride, dtype.itemsize))

    def primitives(index, parent):
        node = doc["nodes"][index]
        world = parent @ transform(node)
        if "mesh" in node:
            for primitive in doc["meshes"][node["mesh"]]["primitives"]:
                yield primitive, world
        for child in node.get("children", []):
            yield from primitives(child, world)

    result = {}
    for index, node in enumerate(doc["nodes"]):
        name = node.get("name")
        if name not in templates:
            continue
        file, offset, entry = templates[name]
        # GLB is Y-up in metres. Replace the temporary board's elevation with the
        # footprint-relative offset supplied by KiCad, preserving rotation and scale.
        basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1.]])
        basis[:3, 3] = np.array(offset) / 1000 - basis[:3, :3] @ transform(node)[:3, 3]
        positions, normals, colors, indices = [], [], [], []
        count = 0
        for p, world in primitives(index, basis):
            attrs = p["attributes"]
            rotation = world[:3, :3]
            xyz = (read(attrs["POSITION"]) @ rotation.T + world[:3, 3]) * 1000
            normal = read(attrs["NORMAL"]) @ np.linalg.inv(rotation)
            normal /= np.maximum(1e-10, np.linalg.norm(normal, axis=1, keepdims=True))
            surface = doc["materials"][p["material"]] if "material" in p else {}
            material = surface.get("pbrMetallicRoughness", {})
            color = material.get("baseColorFactor", [0.5]*3)[:3]
            positions.append(xyz)
            normals.append(np.rint(normal * 127))
            colors.append(np.tile(np.rint(np.array(color)*255), (len(xyz), 1)))
            indices.append(read(p["indices"]).astype("<u4") + count)
            count += len(xyz)
        if count:
            mesh = dict(file=file, terminalFinish=entry.get("terminalFinish", ""),
                        terminalMaxZ=entry.get("terminalMaxZ"), positions=encode(positions, "<f4"),
                        normals=encode(normals, "i1"), colors=encode(colors, "u1"),
                        indices=encode(indices, "<u4"))
            xyz, normal, original = map(np.concatenate, (positions, normals, colors))
            faces = np.concatenate(indices).reshape(-1, 3)
            tint = estimate(mesh, xyz, normal, faces, original, entry)
            if not np.array_equal(tint, original):
                mesh["estimatedColors"] = encode([tint], "u1")
            result[name] = mesh
    return result


def vector(v):
    return (v.x, v.y, v.z)


def location(fp, offset):
    angle = math.radians(fp.GetOrientationDegrees())
    x, y, z = offset
    if fp.GetLayer() == k.B_Cu:
        y = -y
    return (fp.GetPosition().x / 1e6 + math.cos(angle)*x - math.sin(angle)*y,
            fp.GetPosition().y / 1e6 - math.sin(angle)*x - math.cos(angle)*y, z)


def convert(board, expected, audit):
    manifest = Path("/models/sources.json")
    if not expected:
        return {}, {}
    data = manifest.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("Unreviewed model catalog")
    sources = json.loads(data)
    resolve = resolver(sources)
    scene = k.BOARD()
    for drawing in board.GetDrawings():
        if drawing.GetLayer() == k.Edge_Cuts:
            scene.Add(drawing.Duplicate())

    templates, lookup, instances = {}, {}, {}
    placed = {}
    # Some layouts repeat the same connector on a mechanical outline. Prefer
    # the footprint with pads for coincident placements within 10 micrometres.
    for fp in sorted(board.GetFootprints(), key=lambda item: not item.GetPadCount()):
        if fp.IsDNP():
            continue
        placement = fp.m_Uuid.AsString()
        for index, model in enumerate(m for m in fp.Models() if m.m_Show):
            entry = resolve(model.m_Filename)
            if not entry:
                continue
            record = audit[placement][index] if audit else {}
            record.update(sha256=entry["sha256"], file=entry["file"],
                          match="exact" if model.m_Filename in sources else "unique-filename",
                          profile=entry["sha256"] in profiles)
            file = entry["file"]
            if Path(file).name != file or not file.lower().endswith((".step.gz", ".stp.gz", ".step", ".stp")):
                raise ValueError("Invalid STEP asset name")
            offset = vector(model.m_Offset)
            key = (file, offset, vector(model.m_Rotation), vector(model.m_Scale))
            identity = (file, fp.GetLayer(), fp.GetOrientationDegrees(), *key[2:])
            position = location(fp, offset)
            points = placed.setdefault(identity, [])
            if not fp.GetPadCount() and any(math.dist(position, point) < 0.01 for point in points):
                record["status"] = "coincident"
                continue
            points.append(position)
            if key not in lookup:
                opener = gzip.open if file.lower().endswith(".gz") else open
                with opener(manifest.parent / file, "rb") as stream:
                    raw = stream.read(32 * 1024 * 1024 + 1)
                if len(raw) > 32 * 1024 * 1024 or hashlib.sha256(raw).hexdigest() != entry["sha256"]:
                    raise ValueError("Unreviewed STEP revision: " + file)
                name = "M" + str(len(templates))
                path = Path("/tmp") / (name + ".step")
                path.write_bytes(raw)
                model.m_Filename = str(path)
                item = k.FOOTPRINT(scene)
                # KiCad orders exports by UUID, which can affect tessellation of tied faces.
                item.SetUuid(k.KIID(f"00000000-0000-4000-8000-{len(templates)+1:012x}"))
                item.SetReference(name)
                item.Models().push_back(model)
                scene.Add(item)
                templates[name] = (file, offset, profiles.get(entry["sha256"], {}))
                lookup[key] = name
            record.update(status="loaded", mesh=lookup[key])
            instances.setdefault(placement, []).append(lookup[key])

    if not templates:
        return {}, {}
    k.SaveBoard("models.kicad_pcb", scene)
    subprocess.run(["/usr/bin/kicad-cli", "pcb", "export", "glb", "--no-board-body",
                    "--user-origin", "0x0mm", "-o", "models.glb", "models.kicad_pcb"],
                   check=True, timeout=90, stdout=subprocess.DEVNULL)
    meshes = unpack(Path("models.glb").read_bytes(), templates)
    if meshes.keys() != templates.keys():
        raise ValueError("Missing geometry for reviewed STEP models")
    return {name: meshes[name] for name in templates}, instances
