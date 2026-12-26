import { Effect } from 'effect';
import type { Schema } from 'effect';

import { groundNode, parseCircuit, withoutFloating } from './circuit.ts';
import type { Circuit } from './circuit.ts';
import type { ModelValue, UnpoweredBoard } from './library.ts';
import type { Solution } from './simulation.ts';

interface OhmsRange {
  readonly maxOhms: number;
  /** What the meter drives through leads that touch each other. */
  readonly testAmps: ModelValue;
}

const manual = 'https://neurophysics.ucsd.edu/Manuals/Fluke/87______umeng0800.pdf';

const testAmps = (value: number): ModelValue => ({
  value,
  provenance: 'datasheet',
  basis: 'Typical ohms short circuit current, Fluke 87 users manual, page 37.',
  url: manual,
});

const testCurrents = [
  { maxOhms: 400, amps: 200e-6 },
  { maxOhms: 4e3, amps: 80e-6 },
  { maxOhms: 40e3, amps: 12e-6 },
  { maxOhms: 400e3, amps: 1.4e-6 },
  { maxOhms: 4e6, amps: 0.2e-6 },
  { maxOhms: 40e6, amps: 0.2e-6 },
];

/** The ranges of the meter, in the order in which it tries them. */
const ohmsRanges: readonly OhmsRange[] = testCurrents.map(({ maxOhms, amps }) => ({
  maxOhms,
  testAmps: testAmps(amps),
}));

const openVolts: ModelValue = {
  value: 1,
  provenance: 'estimated',
  basis:
    'The Fluke 87 users manual, page 41, gives only ceilings: 1.3 V with open leads and 0.45 V at full scale up to 4 MΩ. With the test currents of the meter, 1 V stays below both.',
};

const displayCounts = 4000;

const sourceNode = 'meter_source';

const referenceOhms = ({ testAmps: { value } }: OhmsRange): number => openVolts.value / value;

/**
 * Put the meter on a board whose ground is the node of the black lead. Like a real one, it drives
 * the leads through a reference resistor. Whatever the source cannot reach is left out.
 */
const ohmsCircuit = (
  { elements }: UnpoweredBoard,
  red: string,
  range: OhmsRange,
): Effect.Effect<Circuit, Schema.SchemaError> =>
  parseCircuit({
    title: 'ohmmeter',
    elements: withoutFloating([
      {
        _tag: 'voltageSource',
        name: 'meter_source',
        positive: sourceNode,
        negative: groundNode,
        volts: openVolts.value,
      },
      {
        _tag: 'resistor',
        name: 'meter_reference',
        positive: sourceNode,
        negative: red,
        ohms: referenceOhms(range),
      },
      ...elements,
    ]),
  });

/** The resistance as this range shows it, or nothing when it is above the range. */
const readOhms = ({ nodeVolts }: Solution, red: string, range: OhmsRange): number | undefined => {
  const across = nodeVolts.get(red);
  const referenceVolts = across === undefined ? 0 : openVolts.value - across;

  if (across === undefined || referenceVolts <= 0) {
    return undefined;
  }

  const ohms = (across / referenceVolts) * referenceOhms(range);
  const counts = Math.round((ohms * displayCounts) / range.maxOhms);

  return counts > displayCounts ? undefined : (counts * range.maxOhms) / displayCounts + 0;
};

/**
 * Measure from the red node to the black one, which is the ground of the board. The meter steps up
 * its ranges until the answer fits, and reads `open` above the last one.
 */
export const measureOhms = Effect.fn('ohmmeter.measureOhms')(function* <E>(
  board: UnpoweredBoard,
  red: string,
  solve: (circuit: Circuit) => Effect.Effect<Solution, E>,
): Effect.fn.Return<number | 'open', E | Schema.SchemaError> {
  if (red === groundNode) {
    return 0;
  }

  for (const range of ohmsRanges) {
    const solution = yield* solve(yield* ohmsCircuit(board, red, range));
    const ohms = readOhms(solution, red, range);

    if (ohms !== undefined) {
      return ohms;
    }
  }

  return 'open';
});
