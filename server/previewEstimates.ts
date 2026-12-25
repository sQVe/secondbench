import { Config, Effect, Layer, ManagedRuntime, Option, Redacted } from 'effect';
import { FetchHttpClient } from 'effect/http';

import { Answers } from './estimates/answers.ts';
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

const keyed = Config.Redacted('SECONDBENCH_AI_KEY').pipe(
  Config.option,
  Effect.map((key) => Option.isSome(key) && Redacted.value(key.value) !== ''),
);

const failed: Estimates = { sent: 0, estimates: [], stopped: 'unavailable' };

const asking = Layer.mergeAll(Answers.layer, PartModel.layer, Spending.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
);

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

/** Ask the hosted model with the key in the environment. Without a key it is off. */
export const localEstimator: Estimator = {
  async look(descriptions) {
    if (!(await Effect.runPromise(keyed))) {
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
    const job = { services: asking, run: estimateParts(descriptions), otherwise: failed };

    return (await Effect.runPromise(keyed)) ? serve(job, signal) : failed;
  },
};
