import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { parseCircuit } from '../../src/core/circuit.ts';
import type { CircuitElement } from '../../src/core/circuit.ts';
import { ap3012k, ap3012kCircuit, ap3012kNode, ap3012kStates } from '../../tests/ap3012k.ts';
import {
  buckStage,
  buckStageCircuit,
  buckStageValues,
  healthyState,
  isNearSetpoint,
} from '../../tests/buckStage.ts';
import { solveOnce } from '../../tests/simulation.ts';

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

// Another source holds the powered rail above its setpoint through a known resistance, so the buck
// output sinks current.
const railHeldAboveSetpoint = Effect.runSync(
  parseCircuit({
    ...buckStage,
    elements: [
      { _tag: 'voltageSource', name: 'bench', positive: 'bench', negative: 'ground', volts: 12 },
      { _tag: 'resistor', name: 'source', positive: 'bench', negative: 'input', ohms: sourceOhms },
      { _tag: 'voltageSource', name: 'hold', positive: 'hold', negative: 'ground', volts: 5 },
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

// A rail that follows the input-limited setpoint sits within a tenth of the input, which tells it
// apart from a buck that turned off.
const dropoutFloor = 0.9;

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
    }).pipe(Effect.provide(NodeServices.layer)),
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
    }).pipe(Effect.provide(NodeServices.layer)),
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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('returns the power its output sinks to its input less its efficiency', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(railHeldAboveSetpoint);
      const volts = (node: string) => solution.nodeVolts.get(node) ?? Number.NaN;
      const heldAmps = (volts('hold') - volts('rail_sense')) / sourceOhms;
      const loadAmps = volts('rail_sense') / buckStageValues.loadOhms.value;
      const sunkWatts = volts('switch_node') * (heldAmps - loadAmps);
      const inputAmps = (volts('bench') - volts('input')) / sourceOhms;
      const quiescentAmps = volts('input') / buckStageValues.quiescentOhms.value;
      const drawnWatts = volts('input') * (inputAmps - quiescentAmps);

      expect(sunkWatts).toBeGreaterThan(1);
      expect(drawnWatts).toBeCloseTo(-sunkWatts * buckStageValues.efficiency.value, 3);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('keeps the rail below its input when the setpoint is above the input', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(buckWithSetpointAboveInput);
      const railVolts = solution.nodeVolts.get('rail_sense');

      expect(railVolts).toBeLessThan(inputBelowSetpointVolts);
      expect(railVolts).toBeGreaterThan(inputBelowSetpointVolts * dropoutFloor);
      expect(solution.notes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

const benchVolts = 3.3;
const nominalVolts = 5;
const dividerOhms = 133e3;
const loadToleranceVolts = 0.25;

const boostWithLoad = (ohms: number, supplyVolts = benchVolts) => {
  const board = ap3012kCircuit({ ...ap3012kStates.healthy, supplyVolts });
  const load = { _tag: 'resistor', name: 'load', negative: 'ground', ohms };

  return Effect.runSync(
    parseCircuit({
      ...board,
      elements: [...board.elements, { ...load, positive: ap3012kNode('5V') }],
    }),
  );
};

const modelValue = (model: string, field: string): number => {
  const values: Readonly<Record<string, { readonly value: number }>> =
    ap3012k.models.get(model)?.values ?? {};

  return values[field]?.value ?? Number.NaN;
};

describe('boost regulator template', () => {
  it.effect.each([[10e3], [1e3], [300], [100], [50]] as const)(
    'holds 5 V into %s ohms without solver aids',
    ([ohms]) =>
      Effect.gen(function* () {
        const solution = yield* solveOnce(boostWithLoad(ohms));
        const volts = solution.nodeVolts.get(ap3012kNode('5V')) ?? Number.NaN;

        expect(Math.abs(volts - nominalVolts)).toBeLessThan(loadToleranceVolts);
        expect(solution.notes).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([[10], [5], [1], [0.01]] as const)(
    'lets the output fall at its current limit into %s ohms',
    ([ohms]) =>
      Effect.gen(function* () {
        const solution = yield* solveOnce(boostWithLoad(ohms));
        const volts = solution.nodeVolts.get(ap3012kNode('5V')) ?? Number.NaN;

        expect(volts).toBeGreaterThan(0);
        expect(volts).toBeLessThan(nominalVolts - loadToleranceVolts);
        expect(solution.notes).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('gives its output the power of its switch node less the losses', () =>
    Effect.gen(function* () {
      const loadOhms = 100;
      const solution = yield* solveOnce(boostWithLoad(loadOhms));
      const switchVolts = solution.nodeVolts.get(ap3012kNode('Net-(D2-A)')) ?? Number.NaN;
      const volts = solution.nodeVolts.get(ap3012kNode('5V')) ?? Number.NaN;
      const windingOhms = modelValue('chip-inductor', 'windingOhms');
      const inputWatts = (switchVolts * (benchVolts - switchVolts)) / windingOhms;
      const outputWatts = volts ** 2 / loadOhms + volts ** 2 / dividerOhms;

      expect(outputWatts).toBeCloseTo(inputWatts * modelValue('ap3012', 'efficiency'), 3);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('does not raise its input below the lockout', () =>
    Effect.gen(function* () {
      const supplyVolts = 1.9;
      const solution = yield* solveOnce(boostWithLoad(1e3, supplyVolts));
      const volts = solution.nodeVolts.get(ap3012kNode('5V')) ?? Number.NaN;

      expect(volts).toBeLessThan(supplyVolts);
      expect(solution.notes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  const openable = Object.keys(ap3012k.wiring.parts).filter((name) => name !== 'D2');

  it.effect.each(openable)('keeps every node between ground and its limit with %s open', (name) =>
    Effect.gen(function* () {
      const state = { supplyVolts: benchVolts, openParts: new Set([name]) };
      const { nodeVolts, notes } = yield* solveOnce(ap3012kCircuit(state));
      const readings = Array.from(nodeVolts.values());
      const limitVolts = modelValue('ap3012', 'overvoltageVolts') + 1;

      expect(notes).toEqual([]);
      expect(Math.min(...readings)).toBeGreaterThan(-1e-3);
      expect(Math.max(...readings)).toBeLessThan(limitVolts);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('makes no output from a reversed supply', () =>
    Effect.gen(function* () {
      const state = { ...ap3012kStates.healthy, supplyVolts: -benchVolts };
      const { nodeVolts } = yield* solveOnce(ap3012kCircuit(state));

      expect(nodeVolts.get(ap3012kNode('5V'))).toBeLessThanOrEqual(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
