import type { BufferGeometry, Intersection, Object3D } from 'three';
import { CanvasTexture, InstancedMesh, Matrix4, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Board, Part } from '../../core/board.ts';
import { packagePrint } from './finish.ts';
import { radians } from './geometry.ts';
import { printKey } from './markings.ts';
import { packageBody, bodyDepth, gap } from './packages.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;
type Mark = Board['markings'][number];

interface Batch {
  body: Body;
  mark: Mark | undefined;
  first: Part;
  parts: Part[];
}

const owners = new WeakMap<Object3D, readonly Part[]>();

export const bodyContact = (
  hit: Intersection,
): { meshRef: string; terminal: false } | undefined => {
  const part = hit.instanceId === undefined ? undefined : owners.get(hit.object)?.[hit.instanceId];

  return part ? { meshRef: part.reference, terminal: false } : undefined;
};

const half = 0.5;
const segments = 3;
const bevel = 0.078;

const transform = (part: Part, body: Body, depth: number) => {
  const angle = radians(part.angle);

  return new Matrix4()
    .makeRotationZ(angle)
    .setPosition(
      part.x + Math.cos(angle) * (body.offsetX ?? 0) + Math.sin(angle) * body.offset,
      -part.y + Math.sin(angle) * (body.offsetX ?? 0) - Math.cos(angle) * body.offset,
      depth / 2 + gap,
    );
};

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

const build = ({ body, first, mark, parts }: Batch, back: boolean) => {
  const width = body.core || body.width;
  const depth = bodyDepth(body);

  const geometry =
    body.kind === 'socket' && body.evidence !== 'opposing-rows'
      ? housing(body, depth)
      : new RoundedBoxGeometry(width, body.height, depth, segments, bevel);

  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / width + half, position.getY(i) / body.height + half);
  }

  const map = new CanvasTexture(packagePrint(first, body, mark, back));

  map.colorSpace = SRGBColorSpace;
  const metal = body.kind === 'sensor';

  const finish = metal
    ? { metalness: 0.76, roughness: 0.46 }
    : { metalness: 0.04, roughness: 0.69 };

  const material = new MeshStandardMaterial({ map, ...finish });

  const mesh = new InstancedMesh(geometry, material, parts.length);

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  owners.set(mesh, parts);

  for (const [index, part] of parts.entries()) {
    mesh.setMatrixAt(index, transform(part, body, depth));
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
    const key = JSON.stringify([printKey(part, mark, back), body]);
    let group = groups.get(key);

    if (!group) {
      group = { body, mark, first: part, parts: [] };
      groups.set(key, group);
    }

    group.parts.push(part);
  }

  return Array.from(groups.values(), (batch) => build(batch, back));
};
