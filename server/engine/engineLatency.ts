import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Console, Effect, Layer } from 'effect';

import type { Circuit } from '../../src/core/circuit.ts';
import { Engine, ngspiceEngine } from './engine.ts';

const buckStage: Circuit = {
  title: 'buck_stage',
  elements: [
    { _tag: 'voltageSource', name: 'supply', positive: 'input', negative: 'ground', volts: 12 },
    { _tag: 'capacitor', name: 'input_bulk', positive: 'input', negative: 'ground', farads: 22e-6 },
    {
      _tag: 'buckOutput',
      name: 'buck',
      output: 'switch_node',
      setpointVolts: 3.3,
      currentLimitAmps: 3,
      regulationSiemens: 100,
    },
    { _tag: 'inductor', name: 'coil', positive: 'switch_node', negative: 'rail', henries: 2.2e-6 },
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
    { _tag: 'resistor', name: 'load', positive: 'rail_sense', negative: 'ground', ohms: 3.3 },
  ],
};

const rounds = 5000;
const windowSize = 100;
const medianFraction = 0.5;
const highFraction = 0.95;
const shownDigits = 3;
const nominalLoadOhms = 3.3;
const changedLoadOhms = 3.4;

const percentile = (sorted: readonly number[], fraction: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? Number.NaN;

const summarize = (label: string, durations: readonly number[]): string => {
  const sorted = durations.toSorted((left, right) => left - right);
  const median = percentile(sorted, medianFraction).toFixed(shownDigits);
  const high = percentile(sorted, highFraction).toFixed(shownDigits);

  return `${label}: p50 ${median} ms, p95 ${high} ms`;
};

// One probe round changes the load, solves the operating point and reads the rail, as a bench
// probe after a rework would.
const measure = Effect.gen(function* () {
  const engine = yield* Engine;
  const session = yield* engine.openSession(buckStage);
  const durations: number[] = [];

  for (let round = 0; round < rounds; round += 1) {
    const started = performance.now();

    const loadOhms = round % 2 === 0 ? nominalLoadOhms : changedLoadOhms;

    yield* session.setResistance('load', loadOhms);
    yield* session.solveOperatingPoint(['rail_sense']);
    durations.push(performance.now() - started);
  }

  yield* Console.log(session.engineVersion);
  yield* Console.log(summarize(`Rounds 1 to ${windowSize}`, durations.slice(0, windowSize)));

  yield* Console.log(
    summarize(`Rounds ${rounds - windowSize + 1} to ${rounds}`, durations.slice(-windowSize)),
  );
}).pipe(Effect.scoped);

const engineLayer = ngspiceEngine({}).pipe(Layer.provide(NodeServices.layer));

NodeRuntime.runMain(measure.pipe(Effect.provide(engineLayer)));
