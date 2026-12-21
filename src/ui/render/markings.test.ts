import { expect, it } from '@effect/vitest';

import boost from '../../../boards/ap3012k/board.json';
import { markedBoard, estimatedMark, printKey } from './markings.ts';

it('estimates package lettering from values and preserves observed markings', () => {
  const board = markedBoard(boost, false);
  const text = (ref: string) => board.markings.find((m) => m.reference === ref)?.text;
  expect(text('Q1')).toBe('SS');
  expect(text('D2')).toBe('CE');
  expect(text('U5')).toBe('AP3012');
  expect(text('R1')).toBe('104');
  expect(text('R2')).toBe('333');
  expect(text('R3')).toBe('472');
  expect(text('R4')).toBe('222');
  expect(text('C1')).toBeUndefined();
  expect(text('L1')).toBeUndefined();
  const observed = { reference: 'R1', text: '01C', angle: 90 };
  const printed = markedBoard({ ...boost, markings: [observed] }, false);
  expect(printed.markings.filter((m) => m.reference === 'R1')).toEqual([observed]);
});

it('shares print textures for the same local orientation and skips inexact resistor codes', () => {
  const part = boost.parts.find((p) => p.reference === 'R1');

  if (!part) {
    throw new Error('Missing resistor');
  }

  const rotated = { ...part, angle: 90, value: '2K2' };
  const flat = { ...part, angle: 0, value: '2.2k' };

  for (const back of [false, true]) {
    const first = estimatedMark(rotated, back);
    const second = estimatedMark(flat, back);
    expect(first?.text).toBe('222');
    expect(printKey(rotated, first, back)).toBe(printKey(flat, second, back));
  }

  for (const value of ['2.21k', '100k?', 'DNP', '1.2k3']) {
    expect(estimatedMark({ ...part, value }, false)).toBeUndefined();
  }
});

it('matches diode package variants independently of library and reference', () => {
  const diode = boost.parts.find((p) => p.reference === 'D2');

  if (!diode) {
    throw new Error('Missing diode');
  }

  for (const name of ['Diode_SMD:D_SOD-323F', 'SOD323F', 'D_SOD-323']) {
    const part = { ...diode, reference: 'D42', package: name };
    expect(estimatedMark(part, false)?.text).toBe('CE');
  }
});
