import { Effect } from 'effect';

import { parseCircuit } from '../src/core/circuit.ts';
import type { Circuit } from '../src/core/circuit.ts';

type Provenance = 'datasheet' | 'ibis' | 'measured' | 'estimated' | 'vendor-reference';

interface ModelValue {
  readonly value: number;
  readonly provenance: Provenance;
  readonly basis: string;
}

export interface BuckStageState {
  readonly loadOhms: number;
  readonly supplyVolts: number | undefined;
}

// A synthetic 3.3 V buck stage from a 12 V input, used by the engine tests, the behavior signatures
// and the latency bench. No datasheet or board backs it yet, so every value is `estimated`.
export const buckStageValues = {
  supplyVolts: { value: 12, provenance: 'estimated', basis: 'A common board input rail.' },
  inputBulkFarads: { value: 22e-6, provenance: 'estimated', basis: 'A typical input MLCC bank.' },
  setpointVolts: { value: 3.3, provenance: 'estimated', basis: 'A common logic rail.' },
  currentLimitAmps: {
    value: 3,
    provenance: 'estimated',
    basis: 'The output current limit of a 3 A buck class.',
  },
  regulationSiemens: {
    value: 100,
    provenance: 'estimated',
    basis: 'A droop of 10 mV per amp, inside the load regulation of a small buck.',
  },
  undervoltageLockoutVolts: {
    value: 4,
    provenance: 'estimated',
    basis: 'Inside the 3.5 to 4.5 V lockout range of bucks rated for a 12 V input.',
  },
  efficiency: {
    value: 0.9,
    provenance: 'estimated',
    basis: 'A typical efficiency from 12 V to 3.3 V at 1 A.',
  },
  quiescentOhms: {
    value: 100e3,
    provenance: 'estimated',
    basis: 'About 120 µA at 12 V, the quiescent draw of a small buck controller.',
  },
  coilHenries: { value: 2.2e-6, provenance: 'estimated', basis: 'A typical 3 A buck inductor.' },
  coilOhms: {
    value: 0.02,
    provenance: 'estimated',
    basis: 'The DC resistance of a 2.2 µH power inductor.',
  },
  outputBulkFarads: { value: 22e-6, provenance: 'estimated', basis: 'A typical output MLCC.' },
  decouplingFarads: { value: 100e-9, provenance: 'estimated', basis: 'A typical decoupling MLCC.' },
  loadOhms: { value: 3.3, provenance: 'estimated', basis: 'A 1 A load on the 3.3 V rail.' },
  shortedLoadOhms: {
    value: 0.05,
    provenance: 'estimated',
    basis:
      'A shorted MLCC or IC, far below the rated load and enough to hold the converter in current limit.',
  },
  softShortOhms: {
    value: 2,
    provenance: 'estimated',
    basis: 'A leaky part that draws more than the rated load but less than the current limit.',
  },
} as const satisfies Record<string, ModelValue>;

const value = (name: keyof typeof buckStageValues): number => buckStageValues[name].value;

export const healthyState: BuckStageState = {
  loadOhms: value('loadOhms'),
  supplyVolts: value('supplyVolts'),
};

const supplyElements = (supplyVolts: number | undefined) =>
  supplyVolts === undefined
    ? []
    : [
        {
          _tag: 'voltageSource',
          name: 'supply',
          positive: 'input',
          negative: 'ground',
          volts: supplyVolts,
        },
      ];

export const buckStageCircuit = (state: BuckStageState): Circuit =>
  Effect.runSync(
    parseCircuit({
      title: 'buck_stage',
      elements: [
        ...supplyElements(state.supplyVolts),
        {
          _tag: 'capacitor',
          name: 'input_bulk',
          positive: 'input',
          negative: 'ground',
          farads: value('inputBulkFarads'),
        },
        {
          _tag: 'buckOutput',
          name: 'buck',
          input: 'input',
          ground: 'ground',
          output: 'switch_node',
          setpointVolts: value('setpointVolts'),
          currentLimitAmps: value('currentLimitAmps'),
          regulationSiemens: value('regulationSiemens'),
          undervoltageLockoutVolts: value('undervoltageLockoutVolts'),
          efficiency: value('efficiency'),
          quiescentOhms: value('quiescentOhms'),
        },
        {
          _tag: 'inductor',
          name: 'coil',
          positive: 'switch_node',
          negative: 'rail',
          henries: value('coilHenries'),
        },
        {
          _tag: 'resistor',
          name: 'coil_resistance',
          positive: 'rail',
          negative: 'rail_sense',
          ohms: value('coilOhms'),
        },
        {
          _tag: 'capacitor',
          name: 'output_bulk',
          positive: 'rail_sense',
          negative: 'ground',
          farads: value('outputBulkFarads'),
        },
        {
          _tag: 'capacitor',
          name: 'decoupling',
          positive: 'rail_sense',
          negative: 'ground',
          farads: value('decouplingFarads'),
        },
        {
          _tag: 'resistor',
          name: 'load',
          positive: 'rail_sense',
          negative: 'ground',
          ohms: state.loadOhms,
        },
      ],
    }),
  );

export const buckStage = buckStageCircuit(healthyState);

const setpointTolerance = 0.01;

export const isNearSetpoint = (volts: number | undefined): boolean => {
  const setpointVolts = value('setpointVolts');

  return volts !== undefined && Math.abs(volts - setpointVolts) / setpointVolts < setpointTolerance;
};
