import { Effect } from 'effect';
import { expect, test } from 'vitest';

import { parseCircuit } from '../../src/core/circuit.ts';
import { buildDeck } from './deck.ts';

const everyElement = Effect.runSync(
  parseCircuit({
    title: 'every_element',
    elements: [
      { _tag: 'voltageSource', name: 'supply', positive: 'input', negative: 'ground', volts: 12 },
      {
        _tag: 'buckOutput',
        name: 'buck',
        output: 'switch_node',
        setpointVolts: 3.3,
        currentLimitAmps: 3,
        regulationSiemens: 100,
      },
      {
        _tag: 'inductor',
        name: 'coil',
        positive: 'switch_node',
        negative: 'rail',
        henries: 2.2e-6,
      },
      { _tag: 'capacitor', name: 'bulk', positive: 'rail', negative: 'ground', farads: 22e-6 },
      { _tag: 'resistor', name: 'load', positive: 'rail', negative: 'ground', ohms: 0.05 },
    ],
  }),
);

test('buildDeck prefixes every name, maps ground to node 0 and formats each number', () => {
  const lines = buildDeck(everyElement).split('\n');

  expect(lines).toEqual([
    'secondbench every_element',
    'v_supply n_input 0 dc 1.2e+1',
    'v_buck__setpoint n_buck__setpoint 0 dc 3.3e+0',
    'b_buck__limit n_buck__setpoint n_switch_node i={3e+0*tanh(1e+2*v(n_buck__setpoint,n_switch_node)/3e+0)}',
    'l_coil n_switch_node n_rail 2.2e-6',
    'c_bulk n_rail 0 2.2e-5',
    'r_load n_rail 0 5e-2',
    '.end',
    '',
  ]);
});
