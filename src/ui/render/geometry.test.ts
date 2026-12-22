import { describe, expect, it } from '@effect/vitest';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { drills, onTip, pick, unproject, zoom } from './geometry.ts';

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
