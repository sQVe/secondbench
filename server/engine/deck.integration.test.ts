import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';

import { parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit, CircuitElement } from '../../src/core/circuit.ts';
import { Simulation } from '../../src/core/simulation.ts';
import {
  buckStage,
  buckStageCircuit,
  buckStageValues,
  healthyState,
} from '../../tests/buckStage.ts';
import { ngspiceSimulation } from './engine.ts';

const setpointVolts = buckStageValues.setpointVolts.value;

const solveOnce = (circuit: Circuit) => {
  const simulationLayer = ngspiceSimulation({}).pipe(Layer.provide(NodeServices.layer));

  return Layer.build(simulationLayer).pipe(
    Effect.flatMap((services) => Context.get(services, Simulation).solve(circuit)),
  );
};

const isNearSetpoint = (volts: number): boolean =>
  Math.abs(volts - setpointVolts) / setpointVolts < 0.01;

const sourceOhms = 1;

// The supply reaches the buck input through a known resistance, so the input current shows as a
// voltage drop.
const buckBehindSourceResistance = Effect.runSync(
  parseCircuit({
    ...buckStage,
    elements: [
      { _tag: 'voltageSource', name: 'bench', positive: 'bench', negative: 'ground', volts: 12 },
      { _tag: 'resistor', name: 'source', positive: 'bench', negative: 'input', ohms: sourceOhms },
      ...buckStage.elements.filter((element) => element.name !== 'supply'),
    ],
  }),
);

// Another source holds the rail through a known resistance while the buck input sits at 0 V, so any
// current the buck output sinks shows as a voltage drop.
const railHeldInLockout = Effect.runSync(
  parseCircuit({
    ...buckStage,
    elements: [
      { _tag: 'voltageSource', name: 'bench', positive: 'bench', negative: 'ground', volts: 0 },
      { _tag: 'resistor', name: 'source', positive: 'bench', negative: 'input', ohms: sourceOhms },
      { _tag: 'voltageSource', name: 'hold', positive: 'hold', negative: 'ground', volts: 1 },
      {
        _tag: 'resistor',
        name: 'hold_path',
        positive: 'hold',
        negative: 'rail_sense',
        ohms: sourceOhms,
      },
      ...buckStage.elements.filter((element) => element.name !== 'supply'),
    ],
  }),
);

const raisedSetpointVolts = 5;
const inputBelowSetpointVolts = 4.5;

const withRaisedSetpoint = (element: CircuitElement): CircuitElement =>
  element._tag === 'buckOutput' ? { ...element, setpointVolts: raisedSetpointVolts } : element;

const lowInputStage = buckStageCircuit({ ...healthyState, supplyVolts: inputBelowSetpointVolts });

const buckWithSetpointAboveInput = Effect.runSync(
  parseCircuit({ ...buckStage, elements: lowInputStage.elements.map(withRaisedSetpoint) }),
);

describe('buck output template', () => {
  it.effect.each([
    ['no input supply', undefined],
    ['an input below its lockout', 3],
  ] as const)('holds the rail near 0 V with %s', ([, volts]) =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(buckStageCircuit({ ...healthyState, supplyVolts: volts }));

      expect(solution.nodeVolts.get('rail_sense')).toBeGreaterThanOrEqual(0);
      expect(solution.nodeVolts.get('rail_sense')).toBeLessThan(0.01);
      expect(solution.notes).toEqual([]);
    }),
  );

  it.effect('draws the output power over its efficiency from its input', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(buckBehindSourceResistance);
      const volts = (node: string) => solution.nodeVolts.get(node) ?? Number.NaN;
      const inputAmps = (volts('bench') - volts('input')) / sourceOhms;
      const outputAmps = volts('rail_sense') / buckStageValues.loadOhms.value;
      const outputWatts = volts('switch_node') * outputAmps;
      const expectedAmps = outputWatts / (buckStageValues.efficiency.value * volts('input'));
      const quiescentAmps = volts('input') / buckStageValues.quiescentOhms.value;

      expect(isNearSetpoint(volts('rail_sense'))).toBe(true);
      expect(inputAmps).toBeCloseTo(expectedAmps + quiescentAmps, 4);
    }),
  );

  it.effect(
    'neither sinks nor sources current in lockout while another source holds the rail',
    () =>
      Effect.gen(function* () {
        const solution = yield* solveOnce(railHeldInLockout);
        const volts = (node: string) => solution.nodeVolts.get(node) ?? Number.NaN;
        const heldAmps = (volts('hold') - volts('rail_sense')) / sourceOhms;
        const loadAmps = volts('rail_sense') / buckStageValues.loadOhms.value;
        const inputAmps = (volts('bench') - volts('input')) / sourceOhms;

        expect(heldAmps).toBeCloseTo(loadAmps, 4);
        expect(inputAmps).toBeCloseTo(0, 4);
      }),
  );

  it.effect('keeps the rail below its input when the setpoint is above the input', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(buckWithSetpointAboveInput);

      expect(solution.nodeVolts.get('rail_sense')).toBeLessThan(inputBelowSetpointVolts);
      expect(solution.notes).toEqual([]);
    }),
  );
});
