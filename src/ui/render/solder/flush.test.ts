import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import type { Part } from '../../../core/board.ts';
import { bench, fitted } from '../fixtures/bench.ts';
import { probed } from '../fixtures/probed.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { hitContact, populate } from '../surface.ts';

const land = { width: 0.6, height: 0.3 };

const rows = [
  { number: '1', x: -1.5, y: -0.5, ...land },
  { number: '2', x: -1.5, y: 0.5, ...land },
  { number: '3', x: 1.5, y: 0.5, ...land },
  { number: '4', x: 1.5, y: -0.5, ...land },
];

const size = { kind: 'leadless', evidence: 'fabrication', width: 3, height: 3 };

const chip = (pads = rows, fit = {}, part: Partial<Part> = {}) =>
  fitted({ reference: 'U1', ...part }, pads, { ...size, ...fit });

const flush = (part: Part) =>
  estimatedJoints(part)
    .filter((joint) => joint.profile === 'flush')
    .map((joint) => joint.pad.number);

it('shows a contact in the wall over each land that meets it', () => {
  const joints = estimatedJoints(chip());

  expect(flush(chip())).toEqual(['1', '2', '3', '4']);
  expect(joints.map((joint) => Math.round(Math.cos(joint.angle)))).toEqual([-1, -1, 1, 1]);
});

it('shows nothing in the wall over a land that ends beneath the case or only holds the part', () => {
  const inside = { number: '5', x: 0, y: 0, width: 1.6, height: 1.6 };
  const short = { number: '6', x: 0, y: 1.2, width: 0.3, height: 0.4 };
  const tab = { number: 'MP', x: 0, y: -1.5, ...land };
  const bare = { number: '', x: 0, y: 1.5, ...land };

  expect(flush(chip([...rows, inside, short, tab, bare]))).toEqual(['1', '2', '3', '4']);
});

it('keeps a contact within its wall when the land runs out past the corner', () => {
  const [joint] = estimatedJoints(chip([{ number: '1', x: -1.5, y: 1.4, width: 0.8, height: 1 }]));

  expect(joint?.y).toBeGreaterThan(31);
  expect((joint?.y ?? 0) + (joint?.width ?? 0) / 2).toBeCloseTo(31.42);
});

it('shows nothing over a land that starts beyond the wall, and picks the wall it meets', () => {
  const beyond = { number: '1', x: 2.1, y: 0, width: 0.6, height: 0.6 };
  const near = { number: '1', x: 1.36, y: 1.14, width: 0.2, height: 0.6 };
  const [joint] = estimatedJoints(chip([near]));

  expect(flush(chip([beyond]))).toEqual([]);

  for (const x of [1.15, 1.85]) {
    expect(flush(chip([{ ...beyond, x }]))).toEqual(['1']);
  }

  expect(joint?.x).toBeCloseTo(31.5);
});

it('gives a coil on bottom lands wall contacts, but a part of unknown kind none', () => {
  const pair = [
    { number: '1', x: -1.5, y: 0, width: 1, height: 2 },
    { number: '2', x: 1.5, y: 0, width: 1, height: 2 },
  ];

  const coil = chip(pair, { kind: 'inductor', evidence: 'bottom-lands', axis: 0 });

  expect(flush(coil)).toEqual(['1', '2']);
  expect(flush(chip(rows, { kind: 'neutral' }))).toEqual([]);
});

it('leaves a module with known solder lands to the contacts in its own edge', () => {
  const fit = { kind: 'module', evidence: 'castellated-rows' };

  expect(flush(chip(rows, fit))).toEqual(['1', '2', '3', '4']);
  expect(flush(chip(rows, { ...fit, solderIds: ['U1.0'] }))).toEqual([]);
});

const touch = (part: Part, back: boolean) => {
  const board = bench([part], back);
  const scene = back ? { ...board, ...board.back } : board;
  const { group, dispose } = populate(scene, false, []);

  group.updateMatrixWorld(true);

  const ray = new Raycaster(new Vector3(part.x - 3, -(part.y - 0.5), 0.12), new Vector3(1, 0, 0));
  const [hit] = ray.intersectObject(group, true);
  const contact = hit && hitContact(group, hit, board.thickness, false);

  dispose();

  return contact && pick(scene, contact)?.pad?.id;
};

it('answers a probe on the contact as its land and keeps the case above it', () => {
  // The second land ends exactly at the wall.
  for (const x of [-1.5, -1.2]) {
    const part = chip(rows.map((pad) => Object.assign({}, pad, { x: -Math.sign(pad.x) * x })));

    for (const back of [false, true]) {
      expect(touch(part, back)).toBe('U1.0');
    }
  }

  const part = chip();
  const points = [-1.6, -1.4].map((x) => ({ x: part.x + x, y: part.y - 0.5 }));

  for (const back of [false, true]) {
    expect(probed(bench([part], back), back, points)).toEqual(['U1.0', null]);
  }
});
