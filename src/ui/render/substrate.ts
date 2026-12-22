import {
  CanvasTexture,
  BufferAttribute,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  Shape,
  ShapeUtils,
  QuadraticBezierCurve,
  Vector2,
  ExtrudeGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Path,
  ShapePath,
  SRGBColorSpace,
} from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';

import { boardFace } from '../../core/board.ts';
import type { Board } from '../../core/board.ts';
import { drawing, finish, relief } from './finish.ts';
import { drills } from './geometry.ts';
import { highlights } from './highlight.ts';
import { indexSlab } from './picking.ts';
import { displayColors } from './presentation.ts';

const segments = 24;

const corner = 0.32;
const rim = 0.075;
const shoulder = 0.022;
const tile = 8;

const rimProfile = (thickness: number) =>
  [
    [0, rim],
    [shoulder, shoulder],
    [rim, 0],
    [thickness - rim, 0],
    [thickness - shoulder, shoulder],
    [thickness, rim],
  ] as const;

const pointKey = (x: number, y: number) => Math.fround(x) + ',' + Math.fround(y);

const softenedCorners = (shape: Shape) => {
  const vertices = shape.getPoints();

  const last = vertices.at(-1);

  if (last && vertices[0]?.equals(last) === true) {
    vertices.pop();
  }

  const loop: Vector2[] = [];
  const sign = ShapeUtils.isClockWise(vertices) ? 1 : -1;
  const clearance = 0.96;
  const minimumTurn = 0.3;
  const acuteLimit = -0.35;
  const samples = 6;

  for (const [index, point] of vertices.entries()) {
    const before = vertices[(index + vertices.length - 1) % vertices.length] ?? point;
    const after = vertices[(index + 1) % vertices.length] ?? point;
    const incoming = point.clone().sub(before);
    const outgoing = after.clone().sub(point);
    const length = Math.min(incoming.length(), outgoing.length());
    const turn = -sign * incoming.normalize().cross(outgoing.normalize());

    if (length < clearance || turn < minimumTurn || incoming.dot(outgoing) < acuteLimit) {
      loop.push(point);
    } else {
      const start = point.clone().addScaledVector(incoming, -corner);
      const end = point.clone().addScaledVector(outgoing, corner);
      const arc = new QuadraticBezierCurve(start, point, end);

      loop.push(...arc.getPoints(samples));
    }
  }

  return { loop, sign };
};

const rounded = (shape: Shape, offsets: Map<string, Vector2>) => {
  const { loop, sign } = softenedCorners(shape);

  for (const [index, point] of loop.entries()) {
    const before = loop[(index + loop.length - 1) % loop.length] ?? point;
    const after = loop[(index + 1) % loop.length] ?? point;
    const incoming = point.clone().sub(before).normalize();
    const tangent = after.clone().sub(point).normalize().add(incoming);
    const inward = new Vector2(tangent.y, -tangent.x).normalize().multiplyScalar(sign);

    offsets.set(pointKey(point.x, point.y), inward);
  }

  const result = new Shape(loop);

  result.holes = shape.holes;

  return result;
};

const colorMap = (pixels: Uint8ClampedArray, width: number, height: number) => {
  const data = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  const map = new DataTexture(data, width, height);

  map.generateMipmaps = true;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;

  return map;
};

const machinedEdge = () => {
  const width = 512;
  const height = 128;
  const noise = new ImprovedNoise();
  const channels = 4;
  const pixels = new Uint8ClampedArray(width * height * channels);
  const base = { red: 174, green: 143, blue: 91, alpha: 255 };
  const fiber = { width: 12, height: 1.6, seed: 0.5, strength: 0.32 };
  const cutter = { width: 2.5, height: 26, seed: 1.3, strength: 0.23 };
  const grit = { width: 1.3, height: 1.4, seed: 2.1, strength: 0.25 };
  const lipWidth = 5;
  const lipHighlight = 0.24;

  const sample = (x: number, y: number, layer: typeof fiber) =>
    noise.noise(x / layer.width, y / layer.height, layer.seed);

  for (let y = 0; y < height; y++) {
    const lip = Math.min(y, height - 1 - y);

    for (let x = 0; x < width; x++) {
      const grain = sample(x, y, grit);
      const highlight = lip < lipWidth * (1 + grain) ? lipHighlight : 0;

      const level =
        1 +
        sample(x, y, fiber) * fiber.strength +
        sample(x, y, cutter) * cutter.strength +
        grain * grit.strength +
        highlight;

      pixels.set(
        [base.red * level, base.green * level, base.blue * level, base.alpha],
        (y * width + x) * channels,
      );
    }
  }

  const map = colorMap(pixels, width, height);

  map.wrapS = RepeatWrapping;

  return new MeshStandardMaterial({
    vertexColors: true,
    map,
    bumpMap: map,
    bumpScale: 0.22,
    roughness: 0.86,
  });
};

const contours = (board: Board) => {
  const paths = new ShapePath();

  paths.userData.style = { fillRule: 'evenodd' };

  for (const [first, ...rest] of board.outline) {
    if (!first) {
      continue;
    }

    paths.moveTo(first.x, -first.y);

    for (const point of rest) {
      paths.lineTo(point.x, -point.y);
    }
  }

  for (const hole of drills(board)) {
    if (hole.inOutline === true) {
      continue;
    }

    if (hole.slot) {
      paths.subPaths.push(new Path(hole.slot.map(({ x, y }) => new Vector2(x, -y))));

      continue;
    }

    const path = new Path();

    path.absarc(hole.x, -hole.y, hole.radius, 0, Math.PI * 2, false);
    paths.subPaths.push(path);
  }

  return paths.toShapes();
};

const extrude = (board: Board, technical: boolean): ExtrudeGeometry => {
  const offsets = new Map<string, Vector2>();
  const shapes = contours(board);
  const outlines = technical ? shapes : shapes.map((shape) => rounded(shape, offsets));
  const thickness = board.thickness;
  const profile = rimProfile(thickness);
  const steps = technical ? 1 : profile.length - 1;

  const geometry = new ExtrudeGeometry(outlines, {
    steps,
    depth: thickness,
    bevelEnabled: false,
    curveSegments: segments,
  });

  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const channels = 3;

  const colors = new BufferAttribute(
    new Float32Array(positions.count * channels).fill(1),
    channels,
  );

  geometry.setAttribute('color', colors);
  const zero = new Vector2();
  const boreShade = 0.32;
  const section = technical ? [profile[0], profile.at(-1)] : profile;

  // Only the perimeter rolls inward. Drill walls keep their original radius.
  for (const group of geometry.groups) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const layer = Math.round((positions.getZ(i) * steps) / thickness);
      const [z, inset] = section[layer] ?? profile[0];
      const offset = offsets.get(pointKey(x, y)) ?? zero;
      const u = x + offset.x * inset;
      const v = y + offset.y * inset;

      positions.setXYZ(i, u, v, z - thickness);

      if (group.materialIndex === 0) {
        uv.setXY(i, u / board.width, 1 + v / board.height);

        continue;
      }

      if (offset === zero) {
        colors.setXYZ(i, boreShade, boreShade, boreShade);
      }

      uv.setXY(i, uv.getX(i) / tile, z / thickness);
    }
  }

  geometry.computeVertexNormals();

  return geometry;
};

const folded = (geometry: ExtrudeGeometry) => {
  const normals = geometry.getAttribute('normal');
  const positions = geometry.getAttribute('position');
  const triangle = 3;

  for (const group of geometry.groups.filter((candidate) => candidate.materialIndex === 0)) {
    for (let i = group.start; i < group.start + group.count; i += triangle) {
      const outward = positions.getZ(i) === 0 ? 1 : -1;

      if (normals.getZ(i) * outward < 0) {
        return true;
      }
    }
  }

  return false;
};

export const laminate = (board: Board, technical = false): ExtrudeGeometry => {
  const geometry = extrude(board, technical);

  // A rim can cross a thin triangle at a narrow feature. Keep the original outline in that case.
  if (!technical && folded(geometry)) {
    geometry.dispose();

    return extrude(board, true);
  }

  return geometry;
};

// ExtrudeGeometry emits the bottom triangles first in each pair of cap groups.
export const sided = (board: Board, technical: boolean): ExtrudeGeometry => {
  const geometry = laminate(board, technical);
  const groups = geometry.groups.slice();

  geometry.clearGroups();

  for (const group of groups) {
    if (group.materialIndex === 0) {
      const count = group.count / 2;

      geometry.addGroup(group.start, count, 2);
      geometry.addGroup(group.start + count, count, 0);
    } else {
      geometry.addGroup(group.start, group.count, 1);
    }
  }

  return geometry;
};

export const substrate = (
  board: Board,
  limit: number,
): {
  mesh: Mesh<ExtrudeGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>;
  show: (technical: boolean, net: string, back: boolean) => void;
  dispose: () => void;
} => {
  const coating = (back: boolean) => {
    const texture = new CanvasTexture(finish(boardFace(board, back), limit));

    texture.colorSpace = SRGBColorSpace;

    const data = new CanvasTexture(relief(boardFace(board, back), limit));

    return new MeshStandardMaterial({
      map: texture,
      roughness: 1,
      metalness: 1,
      bumpMap: data,
      bumpScale: 0.035,
      roughnessMap: data,
      metalnessMap: data,
    });
  };

  const mask = coating(false);
  const reverse = coating(true);
  const edge = machinedEdge();
  const physical = sided(board, false);
  let reference: ExtrudeGeometry | undefined;
  const diagram = new MeshBasicMaterial({ toneMapped: false });

  displayColors(diagram);

  const mesh = new Mesh<ExtrudeGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>(physical, [
    mask,
    edge,
    reverse,
  ]);

  indexSlab(mesh);
  mesh.receiveShadow = true;
  let overlay: ReturnType<typeof highlights> | undefined;
  let diagramBack = false;

  const clearDiagram = () => {
    if (overlay) {
      mesh.remove(overlay.mesh);
      overlay.dispose();
      overlay = undefined;
    }

    diagram.map?.dispose();
    diagram.map = null;
  };

  const showDiagram = (net: string, back: boolean) => {
    if (diagramBack !== back || !overlay) {
      clearDiagram();
      diagramBack = back;
      const face = boardFace(board, back);

      const { data, width, height } = drawing(face, limit, back);

      diagram.map = colorMap(data, width, height);
      diagram.map.flipY = true;
      overlay = highlights(face, back, diagram.map);
      mesh.add(overlay.mesh);
    }

    overlay.show(net);
  };

  const selectGeometry = (technical: boolean) => {
    if (technical) {
      reference ??= sided(board, true);
    }

    const current = technical && reference ? reference : physical;

    if (mesh.geometry !== current) {
      mesh.geometry = current;
      indexSlab(mesh);
    }
  };

  return {
    mesh,
    show(technical, net, back) {
      if (technical) {
        showDiagram(net, back);
      } else {
        overlay?.show('');
      }

      selectGeometry(technical);
      mesh.material[0] = technical ? diagram : mask;
      mesh.material[2] = technical ? diagram : reverse;
    },
    dispose() {
      clearDiagram();
      diagram.dispose();
      mask.bumpMap?.dispose();
      reverse.bumpMap?.dispose();
      mask.map?.dispose();
      reverse.map?.dispose();
      reverse.dispose();
      edge.map?.dispose();
      edge.dispose();
      mask.dispose();
      physical.dispose();
      reference?.dispose();
    },
  };
};
