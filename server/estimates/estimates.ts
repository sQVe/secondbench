import { Effect, Option } from 'effect';

import type { Estimate, PartEstimate } from '../../src/core/correction.ts';
import { Answers } from './answers.ts';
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
  /** How many questions were not answered before. */
  readonly sent: number;
  readonly estimates: readonly Estimate[];
  /** Why the questions stopped before the last footprint. */
  readonly stopped?: 'limit' | 'time' | 'unavailable';
}

interface Known {
  readonly estimates: readonly Estimate[];
  /** The footprints without an answer. */
  readonly left: readonly Description[];
}

const atOnce = 8;

/** This many refusals are not about single parts any more. */
const manyRefusals = 3;
const deadline = '90 seconds';

// The longest texts of known boards have about 6,000 characters.
const longest = 20_000;

const askOne = Effect.fn('Estimates.askOne')(function* (
  part: string,
): Effect.fn.Return<
  PartEstimate | undefined,
  LimitReached | PartRefused | ModelUnavailable,
  Answers | PartModel | Spending
> {
  const answers = yield* Answers;
  const model = yield* PartModel;
  const spending = yield* Spending;
  const reservation = yield* spending.reserve(worstCost(part));

  const { estimate, cost } = yield* model
    .ask(part)
    .pipe(
      Effect.tapError(({ charged }) => (charged ? Effect.void : spending.settle(reservation, 0))),
    );

  yield* spending.settle(reservation, cost);
  yield* answers.keep(part, { estimate });

  return estimate;
});

/** Read the answers that the model gave before. This sends nothing. */
export const savedEstimates = Effect.fn('savedEstimates')(function* (
  descriptions: readonly Description[],
): Effect.fn.Return<Known, never, Answers> {
  const answers = yield* Answers;
  const estimates: Estimate[] = [];
  const left: Description[] = [];

  for (const description of descriptions) {
    const { package: footprint, part } = description;
    const found = yield* answers.find(part);

    if (found?.estimate) {
      estimates.push({ package: footprint, ...found.estimate });
    } else if (!found && part.length <= longest) {
      left.push(description);
    }
  }

  return { estimates, left };
});

/**
 * Ask the model about each footprint without an answer, on its own. An outage stops the questions that are not yet sent,
 * and the answers so far still count.
 */
export const estimateParts = Effect.fn('estimateParts')(function* (
  descriptions: readonly Description[],
): Effect.fn.Return<Estimates, never, Answers | PartModel | Spending> {
  const known = yield* savedEstimates(descriptions);
  const estimates = [...known.estimates];
  let stopped: Estimates['stopped'];
  let refusals = 0;
  let sent = 0;

  // Two footprints can have the same text, and one answer holds for both.
  const groups = Map.groupBy(known.left, ({ part }) => part);

  const step = ([part, same]: [string, readonly Description[]]) =>
    Effect.suspend(() => {
      if (stopped) {
        return Effect.undefined;
      }

      sent++;

      return askOne(part);
    }).pipe(
      Effect.tap((estimate) => {
        const named = estimate
          ? same.map(({ package: name }) => ({ package: name, ...estimate }))
          : [];

        return Effect.sync(() => {
          estimates.push(...named);
        });
      }),
      Effect.catchTags({
        LimitReached: () =>
          Effect.sync(() => {
            sent--;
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

  const finished = yield* Effect.forEach(groups, step, {
    concurrency: atOnce,
    discard: true,
  }).pipe(Effect.timeoutOption(deadline));

  if (Option.isNone(finished)) {
    stopped ??= 'time';
  }

  return { sent, estimates, ...(stopped ? { stopped } : {}) };
});
