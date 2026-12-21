"""Tessellate approved STEP files with KiCad. No model path from a board is opened."""

import base64
import gzip
import hashlib
import math
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import signal
import os
import resource
import sys

sys.path.insert(0, "/")

import numpy as np
import pcbnew as k

from appearance import estimate
from placement import model_origin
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
    doc = json.loads(data[20 : 20 + size])
    binary = memoryview(data)[28 + size :]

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
                yield primitive, world, index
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
        basis = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1.0]])
        basis[:3, 3] = np.array(offset) / 1000 - basis[:3, :3] @ transform(node)[:3, 3]
        positions, normals, colors, indices = [], [], [], []
        count = 0
        ranges, groups, palette = [], {}, []
        triangles = 0
        for p, world, group in primitives(index, basis):
            n = doc["accessors"][p["indices"]]["count"]
            triangles += n // 3
            if n < 3 or n % 3 or triangles > 250_000:
                raise ValueError("Invalid or excessive triangles")
            attrs = p["attributes"]
            rotation = world[:3, :3]
            xyz = (read(attrs["POSITION"]) @ rotation.T + world[:3, 3]) * 1000
            normal = read(attrs["NORMAL"]) @ np.linalg.inv(rotation)
            normal /= np.maximum(1e-10, np.linalg.norm(normal, axis=1, keepdims=True))
            surface = doc["materials"][p["material"]] if "material" in p else {}
            material = surface.get("pbrMetallicRoughness", {})
            color = material.get("baseColorFactor", [0.5] * 3)[:3]
            props = {key: material[key] for key in ("metallicFactor", "roughnessFactor") if key in material}
            for key in ("alphaMode", "alphaCutoff", "doubleSided"):
                if key in surface:
                    props[key] = surface[key]
            if "baseColorFactor" in material:
                props["baseColorFactor"] = material["baseColorFactor"]
            if props not in palette:
                palette.append(props)
            if group not in groups:
                groups[group] = world[:3].reshape(-1).tolist()
            ranges.append([count, len(xyz), n, group, palette.index(props)])
            positions.append(xyz)
            normals.append(np.rint(normal * 127))
            colors.append(np.tile(np.rint(np.array(color) * 255), (len(xyz), 1)))
            local_indices = read(p["indices"]).astype("<u4")
            if local_indices.max() >= len(xyz) or not np.isfinite(xyz).all() or not np.isfinite(normal).all():
                raise ValueError("Invalid mesh geometry")
            indices.append(local_indices + count)
            count += len(xyz)
        if count:
            # Per primitive: first vertex, vertex count, index count, source node, material.
            # Per node: node id followed by its three affine rows, in metres.
            matrices = [[node, *values] for node, values in groups.items()]
            mesh = dict(
                file=file,
                primitives=encode([ranges], "<u4"),
                transforms=encode([matrices], "<f8"),
                materials=palette,
                terminalFinish=entry.get("terminalFinish", ""),
                terminalMaxZ=entry.get("terminalMaxZ"),
                positions=encode(positions, "<f4"),
                normals=encode(normals, "i1"),
                colors=encode(colors, "u1"),
                indices=encode(indices, "<u4"),
            )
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
    at = fp.GetPosition()
    return model_origin(at.x / 1e6, at.y / 1e6, fp.GetOrientationDegrees(), fp.GetLayer() == k.B_Cu, offset)


def worker():
    # Bound the CLI and the Python mesh decoder in a disposable process.
    for kind, limit in (
        (resource.RLIMIT_AS, 3 * 1024**3),
        (resource.RLIMIT_CPU, 30),
        (resource.RLIMIT_FSIZE, 64 * 1024**2),
        (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(kind, (limit, limit))
    subprocess.run(
        [
            "/usr/bin/kicad-cli",
            "pcb",
            "export",
            "glb",
            "--no-board-body",
            "--user-origin",
            "0x0mm",
            "-o",
            "model.glb",
            "model.kicad_pcb",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    templates = json.loads(Path("template.json").read_text())
    meshes = unpack(Path("model.glb").read_bytes(), templates)
    if meshes.keys() != templates.keys():
        raise ValueError("Missing geometry")
    Path("mesh.json").write_text(json.dumps(meshes, allow_nan=False))


def tessellate(board, model, name, raw, template):
    with tempfile.TemporaryDirectory(dir="/tmp") as work:
        root = Path(work)
        path = root / "model.step"
        path.write_bytes(raw)
        model.m_Filename = str(path)
        scene = k.BOARD()
        for drawing in board.GetDrawings():
            if drawing.GetLayer() == k.Edge_Cuts:
                scene.Add(drawing.Duplicate())
        item = k.FOOTPRINT(scene)
        item.SetReference(name)
        item.Models().push_back(model)
        scene.Add(item)
        k.SaveBoard(str(root / "model.kicad_pcb"), scene)
        (root / "template.json").write_text(json.dumps({name: template}))
        with subprocess.Popen(
            [sys.executable, "-I", "/steps.py"],
            cwd=work,
            start_new_session=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ) as child:
            try:
                status = child.wait(timeout=45)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                return None
        if status:
            return None
        return json.loads((root / "mesh.json").read_bytes())[name]


def convert(board, expected, audit):
    manifest = Path("/models/sources.json")
    if not expected:
        return {}, {}, set()
    data = manifest.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("Unreviewed model catalog")
    sources = json.loads(data)
    resolve = resolver(sources)
    meshes, lookup, instances, failed = {}, {}, {}, set()
    verified = set()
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
                failed.add(placement)
                continue
            record = audit[placement][index] if audit else {}
            record.update(
                sha256=entry["sha256"],
                file=entry["file"],
                match="exact" if model.m_Filename in sources else "unique-filename",
                profile=entry["sha256"] in profiles,
            )
            file = entry["file"]
            if Path(file).name != file or not file.lower().endswith(
                (".step.gz", ".stp.gz", ".step", ".stp")
            ):
                raise ValueError("Invalid STEP asset name")
            offset = vector(model.m_Offset)
            key = (entry["sha256"], offset, vector(model.m_Rotation), vector(model.m_Scale))
            identity = (file, fp.GetLayer(), fp.GetOrientationDegrees(), *key[2:])
            position = location(fp, offset)
            points = placed.setdefault(identity, [])
            if not fp.GetPadCount() and any(math.dist(position, point) < 0.01 for point in points):
                record["status"] = "coincident"
                continue
            points.append(position)
            identity = (file, entry["sha256"])
            if identity not in verified or key not in lookup:
                opener = gzip.open if file.lower().endswith(".gz") else open
                with opener(manifest.parent / file, "rb") as stream:
                    raw = stream.read(32 * 1024 * 1024 + 1)
                if len(raw) > 32 * 1024 * 1024 or hashlib.sha256(raw).hexdigest() != entry["sha256"]:
                    raise ValueError("Unreviewed STEP revision: " + file)
                verified.add(identity)
            # Job-local cache. Exporter and settings are fixed, transforms are baked in.
            if key not in lookup:
                name = "M" + str(len(lookup))
                template = (file, offset, profiles.get(entry["sha256"], {}))
                mesh = tessellate(board, model, name, raw, template)
                lookup[key] = name if mesh else None
                if mesh:
                    meshes[name] = mesh
            name = lookup[key]
            if name is None:
                record["status"] = "conversion-failed"
                failed.add(placement)
                continue
            record.update(status="loaded", mesh=name)
            instances.setdefault(placement, []).append(name)
    return meshes, instances, failed


if __name__ == "__main__":
    worker()
