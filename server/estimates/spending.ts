import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Config, Context, DateTime, Effect, Layer, Schema } from 'effect';

export interface Reservation {
  readonly day: string;
  /** In millionths of a dollar. */
  readonly amount: number;
}

const version = 1;
const usualLimit = 5;
const micros = 1_000_000;

/** The money for today is used up. */
export class LimitReached extends Schema.TaggedError<
  LimitReached,
  { readonly brand: unique symbol }
>()('LimitReached', {}) {}

const open = (folder: string) => {
  mkdirSync(folder, { recursive: true, mode: 0o700 });

  const database = new DatabaseSync(join(folder, 'spending.sqlite'), { timeout: 5000 });
  const saved = database.prepare('PRAGMA user_version').get()?.['user_version'];

  if (saved !== 0 && saved !== version) {
    database.close();
    throw new Error(`${folder}/spending.sqlite has version ${String(saved)}. Update secondbench.`);
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS spending (day TEXT PRIMARY KEY, amount INTEGER NOT NULL) STRICT;
    PRAGMA user_version = ${version};
  `);

  return database;
};

/**
 * What the AI may cost in one day, in UTC. Take the most that a request can cost before it goes out
 * and settle it after, so requests that run at the same time cannot pass the limit together.
 */
export class Spending extends Context.Service<
  Spending,
  {
    readonly reserve: (amount: number) => Effect.Effect<Reservation, LimitReached>;
    readonly settle: (reservation: Reservation, cost: number) => Effect.Effect<void>;
  }
>()('secondbench/server/estimates/Spending') {
  static readonly layer: Layer.Layer<Spending, Config.ConfigError> = Layer.effect(
    Spending,
    Effect.gen(function* () {
      const state = yield* Config.String('XDG_STATE_HOME').pipe(
        Config.withDefault(join(homedir(), '.local/state')),
      );

      const dollars = yield* Config.Finite('SECONDBENCH_AI_DAILY_LIMIT').pipe(
        Config.withDefault(usualLimit),
      );

      const limit = Math.floor(dollars * micros);

      const database = yield* Effect.acquireRelease(
        Effect.sync(() => open(join(state, 'secondbench'))),
        (opened) =>
          Effect.sync(() => {
            opened.close();
          }),
      );

      const add = database.prepare(`
        INSERT INTO spending SELECT :day, :amount WHERE :amount <= :limit
        ON CONFLICT DO UPDATE SET amount = amount + excluded.amount
        WHERE amount + excluded.amount <= :limit
      `);

      const lower = database.prepare('UPDATE spending SET amount = amount - ? WHERE day = ?');

      const reserve = Effect.fn('Spending.reserve')(function* (
        amount: number,
      ): Effect.fn.Return<Reservation, LimitReached> {
        const day = DateTime.formatIsoDateUtc(yield* DateTime.now);
        const { changes } = add.run({ day, amount, limit });

        return changes === 0 ? yield* new LimitReached() : { day, amount };
      });

      const settle = (reservation: Reservation, cost: number) =>
        Effect.sync(() => {
          lower.run(reservation.amount - cost, reservation.day);
        });

      return { reserve, settle };
    }),
  );
}
