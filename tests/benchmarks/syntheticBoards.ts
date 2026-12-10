import { Effect } from 'effect';

import { parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import {
  bridgeFrameKind,
  concatBridgeBytes,
  encodeBridgeFrame,
  encodeInt32Payload,
  encodeVectorPayload,
} from '../bridgeFrameEncoding.ts';
import { buckStageValues } from '../buckStage.ts';

type Provenance = 'datasheet' | 'ibis' | 'measured' | 'estimated' | 'vendor-reference';

interface ModelValue {
  readonly value: number;
  readonly provenance: Provenance;
  readonly basis: string;
}

export interface SyntheticBoardSpec {
  readonly railCount: number;
  readonly passivePairsPerRail: number;
  readonly primaryLoadOhms?: number;
}

// Synthetic multi-rail scaling values used only for benchmarks; every value is `estimated`.
const syntheticBoardValues = {
  baseSetpointVolts: {
    value: 1.2,
    provenance: 'estimated',
    basis: 'A common low-voltage logic rail.',
  },
  setpointStepVolts: {
    value: 0.7,
    provenance: 'estimated',
    basis: 'Steps across typical 1.2 V to 3.3 V board rails.',
  },
  filterBaseOhms: {
    value: 1000,
    provenance: 'estimated',
    basis: 'A representative passive RC branch resistance.',
  },
  filterFarads: {
    value: 100e-9,
    provenance: 'estimated',
    basis: 'A typical decoupling MLCC.',
  },
} as const satisfies Record<string, ModelValue>;

const setpointVariants = 4;

export const syntheticBoardInput = (spec: SyntheticBoardSpec): unknown => {
  const primaryLoadOhms = spec.primaryLoadOhms ?? buckStageValues.loadOhms.value;

  const elements: unknown[] = [
    {
      _tag: 'voltageSource',
      name: 'supply',
      positive: 'input',
      negative: 'ground',
      volts: buckStageValues.supplyVolts.value,
    },
    {
      _tag: 'capacitor',
      name: 'input_bulk',
      positive: 'input',
      negative: 'ground',
      farads: buckStageValues.inputBulkFarads.value,
    },
  ];

  for (let rail = 0; rail < spec.railCount; rail += 1) {
    const switchNode = `switch_${rail}`;
    const coilNode = `coil_${rail}`;
    const railNode = `rail_${rail}`;

    const setpointVolts =
      syntheticBoardValues.baseSetpointVolts.value +
      (rail % setpointVariants) * syntheticBoardValues.setpointStepVolts.value;

    const loadOhms = rail === 0 ? primaryLoadOhms : buckStageValues.loadOhms.value;

    elements.push(
      {
        _tag: 'buckOutput',
        name: `buck_${rail}`,
        input: 'input',
        ground: 'ground',
        output: switchNode,
        setpointVolts,
        currentLimitAmps: buckStageValues.currentLimitAmps.value,
        regulationSiemens: buckStageValues.regulationSiemens.value,
        undervoltageLockoutVolts: buckStageValues.undervoltageLockoutVolts.value,
        efficiency: buckStageValues.efficiency.value,
        quiescentOhms: buckStageValues.quiescentOhms.value,
      },
      {
        _tag: 'inductor',
        name: `coil_${rail}`,
        positive: switchNode,
        negative: coilNode,
        henries: buckStageValues.coilHenries.value,
      },
      {
        _tag: 'resistor',
        name: `coil_resistance_${rail}`,
        positive: coilNode,
        negative: railNode,
        ohms: buckStageValues.coilOhms.value,
      },
      {
        _tag: 'resistor',
        name: `load_${rail}`,
        positive: railNode,
        negative: 'ground',
        ohms: loadOhms,
      },
    );

    for (let index = 0; index < spec.passivePairsPerRail; index += 1) {
      const tapNode = `tap_${rail}_${index}`;

      elements.push(
        {
          _tag: 'resistor',
          name: `filter_r_${rail}_${index}`,
          positive: railNode,
          negative: tapNode,
          ohms: syntheticBoardValues.filterBaseOhms.value + index,
        },
        {
          _tag: 'capacitor',
          name: `filter_c_${rail}_${index}`,
          positive: tapNode,
          negative: 'ground',
          farads: syntheticBoardValues.filterFarads.value,
        },
      );
    }
  }

  return {
    title: `synthetic_board_${spec.railCount}r_${spec.passivePairsPerRail}p`,
    elements,
  };
};

export const syntheticBoardCircuit = (spec: SyntheticBoardSpec): Circuit =>
  Effect.runSync(parseCircuit(syntheticBoardInput(spec)));

const sampleVoltageSteps = 12;
const sampleVoltageIncrement = 0.25;

export const encodeVectorsReplyBytes = (nodeNames: readonly string[]): Uint8Array => {
  const frames = nodeNames.map((name, index) => {
    const voltage = (index % sampleVoltageSteps) * sampleVoltageIncrement;

    return encodeBridgeFrame(bridgeFrameKind.vector, encodeVectorPayload(name, [voltage]));
  });

  frames.push(encodeBridgeFrame(bridgeFrameKind.done, encodeInt32Payload(0)));

  return concatBridgeBytes(...frames);
};
