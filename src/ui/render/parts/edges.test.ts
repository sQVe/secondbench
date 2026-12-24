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
