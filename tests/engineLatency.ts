import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Clock, Console, Effect, Layer } from 'effect';

import { ngspiceSimulation } from '../server/engine/engine.ts';
import { Simulation } from '../src/core/simulation.ts';
import { buckStageCircuit, healthyState } from './buckStage.ts';

const rounds = 5000;
const windowSize = 100;
const medianFraction = 0.5;
const highFraction = 0.95;
const shownDigits = 3;
const changedLoadOhms = 3.4;
const nanosecondsPerMillisecond = 1e6;

const percentile = (sorted: readonly number[], fraction: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? Number.NaN;

const summarize = (label: string, durations: readonly number[]): string => {
  const sorted = durations.toSorted((left, right) => left - right);
  const median = percentile(sorted, medianFraction).toFixed(shownDigits);
  const high = percentile(sorted, highFraction).toFixed(shownDigits);

  return `${label}: p50 ${median} ms, p95 ${high} ms`;
};

const changedLoad = buckStageCircuit({ ...healthyState, loadOhms: changedLoadOhms });
const healthyLoad = buckStageCircuit(healthyState);

// One probe round solves a state that differs from the last one in its load, as a bench probe
// after a rework would.
const measure = Effect.gen(function* () {
  const simulation = yield* Simulation;
  const durations: number[] = [];

  for (let round = 0; round < rounds; round += 1) {
    const started = yield* Clock.monotonicTimeNanos;

    const state = round % 2 === 0 ? healthyLoad : changedLoad;

    yield* simulation.solve(state);

    const finished = yield* Clock.monotonicTimeNanos;

    durations.push(Number(finished - started) / nanosecondsPerMillisecond);
  }

  yield* Console.log(summarize(`Rounds 1 to ${windowSize}`, durations.slice(0, windowSize)));

  yield* Console.log(
    summarize(`Rounds ${rounds - windowSize + 1} to ${rounds}`, durations.slice(-windowSize)),
  );
});

const simulationLayer = ngspiceSimulation({}).pipe(Layer.provide(NodeServices.layer));

NodeRuntime.runMain(measure.pipe(Effect.provide(simulationLayer)));
