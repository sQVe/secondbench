import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { NodeFileSystem } from '@effect/platform-node';
import { expect, it } from '@effect/vitest';
import { ConfigProvider, Effect, FileSystem, Layer } from 'effect';

import { Answers } from './answers.ts';

const folder = FileSystem.FileSystem.pipe(
  Effect.flatMap((files) => files.makeTempDirectoryScoped()),
  Effect.provide(NodeFileSystem.layer),
);

const answersIn = (state: string) => {
  const settings = ConfigProvider.fromUnknown({ XDG_STATE_HOME: state });

  return Answers.layer.pipe(Layer.provide(ConfigProvider.layer(settings)));
};

const estimate = {
  fitted: true,
  kind: 'chip',
  width: 5,
  height: 4,
  opposite: false,
  confidence: 0.9,
} as const;

it.effect('finds an answer after a restart, also one that made no sense', () =>
  Effect.gen(function* () {
    const layer = answersIn(yield* folder);

    yield* Effect.gen(function* () {
      const { find, keep } = yield* Answers;

      expect(yield* find('chip')).toBeUndefined();
      yield* keep('chip', { estimate });
      yield* keep('logo', { estimate: { fitted: false, confidence: 0.5 } });
      yield* keep('riddle', { estimate: undefined });
    }).pipe(Effect.provide(layer));

    yield* Effect.gen(function* () {
      const { find } = yield* Answers;

      expect(yield* find('chip')).toEqual({ estimate });
      expect(yield* find('logo')).toEqual({ estimate: { fitted: false, confidence: 0.5 } });
      expect(yield* find('riddle')).toEqual({ estimate: undefined });
      expect(yield* find('chip ')).toBeUndefined();
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped),
);

it.effect('keeps no text, and names what gave the answer', () =>
  Effect.gen(function* () {
    const state = yield* folder;

    const keep = Answers.pipe(Effect.flatMap((answers) => answers.keep('secret', { estimate })));

    yield* keep.pipe(Effect.provide(answersIn(state)));

    const other = yield* folder;

    yield* keep.pipe(Effect.provide(answersIn(other)));

    const [row, second] = [state, other].map((place) => {
      const database = new DatabaseSync(place + '/secondbench/estimates.sqlite');
      const rows = database.prepare('SELECT * FROM answers').all();

      database.close();

      return rows[0];
    });

    expect(JSON.stringify(row)).not.toContain('secret');
    expect(row?.['model']).toMatch(/^claude-\S+ [\da-f]{12}$/u);
    // Each server has its own key, so nobody can look up a fingerprint made elsewhere.
    expect(row?.['fingerprint']).not.toBe(second?.['fingerprint']);
  }).pipe(Effect.scoped),
);

it.effect('asks again when a saved answer is broken', () =>
  Effect.gen(function* () {
    const state = yield* folder;
    const layer = answersIn(state);

    yield* Answers.pipe(
      Effect.flatMap((answers) => answers.keep('chip', { estimate })),
      Effect.provide(layer),
    );

    const database = new DatabaseSync(state + '/secondbench/estimates.sqlite');

    database.exec(`UPDATE answers SET answer = '{"fitted":true}'`);
    database.close();

    const found = yield* Answers.pipe(
      Effect.flatMap((answers) => answers.find('chip')),
      Effect.provide(layer),
    );

    expect(found).toBeUndefined();
  }).pipe(Effect.scoped),
);

it.effect('refuses a damaged key, and leaves nothing beside a whole one', () =>
  Effect.gen(function* () {
    const state = yield* folder;
    const opened = Answers.pipe(Effect.provide(answersIn(state)), Effect.exit);

    expect((yield* opened)._tag).toBe('Success');

    const files = readdirSync(state + '/secondbench').filter((name) => name.includes('.key'));
    const key = state + '/secondbench/estimates.key';

    expect(files).toEqual(['estimates.key']);
    expect(readFileSync(key)).toHaveLength(32);
    writeFileSync(key, '');
    expect((yield* opened)._tag).toBe('Failure');
  }).pipe(Effect.scoped),
);

it.effect('goes on without the saved answers if the file cannot be used', () =>
  Effect.gen(function* () {
    const state = yield* folder;

    yield* Effect.gen(function* () {
      const { find, keep } = yield* Answers;
      const database = new DatabaseSync(state + '/secondbench/estimates.sqlite');

      database.exec('DROP TABLE answers');
      database.close();

      yield* keep('chip', { estimate });
      expect(yield* find('chip')).toBeUndefined();
    }).pipe(Effect.provide(answersIn(state)));
  }).pipe(Effect.scoped),
);
