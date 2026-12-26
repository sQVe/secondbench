import { expect, it } from '@effect/vitest';
import { Mesh, Raycaster, Vector3 } from 'three';

import board from '../../../../boards/ap3012k/board.json';
import { glow } from './glow.ts';

const drilled = board.parts.find(({ reference }) => reference === 'J3')?.pads[1];
const flat = board.parts.find(({ reference }) => reference === 'L1')?.pads[1];

if (!drilled || !flat) {
  throw new Error('Missing fixture');
}

/** Whether a face shows light at a point, seen from outside the board. */
const isLit = (
  { group }: ReturnType<typeof glow>,
  { x, y, back }: { x: number; y: number; back: boolean },
) => {
  group.updateMatrixWorld(true);
  const above = back ? -9 : 9;
  const ray = new Raycaster(new Vector3(x, -y, above), new Vector3(0, 0, -Math.sign(above)));

  return group.children.some((child) => {
    if (!(child instanceof Mesh)) {
      return false;
    }

    const hits: never[] = [];

    Mesh.prototype.raycast.call(child, ray, hits);

    return hits.length > 0;
  });
};

const nextToHole = { x: drilled.x + drilled.drill / 2 + 0.1, y: drilled.y };

it('lights the pads of one net on the faces that have them', () => {
  const light = glow(board);

  light.show('Net-(D2-A)', true);
  expect(light.group.visible).toBe(true);
  expect(isLit(light, { ...flat, back: false })).toBe(true);
  expect(isLit(light, { ...flat, back: true })).toBe(false);
  expect(isLit(light, { ...nextToHole, back: false })).toBe(false);

  light.show('3.3V', true);
  expect(isLit(light, { ...flat, back: false })).toBe(false);
  expect(isLit(light, { ...nextToHole, back: false })).toBe(true);
  expect(isLit(light, { ...nextToHole, back: true })).toBe(true);
  light.dispose();
});

it('keeps the hole of a pad dark', () => {
  const light = glow(board);

  light.show('3.3V', true);
  expect(isLit(light, { ...drilled, back: false })).toBe(false);
  light.dispose();
});

it('shows nothing without a net or in the drawing, and never catches a click', () => {
  const light = glow(board);

  expect(light.group.visible).toBe(false);
  light.show('3.3V', false);
  expect(light.group.visible).toBe(false);
  light.show('3.3V', true);
  const ray = new Raycaster(new Vector3(nextToHole.x, -nextToHole.y, 9), new Vector3(0, 0, -1));

  expect(ray.intersectObject(light.group, true)).toEqual([]);
  light.show('', true);
  expect(light.group.visible).toBe(false);
  light.dispose();
});
