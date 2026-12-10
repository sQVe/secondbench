import { Effect } from 'effect';

import { parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { buckStageValues } from '../buckStage.ts';

export interface SyntheticBoardSpec {
  readonly railCount: number;
  readonly passivePairsPerRail: number;
  readonly primaryLoadOhms?: number;
}

const baseSetpointVolts = 1.2;
const setpointStepVolts = 0.7;
const setpointVariants = 4;
const filterBaseOhms = 1000;
const filterFarads = 100e-9;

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
    const setpointVolts = baseSetpointVolts + (rail % setpointVariants) * setpointStepVolts;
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
          ohms: filterBaseOhms + index,
        },
        {
          _tag: 'capacitor',
          name: `filter_c_${rail}_${index}`,
          positive: tapNode,
          negative: 'ground',
          farads: filterFarads,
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

const frameHeaderBytes = 5;
const vectorKind = 2;
const doneKind = 4;
const uint32Bytes = 4;
const float64Bytes = 8;
const sampleVoltageSteps = 12;
const sampleVoltageIncrement = 0.25;
const textEncoder = new TextEncoder();

export const encodeVectorsReplyBytes = (nodeNames: readonly string[]): Uint8Array => {
  const encodedNames = nodeNames.map((name) => textEncoder.encode(name));
  let totalBytes = frameHeaderBytes + uint32Bytes;

  for (const nameBytes of encodedNames) {
    const payloadBytes = uint32Bytes + nameBytes.length + uint32Bytes + float64Bytes;

    totalBytes += frameHeaderBytes + payloadBytes;
  }

  const bytes = new Uint8Array(totalBytes);
  const view = new DataView(bytes.buffer);
  let offset = 0;

  for (const [index, nameBytes] of encodedNames.entries()) {
    const payloadBytes = uint32Bytes + nameBytes.length + uint32Bytes + float64Bytes;

    view.setUint32(offset, payloadBytes, true);
    view.setUint8(offset + uint32Bytes, vectorKind);
    offset += frameHeaderBytes;

    view.setUint32(offset, nameBytes.length, true);
    offset += uint32Bytes;

    bytes.set(nameBytes, offset);
    offset += nameBytes.length;

    view.setUint32(offset, 1, true);
    offset += uint32Bytes;

    const voltage = (index % sampleVoltageSteps) * sampleVoltageIncrement;

    view.setFloat64(offset, voltage, true);
    offset += float64Bytes;
  }

  view.setUint32(offset, uint32Bytes, true);
  view.setUint8(offset + uint32Bytes, doneKind);
  view.setInt32(offset + frameHeaderBytes, 0, true);

  return bytes;
};
