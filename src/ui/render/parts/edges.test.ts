import { expect, it } from '@effect/vitest';

import type { Part } from '../../../core/board.ts';
import { bench, fitted, onBoard } from '../fixtures/bench.ts';
import { probed } from '../fixtures/probed.ts';

const read = (part: Part, spots: readonly { x: number; y: number }[], back = false) => {
  const points = spots.map((spot) => onBoard(part, spot));

  return probed(bench([part], back), back, points);
};

const array = (fit: Partial<NonNullable<Part['fit']>>, lands: Parameters<typeof fitted>[1]) => {
  const size = { kind: 'array', evidence: 'fabrication', pitch: 0.8 };

  return (angle: number) => fitted({ reference: 'RN1', angle }, lands, { ...size, ...fit });
};

it('reads the contact of each metal end of an array and none on its core', () => {
  const land = { width: 0.76, height: 0.43 };

  const beside = array({ width: 1.6, height: 1.6 }, [
    { ...land, number: '1', x: -0.76, y: -0.4 },
    { ...land, number: '2', x: -0.76, y: 0.4 },
    { ...land, number: '3', x: 0.76, y: 0.4 },
  ]);

  const above = array({ width: 1.6, height: 1.6, axis: 1 }, [
    { number: '1', x: -0.4, y: -0.76, width: 0.43, height: 0.76 },
    { number: '2', x: 0.4, y: 0.76, width: 0.43, height: 0.76 },
  ]);

  for (const angle of [0, 90, 215]) {
    for (const back of [false, true]) {
      const across = [
        { x: -0.72, y: -0.4 },
        { x: -0.72, y: 0.4 },
        { x: 0.72, y: 0.4 },
        { x: 0, y: 0.4 },
      ];

      const along = [
        { x: -0.4, y: -0.72 },
        { x: 0.4, y: 0.72 },
        { x: 0.4, y: 0 },
      ];

      expect(read(beside(angle), across, back)).toEqual(['RN1.0', 'RN1.1', 'RN1.2', null]);
      expect(read(above(angle), along, back)).toEqual(['RN1.0', 'RN1.1', null]);
    }
  }
});

const lands = [
  { number: '1', x: -8.2, y: -2.54, width: 2.4 },
  { number: '1', x: -7.62, y: -2.54, drill: 1 },
  { number: '2', x: 8.2, y: 2.54, width: 2.4 },
  { number: '', x: -8.2, y: 2.54, width: 2.4 },
  { number: '3', x: 0, y: 0, width: 2.4 },
];

const flat = { kind: 'through', evidence: 'drilled-fab', width: 17.8, height: 21 };

it('reads the contacts in the rim of a module, but not its holes, its middle or a nameless land', () => {
  const spots = [
    { x: -8.5, y: -2.54 },
    { x: -7.62, y: -2.54 },
    { x: 8, y: 2.54 },
    { x: -8.5, y: 2.54 },
    { x: 0, y: 0 },
  ];

  for (const angle of [0, 90, 215]) {
    for (const back of [false, true]) {
      const part = fitted({ reference: 'U1', angle }, lands, { ...flat, type: 'module' });

      expect(read(part, spots, back)).toEqual(['U1.0', null, 'U1.2', null, null]);
    }
  }
});

it('hides the same lands under a part that is no module', () => {
  const spots = [{ x: -8.5, y: -2.54 }];
  const socket = fitted({ reference: 'U1' }, lands, { ...flat, type: 'socket' });

  expect(read(socket, spots)).toEqual([null]);
});

it('hides a land that ends within the wall of a module', () => {
  const inner = [{ number: '1', x: -7.6, y: 0, width: 2.4 }, ...lands.slice(1, 2)];
  const part = fitted({ reference: 'U1' }, inner, { ...flat, type: 'module' });

  expect(read(part, [{ x: -8.5, y: 0 }])).toEqual([null]);
});

it('follows the outline of round lands, so that neighbours never cover each other', () => {
  const sides = 32;

  const part = fitted(
    { reference: 'U1' },
    [
      { number: '1', x: 5.4, y: 0 },
      { number: '2', x: 4.8, y: 1.95 },
    ],
    { ...flat, width: 10, height: 10, type: 'module' },
  );

  for (const pad of part.pads) {
    const ring = Array.from({ length: sides }, (_, side) => {
      const angle = (side / sides) * Math.PI * 2;

      return { x: pad.x + Math.cos(angle), y: pad.y + Math.sin(angle) };
    });

    Object.assign(pad, { outline: [ring] });
  }

  const spots = [
    { x: 4.8, y: 0.99 },
    { x: 4.8, y: 0.3 },
    { x: 4.45, y: 0.9 },
  ];

  expect(read(part, spots)).toEqual(['U1.1', 'U1.0', null]);
});

const holed = (x: number) => {
  const [surface, drilled] = lands;
  const both = surface && drilled ? [surface, { ...drilled, x }] : [];

  return fitted({ reference: 'U1' }, both, { ...flat, type: 'module' });
};

it('ends a rim before a hole that crosses its border', () => {
  const spots = [-8.75, -8.6, -7.3].map((x) => ({ x, y: -2.54 }));

  expect(read(holed(-8.6), spots)).toEqual([null, null, null]);
  expect(read(holed(-7.1), spots)).toEqual(['U1.0', 'U1.0', null]);
});

it('reads the metal of a part that hangs over the edge of the board', () => {
  const land = { width: 0.76, height: 0.43 };
  const size = { kind: 'array', evidence: 'fabrication', width: 1.6, height: 1.6, pitch: 0.8 };
  const ends = [{ ...land, number: '1', x: -0.76, y: 0 }];

  expect(read(fitted({ reference: 'RN1', x: 0.5 }, ends, size), [{ x: -0.72, y: 0 }])).toEqual([
    'RN1.0',
  ]);
});

it('hides the lands beneath an LED only if it has more than two contacts', () => {
  const corners = [-0.65, 0.65].flatMap((x) =>
    [-0.55, 0.55].map((y) => ({ number: `${x}/${y}`, x, y, width: 0.8, height: 0.7 })),
  );

  const size = { kind: 'led', evidence: 'fabrication', width: 2, height: 2 };
  const spots = [{ x: -0.65, y: -0.55 }];

  expect(read(fitted({ reference: 'D1' }, corners, size), spots)).toEqual([null]);

  const pair = [
    { number: '1', x: -1, y: 0, width: 0.8, height: 1 },
    { number: '2', x: 1, y: 0, width: 0.8, height: 1 },
    { number: '', x: 0, y: 3, width: 0.8, height: 1 },
  ];

  const ends = fitted({ reference: 'D1' }, pair, { ...size, height: 1 });

  expect(read(ends, [{ x: -0.9, y: 0 }])).toEqual(['D1.0']);
});
