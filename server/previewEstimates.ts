import { Config, Effect, Layer, ManagedRuntime, Option, Redacted } from 'effect';
import { FetchHttpClient } from 'effect/http';

import { estimateParts } from './estimates/estimates.ts';
import type { Description, Estimates } from './estimates/estimates.ts';
import { PartModel } from './estimates/model.ts';
import { Spending } from './estimates/spending.ts';

/** What estimates the parts of a private board after the user agreed. */
export interface Estimator {
  /** Whether the owner of this server switched the AI on. */
  readonly ready: () => Promise<boolean>;
  readonly estimate: (
    descriptions: readonly Description[],
    signal: AbortSignal,
  ) => Promise<Estimates>;
}

const keyed = Config.Redacted('SECONDBENCH_AI_KEY').pipe(
  Config.option,
  Effect.map((key) => Option.isSome(key) && Redacted.value(key.value) !== ''),
);

const failed: Estimates = { estimates: [], stopped: 'unavailable' };

const services = Layer.merge(PartModel.layer, Spending.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
);

/** Ask the hosted model with the key in the environment. Without a key it is off. */
export const localEstimator: Estimator = {
  ready: () => Effect.runPromise(keyed),
  async estimate(descriptions, signal) {
    if (!(await Effect.runPromise(keyed))) {
      return failed;
    }

    // A runtime keeps a failed start for good, so each board gets its own.
    const runtime = ManagedRuntime.make(services);

    const asked = runtime.contextEffect.pipe(
      Effect.matchCauseEffect({
        onFailure: (cause) =>
          Effect.logWarning('The AI could not start', cause).pipe(Effect.as(failed)),
        onSuccess: (context) => estimateParts(descriptions).pipe(Effect.provide(context)),
      }),
    );

    try {
      return await Effect.runPromise(asked, { signal });
    } finally {
      await runtime.dispose();
    }
  },
};
