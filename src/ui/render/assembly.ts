import type { BufferGeometry } from 'three';
import { CanvasTexture, InstancedMesh, Matrix4, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Board, Part } from '../../core/board.ts';
import { packagePrint } from './finish.ts';
import { radians } from './geometry.ts';
import { printKey } from './markings.ts';
import { packageBody, heights, gap } from './packages.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;
type Mark = Board['markings'][number];

interface Batch {
  body: Body;
  mark: Mark | undefined;
  first: Part;
  matrices: Matrix4[];
}

const half = 0.5;
const segments = 3;
const bevel = 0.078;

const transform = (part: Part, body: Body, depth: number) => {
  const angle = radians(part.angle);

  return new Matrix4()
    .makeRotationZ(angle)
    .setPosition(
      part.x + Math.sin(angle) * body.offset,
      -part.y - Math.cos(angle) * body.offset,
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

const build = ({ body, first, mark, matrices }: Batch, back: boolean) => {
  const width = body.core || body.width;
  const depth = heights[body.kind] ?? 1;

  const geometry =
    body.kind === 'socket'
      ? socketHousing(width, body.height, depth)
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

  const mesh = new InstancedMesh(geometry, material, matrices.length);

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  for (const [index, matrix] of matrices.entries()) {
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
    const key = printKey(part, mark, back);
    let group = groups.get(key);

    if (!group) {
      group = { body, mark, first: part, matrices: [] };
      groups.set(key, group);
    }

    group.matrices.push(transform(part, body, heights[body.kind] ?? 1));
  }

  return Array.from(groups.values(), (batch) => build(batch, back));
};
