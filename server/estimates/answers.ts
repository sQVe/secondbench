import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Context, Effect, Layer, Option, Schema } from 'effect';
import type { Config } from 'effect';

import { partEstimate } from '../../src/core/correction.ts';
import type { PartEstimate } from '../../src/core/correction.ts';
import { modelVersion } from './model.ts';
import { openStateFile, stateFolder } from './stateFile.ts';

export interface SavedAnswer {
  /** Nothing if the model gave an answer that makes no sense. */
  readonly estimate: PartEstimate | undefined;
}

const saved = Schema.fromJsonString(Schema.NullOr(partEstimate));
const decode = Schema.decodeUnknownOption(saved);
const encode = Schema.encodeSync(saved);

const keyBytes = 32;

/** Return the key for the fingerprints, and make one the first time. */
const secretKey = (folder: string) => {
  const path = join(folder, 'estimates.key');

  const draft = `${path}.${randomUUID()}`;

  // Another server can start now too, so the key appears under its name only once it is whole.
  try {
    writeFileSync(draft, randomBytes(keyBytes), { mode: 0o600 });
    linkSync(draft, path);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error;
    }
  } finally {
    rmSync(draft, { force: true });
  }

  const key = readFileSync(path);

  if (key.length !== keyBytes) {
    throw new Error(path + ' is damaged. Delete it to ask the AI about every part again.');
  }

  return key;
};

/**
 * The answers that the model gave before. A row holds no text from a layout, only a fingerprint that
 * nobody can check a guess against without the key.
 */
export class Answers extends Context.Service<
  Answers,
  {
    readonly find: (part: string) => Effect.Effect<SavedAnswer | undefined>;
    readonly keep: (part: string, answer: SavedAnswer) => Effect.Effect<void>;
  }
>()('secondbench/server/estimates/Answers') {
  static readonly layer: Layer.Layer<Answers, Config.ConfigError> = Layer.effect(
    Answers,
    Effect.gen(function* () {
      const folder = yield* stateFolder;
      const key = yield* Effect.sync(() => secretKey(folder));

      const database = yield* openStateFile({
        name: 'estimates.sqlite',
        version: 1,
        tables: `CREATE TABLE IF NOT EXISTS answers (
          fingerprint TEXT PRIMARY KEY, answer TEXT NOT NULL, model TEXT NOT NULL
        ) STRICT, WITHOUT ROWID`,
      });

      const fingerprint = (part: string) => createHmac('sha256', key).update(part).digest('hex');
      const select = database.prepare('SELECT answer FROM answers WHERE fingerprint = ?');
      const insert = database.prepare('INSERT OR REPLACE INTO answers VALUES (?, ?, ?)');

      const find = (part: string) =>
        Effect.sync(() => {
          const row = select.get(fingerprint(part));
          const found = Option.getOrUndefined(decode(row?.['answer']));

          return found === undefined ? undefined : { estimate: found ?? undefined };
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('A saved answer cannot be read', cause).pipe(Effect.as(undefined)),
          ),
        );

      const keep = (part: string, { estimate }: SavedAnswer) =>
        Effect.sync(() => {
          insert.run(fingerprint(part), encode(estimate ?? null), modelVersion);
        }).pipe(
          // The answer still counts for this board.
          Effect.catchCause((cause) => Effect.logWarning('An answer was not saved', cause)),
        );

      return { find, keep };
    }),
  );
}
