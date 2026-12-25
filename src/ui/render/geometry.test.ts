import { describe, expect, it } from '@effect/vitest';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { drills, estimatedJoints, onTip, pick, unproject, zoom } from './geometry.ts';
import { components } from './parts/assembly.ts';
import { packageBody } from './parts/packages.ts';

const leadPad = (x: number, y: number) => ({
  x,
  y,
  width: 0.3,
  height: 0.3,
  number: '1',
  net: '',
  id: String(x) + '/' + String(y),
  drill: 0,
  outline: [
    [
      { x: x - 0.15, y: y - 0.15 },
      { x: x + 0.15, y: y - 0.15 },
      { x: x + 0.15, y: y + 0.15 },
      { x: x - 0.15, y: y + 0.15 },
    ],
  ],
});

it('withholds ambiguous contacts at the rounded boundary of overlapping pad identities', () => {
  const outer = leadPad(5, 6);
  const tab = { ...leadPad(5.15, 6), number: '2' };
  const candidates = [outer, tab];

  for (const pads of [candidates, candidates.toReversed()]) {
    const part = {
      x: 5,
      y: 6,
      angle: 0,
      mounted: false,
      pads,
      models: [],
      reference: 'TP2',
      value: '',
      package: 'Local:Contact',
    };

    const scene = { ...board, parts: [part], mounts: [] };
    expect(pick(scene, { x: 5.14, y: 6 })?.pad).toBeNull();
    expect(pick(scene, { x: 5.15, y: 6 })?.pad).toBeNull();
    expect(pick(scene, { x: 5.150001, y: 6 })?.pad).toBeNull();
    expect(pick(scene, { x: 5.15001, y: 6 })?.pad).toBe(tab);
    expect(pick(scene, { x: 4.99999, y: 6 })?.pad).toBe(outer);
    const covered = { ...outer, exposed: leadPad(4.9, 6).outline };
    const masked = { ...scene, parts: [{ ...part, pads: [tab, covered] }] };
    expect(pick(masked, { x: 5.15, y: 6 })?.pad).toBe(tab);
  }
});

it('requires a nominal two-terminal package to straddle the actual SMD lands', () => {
  const pair = {
    x: 8,
    y: 7,
    angle: -90,
    reference: 'R18',
    package: 'New:R_0603',
    value: '1K',
    pads: [leadPad(8, 6.2), leadPad(8, 7.8)],
    models: [],
    mounted: true,
  };

  expect(packageBody(pair)?.kind).toBe('resistor');

  for (const pads of [
    [leadPad(8, 6.2)],
    [leadPad(8, 6.2), leadPad(8, 7.8), leadPad(8, 10)],
    [leadPad(8, 6.2), leadPad(9, 7.8)],
    [leadPad(8, 6.2), leadPad(8, 23)],
    [leadPad(8, 6.2), { ...leadPad(8, 7.8), drill: 0.1 }],
  ]) {
    const invalid = { ...pair, pads };
    expect(packageBody(invalid)).toBeNull();
    expect(estimatedJoints(invalid)).toHaveLength(0);
    expect(pick({ ...board, parts: [invalid] }, pair)?.pad).toBeNull();
  }
});

it('bounds a detailed courtyard without passing its vertices as function arguments', () => {
  const edges = [
    { x: -1, y: -0.5 },
    { x: 1, y: 0.5 },
  ];

  const layout = {
    role: 'unknown',
    dnp: false,
    excludedFromBom: false,
    fabrication: [],
    courtyard: Array.from({ length: 68000 }, () => edges),
  };

  const resistor = {
    x: 7,
    y: 8,
    angle: 0,
    reference: 'R19',
    package: 'Lab:R_0603',
    value: '10k',
    mounted: true,
    models: [],
    layout,
    pads: [leadPad(6.2, 8), leadPad(7.8, 8)],
  };

  expect(packageBody(resistor)?.kind).toBe('resistor');

  const narrow = {
    ...layout,
    courtyard: [edges.slice(0, 1), Array.from({ length: 4 }, () => ({ x: 0.25, y: 0.5 }))],
  };

  expect(packageBody({ ...resistor, layout: narrow })).toBeNull();
});

it('lets the flange of a key switch pass a courtyard that shows only its cutout', () => {
  const corners = [-7, 7].flatMap((x) => [-7, 7].map((y) => ({ x, y })));

  const fit = {
    kind: 'through' as const,
    type: 'switch' as const,
    evidence: 'standard-holes',
    axis: 0 as const,
    offsetX: 0,
    offset: 0,
    width: 15.6,
    height: 15.6,
    depth: 11.6,
  };

  const key = {
    x: 20,
    y: 20,
    angle: 0,
    reference: 'SW1',
    package: 'Lab:Zed',
    value: '',
    mounted: true,
    models: [],
    layout: {
      role: 'unknown',
      dnp: false,
      excludedFromBom: false,
      fabrication: [],
      courtyard: [corners],
    },
    pads: [],
    fit,
  };

  expect(packageBody(key)?.width).toBe(15.6);
  expect(packageBody({ ...key, fit: { ...fit, evidence: 'fabrication' } })).toBeNull();
  expect(packageBody({ ...key, fit: { ...fit, kind: 'neutral' as const } })).toBeNull();
});

it('retains the neutral outline when a transistor name conflicts with the land pattern', () => {
  const pins = [leadPad(4.9, 5.05), leadPad(4.9, 6.95), leadPad(7.1, 6)];

  const transistor = {
    x: 6,
    y: 6,
    angle: 0,
    reference: 'Q4',
    package: 'Any:SOT-23-3',
    value: 'Example',
    mounted: true,
    pads: pins,
    models: [],
  };

  expect(packageBody(transistor)?.kind).toBe('chip');

  const fit = {
    kind: 'neutral',
    evidence: 'fabrication',
    width: 1.45,
    height: 3,
    offsetX: 0,
    offset: 0,
  };

  for (const candidate of [
    { ...transistor, fit, pads: pins.slice(0, 2) },
    { ...transistor, fit: { ...fit, width: 5 } },
    { ...transistor, fit, pads: [leadPad(7, 5), leadPad(7, 6), leadPad(7, 7)] },
    { ...transistor, fit, package: 'SOT-23-5' },
    { ...transistor, fit, package: 'SOD-323' },
    { ...transistor, fit, package: 'QFN-16_3x3mm_P0.5mm' },
  ]) {
    expect(packageBody(candidate)?.kind).toBe('neutral');
    expect(estimatedJoints(candidate)).toHaveLength(0);
  }

  const bogus = { ...transistor, package: 'SOIC-3_' + '9'.repeat(320) + 'x1mm' };
  expect(packageBody(bogus)).toBeNull();
});

it('keeps the body and both terminations on the vertical pad axis', () => {
  const part = {
    x: 4,
    y: 4,
    angle: 0,
    reference: 'R9',
    package: 'R_0603',
    value: '10k',
    pads: [leadPad(4, 3.2), leadPad(4, 4.8)],
    models: [],
    mounted: true,
    fit: {
      kind: 'resistor',
      evidence: 'fabrication',
      offsetX: 0,
      offset: 0,
      width: 0.8,
      height: 1.6,
      axis: 1,
    },
  };

  expect(packageBody(part)?.core).toBeCloseTo(1.04);
  const ends = estimatedJoints(part);
  expect(ends[0]?.y).toBeCloseTo(3.48);
  expect(ends[1]?.y).toBeCloseTo(4.52);
  expect(ends[0]?.width).toBeCloseTo(0.8);
  expect(pick({ ...board, parts: [part] }, { x: 4, y: 4 })?.pad).toBeNull();
  expect(pick({ ...board, parts: [part] }, { x: 4, y: 3.4 })?.pad).toBe(part.pads[0]);
});

const lensExtents = (axis: number) => {
  const pads = axis === 1 ? [leadPad(5, 4), leadPad(5, 6)] : [leadPad(4, 5), leadPad(6, 5)];
  const width = axis === 1 ? 0.8 : 1.6;
  const height = axis === 1 ? 1.6 : 0.8;

  const part = {
    x: 5,
    y: 5,
    angle: 0,
    reference: 'D6',
    package: 'Local:LED',
    value: 'blue',
    models: [],
    mounted: true,
    pads,
    fit: { kind: 'led', evidence: 'fabrication', offsetX: 0, offset: 0, width, height, axis },
  };

  const [body] = components({ ...board, parts: [part] }, false);

  if (!body) {
    throw new Error('Expected an LED body');
  }

  const position = body.geometry.getAttribute('position');
  let x = 0;
  let y = 0;

  for (let i = 0; i < position.count; i++) {
    if (position.getZ(i) > 0) {
      x = Math.max(x, Math.abs(position.getX(i)));
      y = Math.max(y, Math.abs(position.getY(i)));
    }
  }

  body.geometry.dispose();
  body.material.dispose();
  body.dispose();

  return { x, y };
};

it('insets the LED lens along the terminal axis in either orientation', () => {
  const horizontal = lensExtents(0);
  const vertical = lensExtents(1);
  expect(vertical.y).toBeCloseTo(horizontal.x);
  expect(vertical.x).toBeCloseTo(horizontal.y);
});

it.each([0, 0.01])('keeps a QFP heat pad offset by %d mm out of the lead and probe plans', (dx) => {
  const thermal = leadPad(10 + dx, 10);
  const signals = [leadPad(6, 10), leadPad(14, 10), leadPad(10, 6), leadPad(10, 14)];

  const part = {
    x: 10,
    y: 10,
    angle: 0,
    reference: 'U8',
    package: 'Local:IC',
    value: '',
    pads: [...signals, thermal],
    models: [],
    mounted: true,
    fit: { kind: 'chip', evidence: 'perimeter-rows', offsetX: 0, offset: 0, width: 7, height: 7 },
  };

  const preview = { ...board, parts: [part] };
  expect(pick(preview, { x: 12, y: 10 })?.pad).toBeNull();
  expect(estimatedJoints(part)).toHaveLength(4);
  expect(pick(preview, thermal)?.pad).toBeNull();
  expect(pick(preview, thermal, true)?.pad).toBe(thermal);
  expect(pick(preview, { x: 13.8, y: 10 })?.pad).toBe(signals[1]);
});

it('keeps opposite lead directions when a pad center rounds to the case edge', () => {
  const part = {
    x: 4,
    y: 4,
    angle: 180,
    reference: 'D8',
    package: 'Local:Diode',
    value: '',
    pads: [leadPad(1.5 + 1e-12, 4), leadPad(6.5, 4)],
    models: [],
    mounted: true,
    fit: {
      kind: 'chip',
      evidence: 'fabrication',
      offsetX: 0,
      offset: 0,
      width: 5,
      height: 2.7,
      axis: 0,
    },
  };

  const headings = estimatedJoints(part).map(({ angle }) => Math.cos(angle));
  expect(headings).toEqual([-1, 1]);
});

it('recognizes two-lead SOD-123 packages without conflating similarly named packages', () => {
  const diode = {
    x: 4,
    y: 4,
    angle: 0,
    reference: 'D6',
    package: 'Diodes:SOD-123_KA',
    value: '',
    pads: [leadPad(2, 4), leadPad(6, 4)],
    models: [],
    mounted: true,
  };

  expect(packageBody(diode)).toMatchObject({ kind: 'chip', width: 2.675, height: 1.6 });
  expect(estimatedJoints(diode)).toHaveLength(2);
  expect(packageBody({ ...diode, package: 'Diodes:SOD-1234' })).toBeNull();
  expect(packageBody({ ...diode, pads: [...diode.pads, leadPad(4, 4)] })).toBeNull();
});

it('roots leads on all four walls of a rotated, offset IC and skips its heat pad', () => {
  const part = {
    x: 10,
    y: 9,
    angle: 90,
    reference: 'U8',
    package: 'Local:IC',
    value: '',
    pads: [leadPad(10, 5), leadPad(10, 11), leadPad(6, 8), leadPad(14, 8)],
    models: [],
    mounted: true,
    fit: { kind: 'chip', evidence: 'perimeter-rows', offsetX: 1, offset: 0, width: 4, height: 6 },
  };

  const leads = estimatedJoints(part);
  expect(leads).toHaveLength(4);

  const roots = [
    [10, 6],
    [10, 10],
    [7, 8],
    [13, 8],
  ] as const;

  for (const [i, [x, y]] of roots.entries()) {
    expect(leads[i]?.x).toBeCloseTo(x);
    expect(leads[i]?.y).toBeCloseTo(y);
    expect(leads[i]?.contactLength).toBeCloseTo(1);
  }

  const pair = {
    ...part,
    pads: [...part.pads.slice(0, 2), leadPad(10, 8)],
    fit: { ...part.fit, evidence: 'opposing-rows', axis: 0 },
  };

  expect(estimatedJoints(pair)).toHaveLength(2);
  expect(pick({ ...board, parts: [pair] }, { x: 10, y: 8 })?.pad).toBeNull();
});

describe('Front surface', () => {
  it('exposes the metal termination but excludes the ceramic body', () => {
    expect(pick(board, examples.endCap)?.pad?.id).toBe(examples.endCap.padId);
    expect(pick(board, examples.ceramic)?.pad).toBeNull();
    expect(pick(board, examples.besideToe)?.pad).toBeNull();
  });

  it('connects both rows of exposed IC leads to their pads without widening the copper', () => {
    expect(pick(board, examples.lead)?.pad?.id).toBe(examples.lead.padId);
    expect(pick(board, examples.lead, true)?.pad).toBeNull();
    expect(pick(board, examples.oppositeLead)?.pad?.id).toBe(examples.oppositeLead.padId);
    const gap = { x: examples.lead.x, y: examples.lead.y + 0.1062 };
    expect(pick(board, gap)?.pad).toBeNull();
    expect(pick(board, examples.besideLead)?.pad).toBeNull();
    expect(pick(board, examples.housing)?.pad).toBeNull();
  });

  it('only lifts within the visible tip at any zoom', () => {
    const probe = { x: 3.45, y: 2.5 };
    const point = { x: 3.55, y: 2.5 };
    expect(onTip(probe, point, 20)).toBe(true);
    expect(onTip(probe, point, 300)).toBe(false);
  });

  it('keeps individual pad identities even on a shared net', () => {
    expect(drills(board)).toHaveLength(examples.drills);
    const pads = board.parts.flatMap((part) => part.pads);
    expect(new Set(pads.map((pad) => pad.id)).size).toBe(examples.pads);
    expect(pick(board, examples.ring)?.pad?.id).toBe(examples.ring.padId);
    expect(pick(board, examples.resistor)?.pad?.id).toBe(examples.resistor.padId);
  });

  it('excludes the bore, rounded corners, covered lands and space outside the outline', () => {
    expect(pick(board, examples.bore)?.pad).toBeNull();
    expect(pick(board, examples.outsideCircle)?.pad).toBeNull();
    expect(pick(board, examples.outsideCorner)?.pad).toBeNull();
    expect(pick(board, examples.sensor)?.part?.reference).toBe(examples.sensor.reference);
    expect(pick(board, examples.sensor)?.pad).toBeNull();
    expect(pick(board, { x: -0.01, y: 0 })).toBeNull();
  });

  it('uses the offset connector housing and excludes the mounting holes', () => {
    expect(pick(board, examples.socket)?.part?.reference).toBe(examples.socket.reference);
    expect(pick(board, examples.mount)?.pad).toBeNull();
  });

  it('keeps the physical point under the cursor through zoom after panning', () => {
    const camera = { x: -12, y: 14, scale: 20 };
    const anchor = { x: 62, y: 64 };
    const next = zoom(camera, anchor, 80);
    expect(unproject(next, anchor)).toEqual({ x: 3.7, y: 2.5 });
  });
});

it('can inspect a covered land in Boardview while keeping it unreachable on the bench', () => {
  expect(pick(board, examples.sensor, true)?.pad?.number).toBe('2');
  expect(pick(board, examples.sensor)?.pad).toBeNull();
});

it('resolves a body by footprint identity even when references repeat', () => {
  const part = board.parts[0];

  if (!part) {
    throw new Error('Missing fixture');
  }

  const first = { ...part, reference: 'R?', footprintId: 'first' };
  const second = { ...first, footprintId: 'second' };
  const preview = { ...board, parts: [first, second] };
  const hit = { x: 2, y: 2, meshRef: 'second', terminal: false };
  expect(pick(preview, hit, true)?.part).toBe(second);
  expect(pick(preview, { ...hit, x: -1 }, true)?.part).toBe(second);
});

it('keeps distant custom pads and rotated, offset housings in the search', () => {
  const land = board.parts
    .flatMap((part) => part.pads)
    .find((pad) => pad.id === examples.ring.padId);

  if (!land) {
    throw new Error('Missing plated ring');
  }

  const part = {
    reference: 'J1',
    x: 10,
    y: 10,
    angle: 90,
    models: [],
    mounted: true,
    value: '',
    package: 'JST_SMD_1.0mm-4_RA',
    pads: [land],
  };

  const preview = { ...board, parts: [part] };

  expect(pick(preview, examples.ring)?.pad).toBe(land);
  expect(pick(preview, { x: 14.6, y: 12.9 })?.part).toBe(part);
  expect(pick(preview, { x: 14.8, y: 12.9 })?.part).toBeNull();
});

it('points a lead away from the wall that its pad center lies on', () => {
  const fit = { kind: 'chip', offsetX: 0, offset: 0, width: 4, height: 6 };

  const part = {
    x: 10,
    y: 10,
    angle: 0,
    reference: 'U8',
    package: 'Local:IC',
    value: '',
    pads: [leadPad(11, 7), leadPad(11, 13), leadPad(8, 11), leadPad(12, 11)],
    models: [],
    mounted: true,
    fit: { ...fit, evidence: 'perimeter-rows' },
  };

  const leads = estimatedJoints(part).map(({ x, y, angle }) => [
    x,
    y,
    Math.round(Math.cos(angle)),
    Math.round(Math.sin(angle)),
  ]);

  expect(leads).toEqual([
    [11, 7, 0, -1],
    [11, 13, 0, 1],
    [8, 11, -1, 0],
    [12, 11, 1, 0],
  ]);
});
