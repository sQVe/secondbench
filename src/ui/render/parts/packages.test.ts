import { describe, expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import second from '../../../../boards/bme280/board.json';
import secondExamples from '../../../../boards/bme280/examples.json';
import breakout from '../../../../boards/bmv080/board.json';
import first from '../../../../boards/gm702b/board.json';
import { boardFace, boardSchema } from '../../../core/board.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { terminalMeshes, solderMeshes } from '../solder/solder.ts';
import { packageBody } from './packages.ts';

describe('Shared board pipeline', () => {
  it('decodes both packs and keeps matching end caps while adapting solder to different pad sizes', () => {
    const boards = [first, second].map((data) => Schema.decodeSync(boardSchema)(data));

    const packages = boards.map((board) =>
      board.parts.find((part) => part.package.includes('C_0603')),
    );

    const [left, right] = packages;

    if (!left || !right) {
      throw new Error('Missing reference capacitor');
    }

    expect(packageBody(left)).toEqual(packageBody(right));
    expect(estimatedJoints(left)).toHaveLength(2);
    expect(estimatedJoints(right)).toHaveLength(2);

    const shapes = [left, right].map((part) => {
      const [capacitor] = terminalMeshes({ ...first, parts: [part] });

      return capacitor?.geometry.getAttribute('position').array;
    });

    expect(shapes[0]).toBeDefined();
    expect(shapes[0]).toEqual(shapes[1]);

    const pools = [left, right].map(
      (part) =>
        solderMeshes({ ...first, parts: [part] })[0]?.geometry.getAttribute('position').array,
    );

    expect(pools[0]).not.toEqual(pools[1]);
  });

  it('keeps the second board’s contact identities and shields the leadless sensor', () => {
    expect(pick(second, secondExamples.ring)?.pad?.id).toBe(secondExamples.ring.padId);
    expect(pick(second, secondExamples.resistor)?.pad?.id).toBe(secondExamples.resistor.padId);

    expect(pick(second, secondExamples.sensor)?.part?.reference).toBe(
      secondExamples.sensor.reference,
    );

    expect(pick(second, secondExamples.sensor)?.pad).toBeNull();
  });

  it('generates connector leads on both sides and leaves retaining tabs separate', () => {
    const sockets = first.parts.filter((part) => packageBody(part)?.kind === 'socket');
    expect(sockets).toHaveLength(2);

    for (const part of sockets) {
      const joints = estimatedJoints(part);
      expect(joints).toHaveLength(4);

      for (const joint of joints) {
        const distance = joint.contactLength / 2;

        const point = {
          x: joint.x + Math.cos(joint.angle) * distance,
          y: joint.y + Math.sin(joint.angle) * distance,
        };

        expect(pick(first, point)?.pad?.id).toBe(joint.pad.id);
      }
    }
  });

  it('excludes board cutouts and does not invent an unknown package', () => {
    const ring = [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
      { x: 1, y: 2 },
    ];

    const board = { ...second, outline: [...second.outline, ring] };
    expect(pick(board, { x: 1.5, y: 1.5 })).toBeNull();
    const part = second.parts[0];

    if (!part) {
      throw new Error('Missing footprint');
    }

    expect(packageBody({ ...part, package: 'unknown' })).toBeNull();
  });
});

it('renders and picks real rear components while preserving plated contacts on both faces', () => {
  const front = Schema.decodeSync(boardSchema)(breakout);
  const rear = boardFace(front, true);
  const socket = rear.parts.find((part) => part.reference === 'J1');
  const capacitor = rear.parts.find((part) => part.reference === 'C5');
  const header = front.parts.find((part) => part.reference === 'J2');

  if (!socket || !capacitor || !header) {
    throw new Error('Missing fixture parts');
  }

  expect(estimatedJoints(socket)).toHaveLength(4);
  expect(estimatedJoints(capacitor)).toHaveLength(2);

  for (const part of [socket, capacitor]) {
    for (const { pad } of estimatedJoints(part)) {
      expect(pick(rear, pad)?.pad?.id).toBe(pad.id);
      expect(pick(front, pad)?.pad?.id).not.toBe(pad.id);
    }
  }

  for (const pad of header.pads) {
    const ring = { x: pad.x + pad.drill / 2 + 0.1, y: pad.y };
    expect(pick(front, ring)?.pad?.id).toBe(pad.id);
    expect(pick(rear, ring)?.pad?.id).toBe(pad.id);
  }
});

it('uses both local offsets to shield a rotated estimated body and leaves boardview accessible', () => {
  const part = second.parts[0];
  const pad = part?.pads[0];

  if (!part || !pad) {
    throw new Error('Missing contact');
  }

  const fitted = {
    ...part,
    package: 'unknown',
    angle: 90,
    x: pad.x - 2,
    y: pad.y + 3,
    fit: { kind: 'neutral', evidence: 'fabrication', offsetX: 3, offset: 2, width: 1, height: 1 },
  };

  const board = { ...second, parts: [fitted] };

  expect(pick(board, pad)?.part).toBe(fitted);
  expect(pick(board, pad)?.pad).toBeNull();
  expect(pick(board, pad, true)?.pad?.id).toBe(pad.id);
  expect(packageBody({ ...fitted, mounted: false })).toBeNull();
});

it('preserves measured row direction and fine lead style for a named package', () => {
  const part = second.parts[0];

  if (!part) {
    throw new Error('Missing fixture');
  }

  const fit = {
    kind: 'chip',
    evidence: 'opposing-rows',
    axis: 1,
    offsetX: 0,
    offset: 0,
    width: 3,
    height: 3,
  };

  const layout = {
    fabrication: [],
    courtyard: [],
    dnp: false,
    excludedFromBom: false,
    role: 'unknown',
  };

  const fitted = { ...part, package: 'TSSOP-8_3x3mm_P0.65mm', layout, fit };
  expect(packageBody(fitted)).toMatchObject({ axis: 1, lead: 'fine', evidence: 'opposing-rows' });
  const shifted = { ...fit, kind: 'neutral', offsetX: 1, offset: -2 };
  expect(packageBody({ ...fitted, fit: shifted })).toMatchObject({ offsetX: 1, offset: -2 });

  const courtyard = [
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  ];

  expect(packageBody({ ...fitted, layout: { ...layout, courtyard } })).toBeNull();
  const corrected = { ...fit, corrected: true as const };
  const answered = { ...fitted, layout: { ...layout, courtyard }, fit: corrected };
  expect(packageBody(answered)).toMatchObject({ width: 3, height: 3 });
  expect(packageBody({ ...answered, mounted: false })).toBeNull();
});
