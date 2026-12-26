import type { BufferGeometry } from 'three';
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  Shape,
  ShapeUtils,
  QuadraticBezierCurve,
  Vector2,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  Path,
  ShapePath,
  SRGBColorSpace,
} from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';

import { boardFace } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { drills } from '../geometry.ts';
import { indexSlab } from '../picking.ts';
import { displayColors } from '../presentation.ts';
import { paint } from './artwork.ts';
import type { Artwork } from './artwork.ts';
import { artworkFace, drawing, pageBrush } from './finish.ts';
import { highlights } from './highlight.ts';
import { slab } from './slab.ts';

const corner = 0.32;
const rim = 0.075;
const shoulder = 0.022;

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

const smoothMap = (data: Uint8Array<ArrayBuffer>, width: number, height: number) => {
  const map = new DataTexture(data, width, height);

  map.generateMipmaps = true;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.needsUpdate = true;

  return map;
};

const colorMap = (pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => {
  const map = smoothMap(new Uint8Array(pixels.buffer), width, height);

  map.colorSpace = SRGBColorSpace;

  return map;
};

const coated = () => {
  const mask = new MeshPhysicalMaterial({
    roughness: 1,
    metalness: 1,
    bumpScale: 1.65,
    specularIntensity: 0.68,
    clearcoat: 0.28,
    clearcoatRoughness: 0.4,
  });

  // Only the mask lies between metal and ink in roughness.
  mask.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <normal_fragment_maps>',
        `// Sample both sides of each ridge and soften the profile at close range.
        vec2 stepX = dFdx(vBumpMapUv);
        vec2 stepY = dFdy(vBumpMapUv);
        vec2 slope = vec2(
          texture2D(bumpMap, vBumpMapUv + stepX, 0.85).r - texture2D(bumpMap, vBumpMapUv - stepX, 0.85).r,
          texture2D(bumpMap, vBumpMapUv + stepY, 0.85).r - texture2D(bumpMap, vBumpMapUv - stepY, 0.85).r
        );
        normal = perturbNormalArb(-vViewPosition, normal, slope * bumpScale, faceDirection);`,
      )
      .replace('#include <clearcoat_normal_fragment_maps>', 'clearcoatNormal = normal;')
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        float varnish = smoothstep(0.3, 0.46, roughnessFactor) * (1.0 - smoothstep(0.56, 0.73, roughnessFactor));
        material.clearcoat *= varnish;
        vec2 cell = floor(vBumpMapUv * vec2(textureSize(bumpMap, 0)));
        float grain = fract(52.982 * fract(dot(cell, vec2(0.06711, 0.00584)))) - 0.5;
        float coverage = 1.0 - smoothstep(1.0, 4.0, length(fwidth(vBumpMapUv) * vec2(textureSize(bumpMap, 0))));
        material.diffuseContribution *= 1.0 + grain * 0.072 * varnish * coverage;`,
      );
  };

  return mask;
};

// The bytes stay in main memory, so a restored context can upload them again.
const applyArtwork = (material: MeshStandardMaterial, { finish, relief }: Artwork) => {
  const surface = smoothMap(relief.data, relief.width, relief.height);

  material.map?.dispose();
  material.bumpMap?.dispose();
  material.map = smoothMap(finish.data, finish.width, finish.height);
  material.map.colorSpace = SRGBColorSpace;
  material.bumpMap = surface;
  material.roughnessMap = surface;
  material.metalnessMap = surface;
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

const vector = ({ x, y }: { x: number; y: number }) => new Vector2(x, -y);

const contours = (board: Board) => {
  if (board.milling) {
    return board.milling.map(({ boundary, holes }) => {
      const shape = new Shape(boundary.map(vector));

      shape.holes = holes.map((ring) => new Path(ring.map(vector)));

      return shape;
    });
  }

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

export const laminate = (board: Board, technical = false): BufferGeometry => {
  const shapes = contours(board);

  if (technical || board.thickness <= rim * 2) {
    return slab(board, shapes);
  }

  const offsets = new Map<string, Vector2>();

  return slab(board, shapes, {
    profile: rimProfile(board.thickness),
    rounded: (shape) => rounded(shape, offsets),
    offset: (point) => offsets.get(pointKey(point.x, point.y)),
  });
};

// The slab stores the underside triangles first in each pair of caps.
export const sided = (board: Board, technical: boolean): BufferGeometry => {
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
  mesh: Mesh<BufferGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>;
  coat: (sides: readonly Artwork[]) => void;
  show: (technical: boolean, net: string, back: boolean) => void;
  dispose: () => void;
} => {
  const mask = coated();
  const reverse = coated();
  const edge = machinedEdge();
  const physical = sided(board, false);
  let reference: BufferGeometry | undefined;
  const diagram = new MeshBasicMaterial({ toneMapped: false });

  displayColors(diagram);

  const mesh = new Mesh<BufferGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>(physical, [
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
      const opposite = back ? board.nets : board.back.nets;

      overlay = highlights(face, back, diagram.map, opposite);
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

  const coat = (sides: readonly Artwork[]) => {
    for (const [index, material] of [mask, reverse].entries()) {
      const artwork = sides[index];

      if (artwork && Math.max(artwork.finish.width, artwork.finish.height) <= limit) {
        applyArtwork(material, artwork);
      }
    }
  };

  // Artwork from outside may be missing, or too large for this GPU.
  const finishCoats = () => {
    for (const [material, back] of [
      [mask, false],
      [reverse, true],
    ] as const) {
      if (!material.map) {
        applyArtwork(material, paint(artworkFace(board, back), limit, pageBrush));
      }
    }
  };

  return {
    mesh,
    coat,
    show(technical, net, back) {
      if (technical) {
        showDiagram(net, back);
      } else {
        overlay?.show('');
        finishCoats();
      }

      selectGeometry(technical);
      mesh.material[0] = technical ? diagram : mask;
      mesh.material[2] = technical ? diagram : reverse;
    },
    dispose() {
      overlay?.dispose();
      diagram.map?.dispose();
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
