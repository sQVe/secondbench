import { expect, it } from '@effect/vitest';

import boost from '../../../../boards/ap3012k/board.json';
import { components } from './assembly.ts';
import { resolvePlacement, estimatedMark, printKey } from './markings.ts';
import { stepMeshes } from './step.ts';

it('estimates package lettering from values and preserves observed markings', () => {
  const board = { ...boost };

  const text = (ref: string) => {
    const part = board.parts.find((candidate) => candidate.reference === ref);

    return part && resolvePlacement(board, part, false).marking?.text;
  };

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
  const printed = { ...boost, markings: [observed] };
  const resistors = printed.parts.filter((part) => part.reference === 'R1');

  expect(resistors.map((part) => resolvePlacement(printed, part, false).marking)).toEqual([
    observed,
  ]);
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

it('separates different resistor codes on repeated references in both render paths', () => {
  const parts = structuredClone(
    boost.parts.filter((part) => ['R1', 'R2'].includes(part.reference)),
  );

  for (const part of parts) {
    part.reference = 'R?';
  }

  const layout = { ...boost, parts, markings: [] };
  const models = stepMeshes(layout, false);
  expect(models.map((mesh) => mesh.count)).toEqual([1, 1]);
  const stripped = structuredClone(layout);

  for (const part of stripped.parts) {
    part.models = [];
  }

  const bodies = components(stripped, false);
  expect(bodies.map((mesh) => mesh.count)).toEqual([1, 1]);
});

it('uses a legible device identifier and the measured first corner without inventing a lot code', () => {
  const example = boost.parts.find((p) => p.reference === 'U5');

  if (!example) {
    throw new Error('Missing fixture');
  }

  const fit = {
    kind: 'leadless',
    evidence: 'fabrication',
    width: 5,
    height: 5,
    offsetX: 0,
    offset: 0,
  };

  const pads = structuredClone(example.pads);

  for (const [i, pad] of pads.entries()) {
    pad.number = String(i + 1);
    pad.x = i < 2 ? -2 : 2;
    pad.y = i % 2 ? 1.5 : -1.5;
  }

  const part = {
    mounted: true,
    package: 'Vendor:QFN-24',
    reference: 'IC3',
    value: 'ABC1234XYZ-M(QFN24)',
    pads,
    models: [],
    x: 0,
    y: 0,
    angle: 0,
    fit,
  };

  for (const back of [false, true]) {
    const mark = estimatedMark(part, back);
    expect(mark?.text).toBe('ABC1234XYZ');
    expect(mark?.pinOne).toBe('dot');
    expect(resolvePlacement(boost, part, back).ink).toBe('estimated');
    const mirror = structuredClone(part);

    for (const p of mirror.pads) {
      p.x *= -1;
    }

    expect(printKey(part, mark, back)).not.toBe(
      printKey(mirror, estimatedMark(mirror, back), back),
    );
  }

  for (const value of [
    'ABC123/DEF456',
    'QFN24',
    'DNP',
    'Unknown',
    'ABC123?',
    'RGB',
    '20 MHz',
    'VOLTAGE1234567890123456789',
  ]) {
    expect(estimatedMark({ ...part, value }, false)).toBeUndefined();
  }

  const shared = structuredClone(part);

  for (const p of shared.pads) {
    p.number = '1';
  }

  expect(estimatedMark(shared, false)?.pinOne).toBeUndefined();
  expect(estimatedMark({ ...part, fit: { ...fit, width: 1.5 } }, false)).toBeUndefined();
});

it('keeps resistor tolerance and package suffixes out of a printed code', () => {
  const resistor = boost.parts.find((p) => p.reference === 'R1');

  if (!resistor) {
    throw new Error('Missing resistor');
  }

  for (const value of ['10K/R0603', '10k 1%', '10k/0.1%/R0603']) {
    expect(estimatedMark({ ...resistor, value }, false)?.text).toBe('103');
  }

  for (const value of ['10K/4k7', '10k THERM', '10k or 47k', 'DNP/R0603', '4.99K 1%']) {
    expect(estimatedMark({ ...resistor, value }, false)).toBeUndefined();
  }
});

it('reads every resistor value exactly as its digits state it', () => {
  const part = boost.parts.find((p) => p.reference === 'R1');

  if (!part) {
    throw new Error('Missing resistor');
  }

  for (const [value, text] of [
    ['4.1M', '415'],
    ['4M1', '415'],
    ['8.2M', '825'],
    ['0.56k', '561'],
    ['010', '100'],
    ['1M', '105'],
    ['99000M', '999'],
    ['0R', '000'],
    ['0.00', '000'],
    ['4.7', undefined],
    ['100000M', undefined],
    ['4.12k', undefined],
  ] as const) {
    expect(estimatedMark({ ...part, value }, false)?.text, value).toBe(text);
  }
});
