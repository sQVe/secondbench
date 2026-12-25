import { DatabaseSync } from 'node:sqlite';

import { NodeFileSystem } from '@effect/platform-node';
import { expect, it } from '@effect/vitest';
import { ConfigProvider, Effect, Exit, FileSystem, Layer } from 'effect';
import { TestClock } from 'effect/testing';

import { Spending } from './spending.ts';

const folder = FileSystem.FileSystem.pipe(
  Effect.flatMap((files) => files.makeTempDirectoryScoped()),
  Effect.provide(NodeFileSystem.layer),
);

/** Spending with a limit of one dollar a day. */
const spendingIn = (state: string) => {
  const settings = ConfigProvider.fromUnknown({
    XDG_STATE_HOME: state,
    SECONDBENCH_AI_DAILY_LIMIT: '1',
  });

  return Spending.layer.pipe(Layer.provide(ConfigProvider.layer(settings)));
};

const limited = { _tag: 'LimitReached' };

const reserve = Effect.fn('reserve')(function* (amount: number) {
  const spending = yield* Spending;

  return yield* spending.reserve(amount);
});

it.effect('refuses a reservation that would pass the limit', () =>
  Effect.gen(function* () {
    const { settle } = yield* Spending;

    expect(yield* Effect.flip(reserve(1_000_001))).toMatchObject(limited);
    const first = yield* reserve(600_000);

    expect(yield* Effect.flip(reserve(400_001))).toMatchObject(limited);
    yield* reserve(400_000);
    yield* settle(first, 100_000);
    yield* reserve(500_000);
    expect(yield* Effect.flip(reserve(1))).toMatchObject(limited);
  }).pipe(Effect.provide(Layer.unwrap(Effect.map(folder, spendingIn)))),
);

it.effect('lets only as many through as the limit holds, across two servers', () =>
  Effect.gen(function* () {
    const state = yield* folder;

    // Each server has its own connection to the same file.
    const attempts = [spendingIn(state), spendingIn(state)].flatMap((layer) => {
      const tries = Effect.all(
        Array.from({ length: 8 }, () => Effect.exit(reserve(100_000))),
        { concurrency: 'unbounded' },
      );

      return [tries.pipe(Effect.provide(layer))];
    });

    const results = yield* Effect.all(attempts, { concurrency: 'unbounded' });

    const allowed = results.flat().filter(Exit.isSuccess);

    expect(allowed).toHaveLength(10);
  }),
);

it.effect('remembers today after a restart and starts again tomorrow', () =>
  Effect.gen(function* () {
    const layer = spendingIn(yield* folder);

    yield* reserve(1_000_000).pipe(Effect.provide(layer));

    yield* Effect.gen(function* () {
      const { settle } = yield* Spending;

      expect(yield* Effect.flip(reserve(1))).toMatchObject(limited);
      yield* TestClock.adjust('1 day');
      const next = yield* reserve(1_000_000);

      yield* settle({ day: '1970-01-01', amount: 1_000_000 }, 0);
      expect(next.day).toBe('1970-01-02');
      expect(yield* Effect.flip(reserve(1))).toMatchObject(limited);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped),
);

it.effect('spends nothing when a newer version kept the account', () =>
  Effect.gen(function* () {
    const state = yield* folder;

    yield* Effect.void.pipe(Effect.provide(spendingIn(state)));
    const database = new DatabaseSync(state + '/secondbench/spending.sqlite');

    database.exec('PRAGMA user_version = 2');
    database.close();

    const reserved = reserve(1).pipe(Effect.provide(spendingIn(state)));
    const opened = yield* Effect.exit(reserved);

    expect(String(opened)).toContain('Update secondbench.');
  }).pipe(Effect.scoped),
);
