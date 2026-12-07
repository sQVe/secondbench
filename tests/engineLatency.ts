import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Clock, Console, Effect, Layer } from 'effect';

import { Engine, ngspiceEngine } from '../server/engine/engine.ts';
import { buckStage } from './buckStage.ts';

const rounds = 5000;
const windowSize = 100;
const medianFraction = 0.5;
const highFraction = 0.95;
const shownDigits = 3;
const nominalLoadOhms = 3.3;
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

// One probe round changes the load, solves the operating point and reads the rail, as a bench
// probe after a rework would.
const measure = Effect.gen(function* () {
  const engine = yield* Engine;
  const session = yield* engine.openSession(buckStage);
  const durations: number[] = [];

  for (let round = 0; round < rounds; round += 1) {
    const started = yield* Clock.monotonicTimeNanos;

    const loadOhms = round % 2 === 0 ? nominalLoadOhms : changedLoadOhms;

    yield* session.setResistance('load', loadOhms);
    yield* session.solveOperatingPoint(['rail_sense']);

    const finished = yield* Clock.monotonicTimeNanos;

    durations.push(Number(finished - started) / nanosecondsPerMillisecond);
  }

  yield* Console.log(session.engineVersion);
  yield* Console.log(summarize(`Rounds 1 to ${windowSize}`, durations.slice(0, windowSize)));

  yield* Console.log(
    summarize(`Rounds ${rounds - windowSize + 1} to ${rounds}`, durations.slice(-windowSize)),
  );
}).pipe(Effect.scoped);

const engineLayer = ngspiceEngine({}).pipe(Layer.provide(NodeServices.layer));

NodeRuntime.runMain(measure.pipe(Effect.provide(engineLayer)));
