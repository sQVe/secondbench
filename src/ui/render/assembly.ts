import type { BufferGeometry, Intersection, Object3D, MeshStandardMaterial } from 'three';
import {
  ExtrudeGeometry,
  Shape,
  Vector2,
  CanvasTexture,
  InstancedMesh,
  Matrix4,
  SRGBColorSpace,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { footprintKey } from '../../core/board.ts';
import type { Board, Part } from '../../core/board.ts';
import { packagePrint } from './finish.ts';
import { printKey } from './markings.ts';
import { componentMaterial, verticalLed } from './materials.ts';
import { packageBody, bodyDepth, gap } from './packages.ts';
import { placement } from './placement.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;
type Mark = Board['markings'][number];

interface Batch {
  body: Body;
  mark: Mark | undefined;
  first: Part;
  parts: Part[];
}

const owners = new WeakMap<Object3D, readonly Part[]>();

export const bodyParts = (mesh: Object3D): readonly Part[] | undefined => owners.get(mesh);

export const bodyContact = (
  hit: Intersection,
): { meshRef: string; terminal: false } | undefined => {
  const part = hit.instanceId === undefined ? undefined : owners.get(hit.object)?.[hit.instanceId];

  return part ? { meshRef: footprintKey(part), terminal: false } : undefined;
};

const half = 0.5;
const segments = 3;
const bevel = 0.078;

const socketHousing = (width: number, height: number, depth: number) => {
  const wall = 0.4;
  const wide = width - wall * 2;
  const high = depth - wall * 2;

  const panels = [
    new RoundedBoxGeometry(wide, wall, high, segments, bevel).translate(0, (height - wall) / 2, 0),
  ];

  for (const side of [-1, 1]) {
    panels.push(
      new RoundedBoxGeometry(width, height, wall, segments, bevel).translate(
        0,
        0,
        (side * (depth - wall)) / 2,
      ),
    );

    panels.push(
      new RoundedBoxGeometry(wall, height, high, segments, bevel).translate(
        (side * (width - wall)) / 2,
        0,
        0,
      ),
    );
  }

  return mergeGeometries(panels);
};

const housing = (body: Body, depth: number) => {
  const horizontal = body.axis === 0;

  const geometry = horizontal
    ? socketHousing(body.height, body.width, depth)
    : socketHousing(body.width, body.height, depth);

  const verticalAngle = body.opening === -1 ? Math.PI : 0;
  const angle = horizontal ? ((body.opening ?? 1) * Math.PI) / 2 : verticalAngle;

  return geometry.rotateZ(angle);
};

const closed = (ring: NonNullable<Part['layout']>['fabrication'][number]) => {
  const first = ring.at(0);
  const last = ring.at(-1);
  const minimum = 4;

  return ring.length >= minimum && first?.x === last?.x && first?.y === last?.y;
};

const outlineShape = (part: Part, body: Body, depth: number) => {
  if (body.kind !== 'through' && body.kind !== 'neutral') {
    return null;
  }

  const lines = part.layout?.fabrication;

  if (lines?.length !== 1) {
    return null;
  }

  const ring = lines[0] ?? [];

  if (!closed(ring)) {
    return null;
  }

  const points = ring.map((p) => new Vector2(p.x - (body.offsetX ?? 0), body.offset - p.y));
  const shape = new Shape(points);

  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
};

const caseShape = (body: Body, width: number, depth: number) => {
  if (body.kind === 'socket' && body.evidence !== 'opposing-rows') {
    return housing(body, depth);
  }

  if (body.kind === 'led') {
    const substrateFraction = 0.44;
    const lensFraction = 0.89;
    const base = depth * substrateFraction;

    const board = new RoundedBoxGeometry(width, body.height, base, segments, bevel).translate(
      0,
      0,
      (base - depth) / 2,
    );

    const lens = new RoundedBoxGeometry(
      width * lensFraction,
      body.height,
      depth - base,
      segments,
      bevel,
    ).translate(0, 0, base / 2);

    return mergeGeometries([board, lens]);
  }

  return new RoundedBoxGeometry(width, body.height, depth, segments, bevel);
};

const build = ({ body, first, mark, parts }: Batch, back: boolean) => {
  const width = body.core || body.width;
  const depth = bodyDepth(body);

  const geometry = outlineShape(first, body, depth) ?? caseShape(body, width, depth);
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / width + half, position.getY(i) / body.height + half);
  }

  const map =
    typeof document === 'undefined'
      ? null
      : new CanvasTexture(packagePrint(first, body, mark, back));

  if (map) {
    map.colorSpace = SRGBColorSpace;
  }

  const material = componentMaterial(geometry, first, map);
  const mesh = new InstancedMesh(geometry, material, parts.length);

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  owners.set(mesh, parts);

  const center = new Matrix4().makeTranslation(body.offsetX ?? 0, -body.offset, depth / 2 + gap);

  for (const [index, part] of parts.entries()) {
    const matrix = placement(part).multiply(center);

    mesh.setMatrixAt(index, matrix);
  }

  return mesh;
};

export const components = (
  board: Board,
  back: boolean,
): InstancedMesh<BufferGeometry, MeshStandardMaterial>[] => {
  const groups = new Map<string, Batch>();
  const marks = new Map(board.markings.map((mark) => [mark.reference, mark]));

  for (const part of board.parts) {
    if (part.models.length > 0) {
      continue;
    }

    const body = packageBody(part);

    if (!body) {
      continue;
    }

    const mark = marks.get(part.reference);

    const ring =
      body.kind === 'through' || body.kind === 'neutral' ? part.layout?.fabrication : undefined;

    const key = JSON.stringify([printKey(part, mark, back), body, ring, verticalLed(part)]);
    let group = groups.get(key);

    if (!group) {
      group = { body, mark, first: part, parts: [] };
      groups.set(key, group);
    }

    group.parts.push(part);
  }

  return Array.from(groups.values(), (batch) => build(batch, back));
};
