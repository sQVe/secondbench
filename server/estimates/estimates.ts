import { Effect, Option } from 'effect';

import type { Estimate } from '../../src/core/correction.ts';
import { PartModel, worstCost } from './model.ts';
import type { ModelUnavailable, PartRefused } from './model.ts';
import { Spending } from './spending.ts';
import type { LimitReached } from './spending.ts';

/** What identifies the parts with one footprint. */
export interface Description {
  readonly package: string;
  readonly part: string;
}

export interface Estimates {
  readonly estimates: readonly Estimate[];
  /** Why the questions stopped before the last footprint. */
  readonly stopped?: 'limit' | 'time' | 'unavailable';
}

const atOnce = 8;

/** This many refusals are not about single parts any more. */
const manyRefusals = 3;
const deadline = '90 seconds';

// The longest texts of known boards have about 6,000 characters.
const longest = 20_000;

const askOne = Effect.fn('Estimates.askOne')(function* ({
  package: footprint,
  part,
}: Description): Effect.fn.Return<
  Estimate | undefined,
  LimitReached | PartRefused | ModelUnavailable,
  PartModel | Spending
> {
  const model = yield* PartModel;
  const spending = yield* Spending;
  const reservation = yield* spending.reserve(worstCost(part));

  const { estimate, cost } = yield* model
    .ask(part)
    .pipe(
      Effect.tapError(({ charged }) => (charged ? Effect.void : spending.settle(reservation, 0))),
    );

  yield* spending.settle(reservation, cost);

  return estimate && { package: footprint, ...estimate };
});

/**
 * Ask the model about each footprint on its own. An outage stops the questions that are not yet sent,
 * and the answers so far still count.
 */
export const estimateParts = Effect.fn('estimateParts')(function* (
  descriptions: readonly Description[],
): Effect.fn.Return<Estimates, never, PartModel | Spending> {
  const estimates: Estimate[] = [];
  let stopped: Estimates['stopped'];
  let refusals = 0;

  const step = (description: Description) =>
    Effect.suspend(() => (stopped ? Effect.undefined : askOne(description))).pipe(
      Effect.tap((estimate) =>
        Effect.sync(() => {
          if (estimate) {
            estimates.push(estimate);
          }
        }),
      ),
      Effect.catchTags({
        LimitReached: () =>
          Effect.sync(() => {
            stopped = 'limit';
          }),
        PartRefused: ({ reason }) =>
          Effect.logWarning('The AI refused a part: ' + reason).pipe(
            Effect.andThen(
              Effect.sync(() => {
                refusals++;
                stopped ??= refusals >= manyRefusals ? 'unavailable' : undefined;
              }),
            ),
          ),
        ModelUnavailable: ({ reason }) =>
          Effect.logWarning('The AI gave no answer: ' + reason).pipe(
            Effect.andThen(
              Effect.sync(() => {
                stopped = 'unavailable';
              }),
            ),
          ),
      }),
    );

  const readable = descriptions.filter(({ part }) => part.length <= longest);

  const finished = yield* Effect.forEach(readable, step, {
    concurrency: atOnce,
    discard: true,
  }).pipe(Effect.timeoutOption(deadline));

  if (Option.isNone(finished)) {
    stopped ??= 'time';
  }

  return { estimates, ...(stopped ? { stopped } : {}) };
});
