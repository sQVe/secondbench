import { expect, it } from '@effect/vitest';
import type { Object3D } from 'three';
import { Mesh, Raycaster, ShapeUtils, Triangle, Vector2, Vector3 } from 'three';

import acs37800 from '../../../../boards/acs37800/board.json';
import board from '../../../../boards/ap3012k/board.json';
import bme280 from '../../../../boards/bme280/board.json';
import bmv080 from '../../../../boards/bmv080/board.json';
import gm702b from '../../../../boards/gm702b/board.json';
import { copperRings } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { contains, hasRim } from '../lands.ts';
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

it('lights the copper between the pads, but not that of another net', () => {
  const light = glow(board);
  const switchPin = board.parts.find(({ reference }) => reference === 'U5')?.pads[0];
  const between = { x: (flat.x + (switchPin?.x ?? 0)) / 2, y: (flat.y + (switchPin?.y ?? 0)) / 2 };

  light.show('Net-(D2-A)', true);
  expect(isLit(light, { ...between, back: false })).toBe(true);
  expect(isLit(light, { ...between, back: true })).toBe(false);
  light.show('5V', true);
  expect(isLit(light, { ...between, back: false })).toBe(false);
  light.dispose();
});

it.each([
  '',
  'M0,0 1,0 0,1',
  'M0,0 1,0Z',
  'M0,0 1,0 0,Z',
  'M0,0 1,0 0Z',
  'M0,0 1,0 0,1,2Z',
  'M0,0 1,0 a,1Z',
  'M0,0 1,0 0,1e999Z',
])('rejects malformed copper %s before triangulation', (path) => {
  expect(() => copperRings(path)).toThrow(TypeError);
});

const ringArea = (ring: Board['outline'][number]) =>
  Math.abs(ShapeUtils.area(ring.map(({ x, y }) => new Vector2(x, y))));

const pathArea = (path: string, mounts: Board['mounts']) => {
  const rings = copperRings(path);
  const [outline, ...holes] = rings;

  if (!outline) {
    throw new Error('Missing copper outline');
  }

  for (const mount of mounts) {
    expect(contains(rings, mount)).toBe(false);
  }

  return holes.reduce((rest, hole) => rest - ringArea(hole), ringArea(outline));
};

const isMesh = (child: Object3D | undefined): child is Mesh => child instanceof Mesh;

const litArea = (mesh: Object3D | undefined) => {
  if (!isMesh(mesh)) {
    throw new TypeError('Expected a mesh');
  }

  const position = mesh.geometry.getAttribute('position');
  const triangle = new Triangle();
  let area = 0;

  for (let i = 0; i < position.count; i += 3) {
    triangle.setFromAttributeAndIndices(position, i, i + 1, i + 2);
    area += triangle.getArea();
  }

  return area;
};

it.each([
  { name: 'acs37800', pack: acs37800 },
  { name: 'ap3012k', pack: board },
  { name: 'bme280', pack: bme280 },
  { name: 'bmv080', pack: bmv080 },
  { name: 'gm702b', pack: gm702b },
])('fills the copper of every net of $name except its holes', ({ pack }) => {
  const light = glow(pack);

  for (const [index, face] of [pack, pack.back].entries()) {
    for (const { net, copper } of face.nets) {
      light.show(net, true);
      const expected = copper.reduce((sum, path) => sum + pathArea(path, pack.mounts), 0);
      const lit = litArea(light.group.children[index * 2]);

      expect(Math.abs(lit - expected), net).toBeLessThan(0.001);
      expect(lit).toBeGreaterThan(0);
    }
  }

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

it('retries failed copper and never displays a partial highlight', () => {
  const broken = { net: '3.3V', copper: ['invalid'] };
  const light = glow({ ...board, back: { ...board.back, nets: [broken] } });

  light.show('Net-(D2-A)', true);

  expect(() => {
    light.show('3.3V', true);
  }).toThrow(TypeError);

  expect(light.group.visible).toBe(false);

  expect(() => {
    light.show('3.3V', true);
  }).toThrow(TypeError);

  light.show('Net-(D2-A)', true);
  expect(light.group.visible).toBe(true);
  expect(isLit(light, { ...flat, back: false })).toBe(true);
  light.dispose();
});

it('does not cut a slot across a notch in the copper boundary', () => {
  const slot = [
    { x: 1, y: 2 },
    { x: 9, y: 2 },
    { x: 9, y: 4 },
    { x: 1, y: 4 },
  ];

  const outline = copperRings('M0,0 7,0 7,5 8,5 8,0 10,0 10,6 0,6Z');
  const pad = { ...flat, x: 5, y: 3, slot, drill: 2, outline };
  const part = board.parts.find(({ reference }) => reference === 'L1');

  if (!part) {
    throw new Error('Missing coil');
  }

  const light = glow({ ...board, parts: [{ ...part, pads: [pad] }], nets: [] });
  light.show(pad.net, true);
  expect(isLit(light, { x: 5, y: 3, back: false })).toBe(false);
  light.dispose();
  expect(hasRim(pad)).toBe(false);
  expect(hasRim({ ...pad, outline: copperRings('M0,0 10,0 10,6 0,6Z') })).toBe(true);
});
