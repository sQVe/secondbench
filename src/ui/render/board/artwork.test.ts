import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';

import board from '../../../../boards/gm702b/board.json';
import { FlatPath, flatBrush, sample } from '../fixtures/canvas.ts';
import { paint } from './artwork.ts';
import type { Face } from './artwork.ts';
import { artworkFace } from './finish.ts';

const colors = {
  ...artworkFace(board, false).colors,
  mask: '#218264',
  trace: '#30a080',
  silk: '#fff7ed',
  metal: '#deb155',
  gold: true,
};

const maskInk = [0x21, 0x82, 0x64, 255];
const traceInk = [0x30, 0xa0, 0x80, 255];
const platingInk = [0x47, 0x44, 0x42, 255];
const goldInk = [0xea, 0xcd, 0x7b, 255];
const metalInk = [0xde, 0xb1, 0x55, 255];
const maskRelief = [0x24, 0x8c, 0x08, 255];
const traceRelief = [0x52, 0x79, 0x07, 255];
const metalRelief = [0x59, 0x47, 0xc5, 255];

const box = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

const drawn = (ring: Face['outline'][number]) =>
  'M' + ring.map(({ x, y }) => `${x} ${y}`).join('L') + 'Z';

const limit = 100;

// Two millimetres square, at fifty pixels per millimetre.
const face: Face = {
  width: 2,
  height: 2,
  outline: [box(0, 0, 2, 2)],
  copper: [drawn(box(0.2, 0.2, 1.8, 1.8))],
  openings: [drawn(box(0.2, 0.2, 1.8, 1.8))],
  silk: [],
  vias: [],
  lands: [],
  colors,
};

const at = (layout: Face, x: number, y: number) => {
  const { finish, relief } = paint(layout, limit, flatBrush);

  return { finish: sample(finish, layout, x, y), relief: sample(relief, layout, x, y) };
};

beforeEach(() => {
  vi.stubGlobal('Path2D', FlatPath);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([3, 4])('returns %i rows from the bottom up at the size of each budget', (rows) => {
  const marked = { ...face, copper: [], nets: [], silk: [drawn(box(0, 0, 2, 2 / rows))] };
  const { finish, relief } = paint(marked, rows, flatBrush);

  expect([finish.width, finish.height]).toEqual([rows, rows]);
  expect(sample(finish, face, 1, 0.01)).toEqual([0xff, 0xf7, 0xed, 255]);
  expect(Array.from(finish.data.slice(-4))).toEqual([0xff, 0xf7, 0xed, 255]);
  expect(Array.from(relief.data.slice(-4))).toEqual([0x80, 0xbf, 0x00, 255]);
  expect(Array.from(relief.data.slice(0, 4))).toEqual(maskRelief);
});

it.each([
  { shape: 'nothing', openings: [] },
  { shape: 'a single point', openings: ['M1 1Z'] },
  { shape: 'a line', openings: ['M0.5 1L1.5 1Z'] },
])('keeps copper under the mask when its openings hold $shape', ({ openings }) => {
  expect(at({ ...face, openings }, 1, 1)).toEqual({ finish: traceInk, relief: traceRelief });
});

it('bares only the copper inside an opening', () => {
  const half = { ...face, openings: [drawn(box(0, 0, 1, 2))] };

  expect(at(half, 0.5, 1)).toEqual({ finish: metalInk, relief: metalRelief });
  expect(at(half, 1.5, 1)).toEqual({ finish: traceInk, relief: traceRelief });
  expect(at(half, 0.1, 1)).toEqual({ finish: maskInk, relief: maskRelief });
  expect(at({ ...face, copper: [] }, 1, 1)).toEqual({ finish: maskInk, relief: maskRelief });
});

it.each([
  { shape: 'a smaller outline', outline: [box(0, 0, 1, 2)] },
  { shape: 'no outline', outline: [] },
])('paints nothing outside $shape', ({ outline }) => {
  const { finish } = at({ ...face, outline }, 1.5, 1);

  expect(finish.at(-1)).toBe(0);
});

const round = { x: 1, y: 1, height: 1.6, drill: 0.8, slot: undefined };
const slotted = { ...round, slot: box(0.4, 0.7, 1.6, 1.3) };

it.each([
  { hole: 'round', land: round, left: 0.57, right: 1.43 },
  { hole: 'slotted', land: slotted, left: 0.37, right: 1.63 },
])('keeps the plating of a $hole hole inside its exposed copper', ({ land, left, right }) => {
  const show = (rings: Face['lands'][number]['rings']) => {
    const openings = rings.length > 0 ? [rings.map((ring) => drawn(ring)).join('')] : [];
    const layout = { ...face, openings, lands: [{ ...land, rings }] };

    return [left, right].map((x) => at(layout, x, 1));
  };

  const plated = { finish: platingInk, relief: metalRelief };
  const masked = { finish: traceInk, relief: traceRelief };

  expect(show([box(0.2, 0.2, 1.8, 1.8)])).toEqual([plated, plated]);
  expect(show([box(1, 0.2, 1.8, 1.8)])).toEqual([masked, plated]);
  expect(show([box(0.2, 0.2, 0.9, 1.8), box(1.7, 0.2, 1.8, 1.8)])).toEqual([plated, masked]);
  expect(show([box(0.7, 0.7, 1.3, 1.3)])).toEqual([masked, masked]);
  expect(show([box(1, 1, 1, 1)])).toEqual([masked, masked]);
  expect(show([])).toEqual([masked, masked]);
});

it('leaves the finish of the land around its plating', () => {
  const rings = [box(0.2, 0.2, 1.8, 1.8)];

  expect(at({ ...face, lands: [{ ...round, rings }] }, 0.4, 1).finish).toEqual(goldInk);
});
