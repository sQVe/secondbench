import { Config, Effect, Layer, ManagedRuntime } from 'effect';
import { FetchHttpClient } from 'effect/http';

import { Answers } from './estimates/answers.ts';
import { commandModel } from './estimates/command.ts';
import { estimateParts, savedEstimates } from './estimates/estimates.ts';
import type { Description, Estimates } from './estimates/estimates.ts';
import { PartModel } from './estimates/model.ts';
import { Spending } from './estimates/spending.ts';

/** What estimates the parts of a private board after the user agreed. */
export interface Estimator {
  /** Return the saved answers and how many footprints have none, or nothing if the AI is off. This sends nothing. */
  readonly look: (
    descriptions: readonly Description[],
  ) => Promise<{ readonly estimates: Estimates['estimates']; readonly left: number } | undefined>;
  readonly estimate: (
    descriptions: readonly Description[],
    signal: AbortSignal,
  ) => Promise<Estimates>;
}

interface Job<A, R, E> {
  readonly services: Layer.Layer<R, E>;
  readonly run: Effect.Effect<A, never, R>;
  /** What to return if the services cannot start. */
  readonly otherwise: A;
}

const given = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault(''),
    Effect.map((value) => value !== ''),
  );

const keyedModel = PartModel.layer.pipe(Layer.provide(FetchHttpClient.layer));

/** Return the model that the settings name, or nothing if the AI is off. */
const chosenModel = Effect.gen(function* () {
  if (yield* given('SECONDBENCH_AI_COMMAND')) {
    return commandModel;
  }

  return (yield* given('SECONDBENCH_AI_KEY')) ? keyedModel : undefined;
});

const failed: Estimates = { sent: 0, estimates: [], stopped: 'unavailable' };

const serve = async <A, R, E>({ services, run, otherwise }: Job<A, R, E>, signal?: AbortSignal) => {
  // A runtime keeps a failed start for good, so each board gets its own.
  const runtime = ManagedRuntime.make(services);

  const done = runtime.contextEffect.pipe(
    Effect.matchCauseEffect({
      // The board matters more than its estimates.
      onFailure: (cause) =>
        Effect.logWarning('The AI could not start', cause).pipe(Effect.as(otherwise)),
      onSuccess: (context) => run.pipe(Effect.provide(context)),
    }),
  );

  const options = signal ? { signal } : {};

  try {
    return await Effect.runPromise(done, options);
  } finally {
    await runtime.dispose();
  }
};

/** Ask the hosted model with the command or the key in the environment. Without either it is off. */
export const localEstimator: Estimator = {
  async look(descriptions) {
    if (!(await Effect.runPromise(chosenModel))) {
      return undefined;
    }

    const { estimates, left } = await serve({
      services: Answers.layer,
      run: savedEstimates(descriptions),
      otherwise: { estimates: [], left: descriptions },
    });

    return { estimates, left: left.length };
  },
  async estimate(descriptions, signal) {
    const model = await Effect.runPromise(chosenModel);

    if (!model) {
      return failed;
    }

    const services = Layer.mergeAll(Answers.layer, model, Spending.layer);

    return serve({ services, run: estimateParts(descriptions), otherwise: failed }, signal);
  },
};
