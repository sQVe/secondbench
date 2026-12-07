import { expect, test } from 'vitest';

import type { Solution } from './simulation.ts';
import { readVoltmeter } from './voltmeter.ts';

const solution: Solution = {
  nodeVolts: new Map([
    ['ground', 0],
    ['rail', 3.27],
    ['input', 12],
  ]),
  notes: [],
};

test.each([
  ['the rail against ground', { red: 'rail', black: 'ground' }, 3.27],
  ['ground against the rail', { red: 'ground', black: 'rail' }, -3.27],
  ['the input against the rail', { red: 'input', black: 'rail' }, 12 - 3.27],
  ['a lead on a node the circuit lacks', { red: 'missing', black: 'ground' }, undefined],
])('readVoltmeter reads %s', (_, leads, volts) => {
  expect(readVoltmeter(solution, leads)).toBe(volts);
});
