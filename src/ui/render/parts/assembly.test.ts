import { expect, it } from '@effect/vitest';

import data from '../../../../boards/gm702b/board.json';
import type { Board } from '../../../core/board.ts';
import { probed } from '../fixtures/probed.ts';
import { pick } from '../geometry.ts';
import { evidence } from '../inspection.ts';
import { components, bodyParts } from './assembly.ts';
import { headerPins } from './headers.ts';

const square = (x: number, y: number, half: number) => [
  { x: x - half, y: y - half },
  { x: x + half, y: y - half },
  { x: x + half, y: y + half },
  { x: x - half, y: y + half },
];

const layout = {
  role: 'unknown',
  dnp: false,
  excludedFromBom: false,
  courtyard: [],
  fabrication: [],
};

const land = (id: string, x: number, y: number, drill = 0) => ({
  id,
  x,
  y,
  drill,
  number: id,
  net: id,
  width: 1.6,
  height: 1.6,
  outline: [square(x, y, 0.8)],
});

const pitch = 2.54;

const rows = [20, 40].flatMap((x) =>
  Array.from({ length: 10 }, (_, i) => land(`${x}/${i}`, x, 20 + i * pitch, 1)),
);

const common = { angle: 0, value: '', models: [], mounted: true, layout };

const upper = {
  ...common,
  x: 30,
  y: 30,
  reference: 'U1',
  package: 'Lab:Module',
  pads: rows,
  fit: {
    kind: 'module',
    evidence: 'raised-board',
    offsetX: 0,
    offset: 0,
    width: 23,
    height: 30,
    axis: 0,
    pitch,
    depth: 0.8,
    rise: 11,
  },
};

const resistor = {
  ...common,
  x: 30,
  y: 30,
  reference: 'R1',
  package: 'Lab:R',
  pads: [land('R1.1', 28, 30), land('R1.2', 32, 30)],
  fit: {
    kind: 'resistor',
    evidence: 'fabrication',
    offsetX: 0,
    offset: 0,
    width: 3.2,
    height: 1.6,
    axis: 0,
  },
};

const scene = (...parts: Board['parts']): Board => {
  const plain = { vias: [], copper: [], nets: [], silk: [], openings: [] };
  const holes = rows.map(({ x, y, drill }) => ({ x, y, radius: drill / 2 }));
  const rear = { ...upper, mounted: false, fit: undefined, layout: undefined };
  const { fit: _fit, layout: _layout, ...bare } = rear;

  return {
    ...data,
    ...plain,
    width: 60,
    height: 60,
    outline: [square(30, 30, 30)],
    mounts: holes,
    markings: [],
    meshes: {},
    parts,
    back: { ...data.back, ...plain, parts: [bare] },
  };
};

const ends = [
  { x: 27.5, y: 30 },
  { x: 32.5, y: 30 },
];

const names = ['R1.1', 'R1.2'];
const aside = { x: 0, y: 2.5 };

it('blocks a contact beneath a raised board from above but not from the side', () => {
  for (const parts of [
    [upper, resistor],
    [resistor, upper],
  ]) {
    const board = scene(...parts);
    expect(probed(board, false, ends)).toEqual([null, null]);
    expect(probed(board, false, ends, aside)).toEqual(names);
    expect(probed(board, false, ends, { x: 0, y: 0.3 })).toEqual([null, null]);
  }

  expect(probed(scene(resistor), false, ends)).toEqual(names);
});

it('blocks both views of the same contact when the module lies flat', () => {
  const { rise: _rise, ...fit } = upper.fit;
  const board = scene({ ...upper, fit }, resistor);
  expect(probed(board, false, ends)).toEqual([null, null]);
  expect(probed(board, false, ends, aside)).toEqual([null, null]);
});

const drawn = (board: Board) =>
  components(board, false).flatMap((mesh) => (bodyParts(mesh) ?? []).map((p) => p.reference));

it('keeps every part beneath a raised board', () => {
  expect(drawn(scene(resistor))).toEqual(['R1']);
  expect(new Set(drawn(scene(upper, resistor)))).toEqual(new Set(['U1', 'R1']));

  const [slab] = components(scene(upper), false);
  slab?.geometry.computeBoundingBox();
  const low = slab?.geometry.boundingBox?.min.z ?? 0;
  expect(low + (slab?.instanceMatrix.array[14] ?? 0)).toBeCloseTo(11);
});

it('gives the pins of a raised board their own pads from the rear and at a slant only', () => {
  const board = scene(upper);
  const rings = rows.map(({ x, y }) => ({ x: x + 0.65, y }));
  const ids = rows.map((pad) => pad.id);
  expect(probed(board, false, rings)).toEqual(ids.map(() => null));
  expect(probed(board, false, rows)).toEqual(ids.map(() => null));
  expect(probed(board, true, rings)).toEqual(ids);
  expect(probed(board, false, rings, { x: 2.5, y: 0 })).toContain('40/3');

  const pins = headerPins(upper);
  expect(pins).toHaveLength(rows.length);
  expect(new Set(pins.map((pin) => Number(pin.rise.toFixed(3))))).toEqual(new Set([12.4]));
});

it('names the part beneath a raised board in the drawing', () => {
  for (const parts of [
    [upper, resistor],
    [resistor, upper],
  ]) {
    const board = scene(...parts);
    expect(pick(board, { x: 30, y: 30 }, true)?.part?.reference).toBe('R1');
    expect(pick(board, { x: 30, y: 38 }, true)?.part?.reference).toBe('U1');
  }
});

it('says that the height of a raised board is an estimate', () => {
  const note = evidence(scene(upper), upper, false);
  expect(note).toContain('Estimated body');
  expect(note).toContain('Estimated height on its pins');
});

const strip = {
  ...common,
  x: 20,
  y: 20,
  reference: 'J1',
  package: 'Connector_PinHeader_2.54mm:PinHeader_1x10_P2.54mm_Vertical',
  layout: { ...layout, courtyard: [square(0, 11.43, 13)] },
  pads: rows.slice(0, 10),
  fit: {
    kind: 'header',
    evidence: 'vertical-grid',
    offsetX: 0,
    offset: 11.43,
    width: pitch,
    height: 10 * pitch,
    axis: 0,
    pitch,
    depth: pitch,
    rows: 1,
  },
};

const plugged = {
  ...strip,
  fit: { ...upper.fit, offsetX: 10, offset: 10, seat: strip.fit },
};

it('keeps the header beneath a plugged-in board over its own pads', () => {
  const rings = strip.pads.map(({ x, y }) => ({ x: x + 0.65, y }));
  const none = rings.map(() => null);

  for (const lean of [undefined, aside, { x: -2.5, y: 0 }, { x: 2.5, y: 0 }]) {
    expect(probed(scene(strip), false, rings, lean)).toEqual(none);
    expect(probed(scene(plugged), false, rings, lean)).toEqual(none);
  }

  expect(probed(scene(plugged), true, rings)).toEqual(strip.pads.map((pad) => pad.id));
});

it('draws a plugged-in board past the courtyard of its header', () => {
  const owned = drawn(scene(plugged)).filter((name) => name === 'J1');
  const housings = 2;
  expect(owned).toHaveLength(strip.pads.length + housings);

  // Both housings belong to the part itself, because a view looks owners up by identity.
  const owners = components(scene(plugged), false).flatMap((mesh) => bodyParts(mesh) ?? []);
  expect(owners.every((part) => part === plugged)).toBe(true);

  const board = scene(plugged, resistor);
  expect(probed(board, false, ends)).toEqual([null, null]);
  expect(probed(board, false, ends, aside)).toEqual(names);
});

it('says that a plugged-in board is an estimate', () => {
  expect(evidence(scene(plugged), plugged, false)).toContain(
    'Estimated board plugged into this header',
  );
});

it('names the header that shows the board above another header', () => {
  const second = { ...strip, reference: 'J2', fit: { ...strip.fit, mate: 'J1' } };
  const note = evidence(scene(plugged, second), second, false);
  expect(note).toContain('Estimated board above, shown at J1');
});
