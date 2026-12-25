import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import type { Part } from '../../../core/board.ts';
import { bench, fitted, onBoard } from '../fixtures/bench.ts';
import { probed } from '../fixtures/probed.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { evidence } from '../inspection.ts';
import { hitContact, populate } from '../surface.ts';

const size = { width: 1.4, height: 1 };

const lands = [
  { number: '1', x: -3.4, y: -1, ...size },
  { number: '1', x: 3.4, y: -1, ...size },
  { number: '2', x: -3.4, y: 1, ...size },
  { number: '2', x: 3.4, y: 1, ...size },
];

const tactile = { type: 'switch', width: 6, height: 4 };

const button = (part: Partial<Part> = {}, pads = lands, fit = {}) =>
  fitted({ reference: 'S1', ...part }, pads, { ...tactile, ...fit });

const footed = (part: Part) =>
  estimatedJoints(part)
    .filter((joint) => joint.profile !== 'flush')
    .map((joint) => joint.pad.number);

const all = ['1', '1', '2', '2'];

it('leads a foot from the wall out over each land', () => {
  const joints = estimatedJoints(button());

  expect(joints.map((joint) => joint.x)).toEqual([27, 33, 27, 33]);

  for (const { length } of joints) {
    expect(length).toBeCloseTo(1.1);
  }

  expect(joints.map((joint) => Math.cos(joint.angle))).toEqual([-1, 1, -1, 1]);
});

it('lets a probe reach the same contact on a foot and on its land, but none on the case', () => {
  const spots = [
    { x: -3.6, y: -1 },
    { x: -3.6, y: -0.6 },
    { x: 3.6, y: 1 },
    { x: -2.8, y: -1 },
    { x: -3.6, y: 0 },
  ];

  for (const angle of [0, 90, 215]) {
    for (const back of [false, true]) {
      const part = button({ angle });
      const board = bench([part], back);
      const points = spots.map((spot) => onBoard(part, spot));

      expect(footed(part)).toEqual(all);
      expect(probed(board, back, points)).toEqual(['S1.0', 'S1.0', 'S1.3', null, null]);
      expect(probed(board, !back, points)).toEqual([null, null, null, null, null]);
    }
  }
});

it('picks a foot as the metal of its own pad', () => {
  const part = button();
  const board = bench([part]);
  const scene = populate(board, false, []);

  scene.group.updateMatrixWorld(true);

  const ray = new Raycaster(new Vector3(26.4, -29, 8), new Vector3(0, 0, -1));
  const hit = ray.intersectObject(scene.group)[0];

  expect(hit?.point.z).toBeGreaterThan(0.05);

  const contact = hit ? hitContact(scene.group, hit, board.thickness, false) : null;

  expect(contact && pick(board, contact)?.pad?.id).toBe('S1.0');

  scene.dispose();
});

it('states that the feet are estimated', () => {
  const part = button();

  expect(evidence(bench([part]), part, false)).toContain(' · Estimated leads');
  expect(evidence(bench([part]), part, false)).not.toContain('only');

  const flush = button({}, [{ number: '1', x: 0, y: 0, ...size }]);

  expect(evidence(bench([flush]), flush, false)).not.toContain('Estimated leads');

  const known = button({}, lands, { evidence: 'tactile-frame', axis: 0, type: 'module' });

  expect(footed(known)).toEqual(all);
  expect(evidence(bench([known]), known, false)).toContain('only');
});

it('draws feet only for the types of parts that stock models support', () => {
  for (const type of ['switch', 'socket', 'plug', 'header', 'led']) {
    expect(footed(button({}, lands, { type }))).toEqual(all);
  }

  for (const type of ['inductor', 'crystal', 'module', undefined]) {
    expect(footed(button({}, lands, { type }))).toEqual([]);
  }

  expect(footed(button({ models: ['reviewed'] }))).toEqual([]);
  expect(footed(button({ mounted: false }))).toEqual([]);
});

it('draws the legs of a chip only if all its lands run far enough past the case', () => {
  const chip = (past: number, pads: typeof lands = [], angle = 90) => {
    const x = 3 + past - size.width / 2;

    const row = [
      { number: '1', x: -x, y: -1, ...size },
      { number: '2', x, y: -1, ...size },
      { number: '3', x: -x, y: 1, ...size },
      { number: '4', x, y: 1, ...size },
    ];

    return footed(
      button({ reference: 'U1', x: 100, y: 100, angle }, [...row, ...pads], { type: 'chip' }),
    );
  };

  const under = { number: '5', x: 0, y: 0, width: 3, height: 2 };
  const short = { number: '6', x: 2.4, y: 0, ...size };
  const narrow = { number: '6', x: 2.8, y: 0, width: 1, height: 0.5 };
  const tab = { number: 'MP1', x: 3.3, y: 0, ...size };

  expect(chip(0.61)).toEqual(['1', '2', '3', '4']);
  expect(chip(0.59)).toEqual([]);
  expect(chip(1, [under])).toEqual(['1', '2', '3', '4']);
  expect(chip(1, [short])).toEqual([]);
  expect(chip(1, [narrow])).toEqual([]);
  expect(chip(1, [tab])).toEqual(['1', '2', '3', '4']);

  for (const angle of [0, 30, 180, 270]) {
    expect(chip(0.6, [], angle)).toEqual(['1', '2', '3', '4']);
  }
});

it('measures the legs of a chip on the metal that the mask leaves free', () => {
  const far = lands.map((land) => ({ ...land, x: Math.sign(land.x) * 2.95 }));
  const part = button({ reference: 'U1' }, far, { type: 'chip' });

  const covered = part.pads.map((pad) => ({
    ...pad,
    exposed: pad.outline.map((ring) =>
      ring.map(({ x, y }) => ({ x: x - Math.sign(x - pad.x) * 0.1, y })),
    ),
  }));

  expect(footed(part)).toEqual(all);
  expect(footed({ ...part, pads: covered })).toEqual([]);
});

it('counts no lead on a land that ends beneath the chip it cools', () => {
  const [hidden, showing] = [3, 4.4].map((width) => {
    const middle = { number: '3', x: 0, y: 0, width, height: 2 };
    const legs = [-3, 3].map((x, index) => ({ number: String(index + 1), x, y: 0 }));
    const fit = { kind: 'chip', evidence: 'fabrication', width: 4, height: 4 };

    return footed(fitted({}, [...legs, middle], fit));
  });

  expect(hidden).toEqual(['1', '2']);
  expect(showing).toEqual(['1', '2', '3']);
});

it('draws no foot for a small part or for a capacitor of an unknown type', () => {
  const pair = [
    { number: '1', x: -1.2, y: 0, ...size },
    { number: '2', x: 1.2, y: 0, ...size },
  ];

  const moulded = (width: number, name = 'Lab:CP_Zed', value = '') =>
    footed(button({ package: name, value }, pair, { type: 'capacitor', width, height: 1.2 }));

  expect(moulded(1.6)).toEqual([]);
  expect(moulded(2)).toEqual([]);
  expect(moulded(2.01)).toEqual(['1', '2']);
  expect(moulded(2.1, 'Lab:Zed')).toEqual([]);
  expect(moulded(2.1, 'CP_Lab:Zed')).toEqual([]);
  expect(moulded(2.1, 'Lab:Zed', '10uF tantalum')).toEqual(['1', '2']);
  expect(moulded(2.1, 'Lab:Zed', 'TAJA106K016RNJ')).toEqual(['1', '2']);
  expect(moulded(2.1, 'Lab:Film')).toEqual([]);
  expect(moulded(2.1, 'Lab:C_Elec')).toEqual(['1', '2']);
  expect(moulded(2.1, 'Lab:Electrode')).toEqual([]);
  expect(moulded(2.1, 'Lab:Zed', '10u SAMSUNG ELEC')).toEqual([]);
});

const ends = [
  { number: '1', x: -3.4, y: 0, ...size },
  { number: '2', x: 3.4, y: 0, ...size },
];

const stated = (name: string, value: string) =>
  footed(button({ package: name, value }, ends, { type: 'capacitor' })).length;

it('draws no foot for a capacitor when another word speaks for a bare block', () => {
  for (const value of [
    '10uF ceramic, not tantalum',
    '10uF not tantalum',
    '10uF no tantalum',
    '10uF non-electrolytic',
    '1uF X7R polymer termination',
    '10uF MLCC polymer',
  ]) {
    expect(stated('Lab:Zed', value)).toBe(0);
  }

  for (const value of [
    'X7R',
    'X5R/16V',
    'X8L',
    'X8G',
    '10uF Y5V',
    'Z5U',
    'C0G',
    'COG',
    'NP0',
    'NPO',
    'U2J',
    'film',
  ]) {
    expect(stated('Lab:CP_EIA-3528-21_Kemet-B', value)).toBe(0);
  }

  for (const value of [
    '',
    '10uF 16V 10%',
    '100uF NOSE',
    '293D106X9016A2TE3',
    '47uF low ESR',
    '595D107X0R3',
    'UUX1V100',
    '10uF non-polarized',
  ]) {
    expect(stated('Lab:CP_EIA-3528-21_Kemet-B', value)).toBe(2);
  }

  expect(stated('Ceramic_Capacitors:CP_Zed', '')).toBe(0);
});

it('draws feet for a diode only when it has four contacts', () => {
  const thermal = { number: '5', x: 0, y: 0, width: 3, height: 3 };

  expect(footed(button({}, [...lands, thermal], { type: 'led' }))).toEqual(all);
  expect(footed(button({}, [...lands.slice(0, 2), thermal, thermal], { type: 'led' }))).toEqual([]);
  expect(footed(button({}, [...lands.slice(0, 3), thermal], { type: 'led' }))).toEqual([]);
});

it('draws no foot on a land that is no contact', () => {
  const odd = { number: '3', x: 0, y: 2.6, width: 2, height: 1 };

  expect(footed(button({}, [...lands, odd]))).toEqual(all);

  const thermal = { number: '5', x: 0, y: 0, width: 4, height: 2 };
  const mixed = [thermal, ...lands, odd, { ...odd, width: 0.5 }];

  for (const start of mixed.keys()) {
    const turned = [...mixed.slice(start), ...mixed.slice(0, start)];

    const names = footed(button({}, turned));

    expect(names.toSorted()).toEqual(all);
  }

  expect(footed(button({}, [...lands, { ...odd, width: 1.427 }]))).toEqual([...all, '3']);
  expect(footed(button({}, [...lands, { ...odd, width: 1.43 }]))).toEqual(all);

  const mixedSizes = lands.map((land, i) => ({
    ...land,
    ...(i < 2 ? { width: 4, height: 2.5 } : { width: 3, height: 3 }),
  }));

  expect(footed(button({}, mixedSizes))).toEqual(all);

  for (const number of ['MP', 'SH1', '']) {
    const tab = { ...odd, number };

    expect(footed(button({}, [...lands, tab, { ...tab, y: -2.6 }]))).toEqual(all);
  }

  expect(footed(button({}, [...lands, { ...size, number: '', x: -3.4, y: 0 }]))).toEqual(all);
});

const pair = (number: string) => [
  { number: '1', x: -3.4, y: 0, ...size },
  { number, x: 3.4, y: 0, ...size },
];

it('needs a second named contact to know the land of a lead', () => {
  expect(footed(button({}, pair('2')))).toEqual(['1', '2']);
  expect(footed(button({}, pair('')))).toEqual([]);
});

it('leaves the leads of a case that its own drawing explains as they are', () => {
  const wide = lands.map((land, index) => ({ ...land, width: 1.4 + index / 10 }));

  expect(footed(button({}, wide))).toEqual([]);
  expect(footed(button({}, wide, { evidence: 'tactile-frame', axis: 0 }))).toEqual(all);
});

it('leaves by the wall that most of the land lies past', () => {
  const corner = { number: '1', x: 2.3, y: 2, width: 3, height: 1 };
  const joints = estimatedJoints(button({}, [corner, { ...corner, number: '2', x: -2.3, y: -2 }]));

  expect(joints.map((joint) => Math.sin(joint.angle))).toEqual([1, -1]);
});

it('finds the walls of a case that stands off the center of its part', () => {
  const shift = { offsetX: 1.5, offset: -2 };

  const level = [
    { number: '1', x: -1.9, y: -2, ...size },
    { number: '2', x: 4.9, y: -2, ...size },
  ];

  const upright = [
    { number: '1', x: 1.5, y: -5.4, width: 1, height: 1.4 },
    { number: '2', x: 1.5, y: 1.4, width: 1, height: 1.4 },
  ];

  const across = estimatedJoints(button({}, level, shift));
  const along = estimatedJoints(button({}, upright, { ...shift, width: 4, height: 6 }));

  expect(across.map((joint) => joint.x)).toEqual([28.5, 34.5]);
  expect(along.map((joint) => joint.y)).toEqual([25, 31]);
});

it('draws no foot for a shape that shows its own contacts', () => {
  for (const kind of ['socket', 'header', 'plug', 'module', 'crystal']) {
    expect(footed(button({}, lands, { kind, type: 'socket' }))).toEqual([]);
  }
});

it('takes S1 of a switch for a contact', () => {
  const pushed = [
    { number: 'S1', x: -3.4, y: 0, ...size },
    { number: 'S2', x: 3.4, y: 0, ...size },
  ];

  expect(footed(button({}, pushed))).toEqual(['S1', 'S2']);
  expect(footed(button({}, pushed, { type: 'socket' }))).toEqual([]);
});

it('draws a foot only where a land runs far enough out from a wall that stands', () => {
  const row = (x: number, y = 0) =>
    footed(
      button({}, [
        { number: '1', ...size, x: -x, y },
        { number: '2', ...size, x, y },
      ]),
    );

  expect(row(2.49)).toEqual([]);
  expect(row(2.51)).toEqual(['1', '2']);
  // Most of this land lies past a corner of the case, so the foot would start beside it.
  expect(row(3.4, 2.3)).toEqual([]);

  const openings = [{ x: -3, y: -2, width: 1, height: 4 }];

  // A notch keeps the contact free, but the lead still comes from the wall around it.
  expect(footed(button({}, lands, { openings }))).toEqual(all);
  expect(footed(button({}, lands, { evidence: 'case-fab-round' }))).toEqual([]);
});

it('gives both contacts of a key socket a foot, though their lands differ', () => {
  const unequal = [
    { number: '1', x: -7.36, y: 0, width: 2.55, height: 2.5 },
    { number: '2', x: 6.09, y: 0, width: 2.1, height: 2.2 },
  ];

  const frame = { type: 'socket', width: 10.9, height: 5.9 };

  expect(footed(button({}, unequal, { ...frame, evidence: 'standard-holes' }))).toEqual(['1', '2']);
  expect(footed(button({}, unequal, frame))).toEqual([]);
});

const answered = (kind: string, fit = {}, pads = lands) =>
  footed(fitted({}, pads, { kind, corrected: true, width: 6, height: 4, ...fit }));

it('trusts the kind from the user more than the kind from the AI', () => {
  const unequal = [
    { number: '1', x: -7.36, y: 0, width: 2.55, height: 2.5 },
    { number: '2', x: 6.09, y: 0, width: 2.1, height: 2.2 },
  ];

  const frame = { width: 10.9, height: 5.9 };

  expect(answered('socket', frame, unequal)).toEqual(['1', '2']);
  const guess = { ...frame, confidence: 0.6 };

  expect(answered('socket', guess, unequal)).toEqual([]);
  expect(answered('socket', { ...guess, kindSeen: true }, unequal)).toEqual(['1', '2']);
});

it('draws the feet of a part that the user named, but none where the kind has no leads', () => {
  for (const kind of ['socket', 'plug', 'switch', 'array']) {
    expect(answered(kind)).toEqual(all);
  }

  expect(answered('neutral', { type: 'other' })).toEqual(all);
  expect(answered('sensor')).toEqual([]);
  expect(answered('module')).toEqual([]);

  const four = [
    { number: '1', x: -3.4, y: -1, ...size },
    { number: '2', x: 3.4, y: -1, ...size },
    { number: '3', x: -3.4, y: 1, ...size },
    { number: '4', x: 3.4, y: 1, ...size },
  ];

  expect(answered('led', {}, four)).toEqual(['1', '2', '3', '4']);

  const holed = [...four, { number: '', x: 0, y: 0, width: 1.6, height: 1.6, drill: 1 }];

  expect(answered('through', { type: 'socket', evidence: 'drilled-fab' }, holed)).toEqual([
    '1',
    '2',
    '3',
    '4',
  ]);
});

it('draws the feet of a named part by the names of its lands, whatever their sizes', () => {
  const uneven = [
    { number: '1', x: 0, y: -2.4, width: 1, height: 1 },
    { number: '2', x: 0, y: 2.4, width: 1.4, height: 1 },
  ];

  const tabbed = [
    { number: '1', x: -3.4, y: 0, ...size },
    { number: '2', x: 3.4, y: 0, ...size },
    { number: 'MP1', x: 0, y: 2.2, ...size },
  ];

  expect(answered('socket', {}, uneven)).toEqual(['1', '2']);
  expect(answered('plug', {}, tabbed)).toEqual(['1', '2']);

  const led = fitted({}, tabbed, { kind: 'led', corrected: true, width: 6, height: 4 });
  const capped = estimatedJoints(led).filter(({ profile }) => profile === 'termination');

  expect(capped.map(({ pad }) => pad.number)).toEqual(expect.arrayContaining(['1', '2']));
});

it('keeps the feet of a capacitor that the user resized, if its name states leads', () => {
  const pads = [
    { number: '1', x: -3.4, y: 0, ...size },
    { number: '2', x: 3.4, y: 0, ...size },
  ];

  const resized = (value: string) => {
    const fit = { kind: 'capacitor', corrected: true, width: 6, height: 3.2 } as const;

    return footed(fitted({ reference: 'C1', value }, pads, fit));
  };

  expect(resized('10u tantalum')).toEqual(['1', '2']);
  expect(resized('10u')).toEqual([]);
});
