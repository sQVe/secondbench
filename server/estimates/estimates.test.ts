import { expect, it } from '@effect/vitest';
import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';

import { estimateParts } from './estimates.ts';
import type { Description } from './estimates.ts';
import { ModelUnavailable, PartModel, PartRefused, worstCost } from './model.ts';
import type { ModelAnswer } from './model.ts';
import { LimitReached, Spending } from './spending.ts';

const chip = {
  fitted: true,
  kind: 'chip',
  width: 5,
  height: 4,
  opposite: false,
  confidence: 0.9,
} as const;

const parts = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ package: 'P' + i, part: String(i) }));

/** Count the money in memory. Every part answers as `ask` says and costs 1 when it answers. */
const fake = (
  ask: (part: string) => Effect.Effect<ModelAnswer, PartRefused | ModelUnavailable>,
  limit = 1e9,
) => {
  const account = { spent: 0, asked: 0 };

  const model = Layer.succeed(PartModel, {
    ask: (part) =>
      Effect.suspend(() => {
        account.asked++;

        return ask(part);
      }),
  });

  const spending = Layer.succeed(Spending, {
    reserve: (amount) =>
      Effect.suspend(() => {
        if (account.spent + amount > limit) {
          return Effect.fail(new LimitReached());
        }

        account.spent += amount;

        return Effect.succeed({ day: '2026-01-01', amount });
      }),
    settle: ({ amount }, cost) =>
      Effect.sync(() => {
        account.spent += cost - amount;
      }),
  });

  const estimate = (descriptions: readonly Description[]) =>
    estimateParts(descriptions).pipe(Effect.provide(Layer.merge(model, spending)));

  return { account, estimate };
};

const answered = Effect.succeed({ estimate: chip, cost: 1 });
const down = (charged: boolean) => Effect.fail(new ModelUnavailable({ reason: 'down', charged }));

it.effect('gives each footprint its own answer and pays only for what it used', () =>
  Effect.gen(function* () {
    const { account, estimate } = fake((part) =>
      part === '1' ? Effect.succeed({ estimate: undefined, cost: 1 }) : answered,
    );

    const { estimates, stopped } = yield* estimate(parts(20));

    expect(estimates).toHaveLength(19);
    expect(estimates).toContainEqual({ package: 'P0', ...chip });
    expect(estimates.map((found) => found.package)).not.toContain('P1');
    expect(stopped).toBeUndefined();
    expect(account).toEqual({ spent: 20, asked: 20 });
  }),
);

it.effect('stops at the limit and keeps the answers it paid for', () =>
  Effect.gen(function* () {
    const { account, estimate } = fake(() => answered, worstCost('0') + 2);
    const { estimates, stopped } = yield* estimate(parts(20));

    expect(stopped).toBe('limit');
    expect(estimates.length).toBeGreaterThan(0);
    expect(account).toEqual({ spent: estimates.length, asked: estimates.length });
  }),
);

it.effect('asks nothing more once the model is down', () =>
  Effect.gen(function* () {
    const free = fake((part) => (part === '3' ? down(false) : answered));

    expect((yield* free.estimate(parts(100))).stopped).toBe('unavailable');
    expect(free.account.asked).toBeLessThan(20);
    expect(free.account.spent).toBeLessThan(20);

    const unsure = fake(() => down(true));

    yield* unsure.estimate(parts(1));
    expect(unsure.account.spent).toBe(worstCost('0'));
  }),
);

it.effect('goes on after a refused part, but not after many', () =>
  Effect.gen(function* () {
    const refused = Effect.fail(new PartRefused({ reason: 'odd text', charged: false }));
    const one = fake((part) => (part === '3' ? refused : answered));
    const { estimates, stopped } = yield* one.estimate(parts(40));

    expect(estimates).toHaveLength(39);
    expect(stopped).toBeUndefined();

    const all = fake(() => refused);

    expect((yield* all.estimate(parts(40))).stopped).toBe('unavailable');
    expect(all.account.asked).toBeLessThan(12);
    expect(all.account.spent).toBe(0);
  }),
);

it.effect('returns what it has when time runs out', () =>
  Effect.gen(function* () {
    const { estimate } = fake((part) => (part === '3' ? Effect.never : answered));
    const asked = yield* Effect.forkChild(estimate(parts(10)));

    yield* TestClock.adjust('90 seconds');
    const { estimates, stopped } = yield* Fiber.join(asked);

    expect(estimates).toHaveLength(9);
    expect(stopped).toBe('time');
  }),
);

it.effect('leaves out a text that is far too long', () =>
  Effect.gen(function* () {
    const { account, estimate } = fake(() => answered);

    expect(yield* estimate([{ package: 'Huge', part: 'x'.repeat(20_001) }])).toEqual({
      estimates: [],
    });

    expect(account.asked).toBe(0);
  }),
);
