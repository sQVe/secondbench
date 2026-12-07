import { Effect } from 'effect';

import { parseCircuit } from '../src/core/circuit.ts';

export const buckSetpointVolts = 3.3;

const buckLoadAmps = 1;

export const buckLoadOhms = buckSetpointVolts / buckLoadAmps;

// A synthetic 3.3 V buck stage with a 1 A load, used by the engine tests and the latency bench.
// Every value is `estimated`; no datasheet or board backs it. The 12 V supply is only a probe
// target for now: the buck output does not draw from it yet.
export const buckStage = Effect.runSync(
  parseCircuit({
    title: 'buck_stage',
    elements: [
      { _tag: 'voltageSource', name: 'supply', positive: 'input', negative: 'ground', volts: 12 },
      {
        _tag: 'capacitor',
        name: 'input_bulk',
        positive: 'input',
        negative: 'ground',
        farads: 22e-6,
      },
      {
        _tag: 'buckOutput',
        name: 'buck',
        output: 'switch_node',
        setpointVolts: buckSetpointVolts,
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
      {
        _tag: 'resistor',
        name: 'coil_resistance',
        positive: 'rail',
        negative: 'rail_sense',
        ohms: 0.02,
      },
      {
        _tag: 'capacitor',
        name: 'output_bulk',
        positive: 'rail_sense',
        negative: 'ground',
        farads: 22e-6,
      },
      {
        _tag: 'capacitor',
        name: 'decoupling',
        positive: 'rail_sense',
        negative: 'ground',
        farads: 100e-9,
      },
      {
        _tag: 'resistor',
        name: 'load',
        positive: 'rail_sense',
        negative: 'ground',
        ohms: buckLoadOhms,
      },
    ],
  }),
);
