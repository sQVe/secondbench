import { expect, it } from '@effect/vitest';

import board from '../../boards/ap3012k/board.json';
import { partKind } from './partKind.ts';

const kinds = [...board.parts, ...board.back.parts].map(
  (part) => [part.reference, partKind(part).name] as const,
);

it('explains every part of the board that has repairs', () => {
  expect(Object.fromEntries(kinds)).toEqual({
    C1: 'capacitor',
    C2: 'capacitor',
    D1: 'LED',
    D2: 'diode',
    FID1: 'alignment mark',
    FID2: 'alignment mark',
    FID3: 'alignment mark',
    FID4: 'alignment mark',
    J1: 'connector',
    J2: 'connector',
    J3: 'connector',
    JP1: 'solder bridge',
    JP2: 'solder bridge',
    JP3: 'solder bridge',
    JP4: 'solder bridge',
    L1: 'coil',
    Q1: 'transistor',
    Q2: 'transistor',
    R1: 'resistor',
    R2: 'resistor',
    R3: 'resistor',
    R4: 'resistor',
    R5: 'resistor',
    R6: 'resistor',
    R7: 'resistor',
    R8: 'resistor',
    ST1: 'mounting hole',
    ST2: 'mounting hole',
    ST3: 'mounting hole',
    ST4: 'mounting hole',
    TP1: 'test point',
    TP2: 'test point',
    U5: 'step-up converter chip',
  });
});

it('says so when it does not know a part', () => {
  const [part] = board.parts;

  if (!part) {
    throw new Error('Missing fixture');
  }

  const { layout: _layout, fit: _fit, ...bare } = part;

  expect(partKind({ ...bare, reference: 'ZZ1', value: '' }).purpose).toMatch(/does not know/u);
});
