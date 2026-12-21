import { expect, it } from '@effect/vitest';
import { Raycaster, Mesh, Vector3 } from 'three';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { laminate, sided } from './substrate.ts';

it('eases the outer rim within the imported bounds and keeps the drill open', () => {
  const geometry = laminate(board);
  geometry.computeBoundingBox();
  const mesh = new Mesh(geometry);

  const height = (x: number, y: number) =>
    new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.point.z;

  expect(geometry.boundingBox?.max.x).toBeCloseTo(board.width);
  expect(height(examples.bore.x, examples.bore.y)).toBeUndefined();
  expect(height(examples.ring.x, examples.ring.y)).toBeCloseTo(0);
  expect(height(0.01, 0.01)).toBeUndefined();
  expect(height(0.01, board.height / 2)).toBeLessThan(0);
});

it.each([
  { x: 16.464466, y: 3.535534 },
  { x: 15.544967, y: 2.269952 },
])('keeps acute outlines facing outwards at $x, $y', (vertex) => {
  const outline = [[{ x: 0, y: 0 }, { x: 20, y: 0 }, vertex, { x: 0, y: 10 }]];

  const geometry = laminate({ ...board, width: 20, height: 10, outline, parts: [], mounts: [] });
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');

  for (const group of geometry.groups.filter((candidate) => candidate.materialIndex === 0)) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const outward = positions.getZ(i) === 0 ? 1 : -1;
      expect(normals.getZ(i) * outward).toBeGreaterThan(0);
    }
  }
});

it.each([true, false])(
  'assigns opposite cap normals to separate artwork for technical=%s',
  (technical) => {
    const geometry = sided(board, technical);
    const normals = geometry.getAttribute('normal');
    const positions = geometry.getAttribute('position');
    const faces = geometry.groups.filter((group) => group.materialIndex !== 1);
    expect(faces.map((group) => group.materialIndex)).toEqual([2, 0]);

    for (const face of faces) {
      const back = face.materialIndex === 2;
      const elevation = back ? -board.thickness : 0;
      const sign = back ? -1 : 1;

      for (let i = face.start; i < face.start + face.count; i += 3) {
        expect(positions.getZ(i)).toBeCloseTo(elevation);
        expect(normals.getZ(i)).toBeCloseTo(sign);
      }
    }
  },
);
