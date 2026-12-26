import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { KeyValueStore } from 'effect/persistence';

import { Bench, BenchesFull, SessionMissing } from '../core/api.ts';
import type { PlayerBench } from '../core/api.ts';
import { openRepair } from './repairSession.ts';

const caseId = 'board/case';

const fresh: PlayerBench = {
  caseId,
  board: 'board',
  title: 'A case',
  complaint: 'It does not work.',
  sequence: 0,
  isPowered: false,
  leads: { red: null, black: null },
  meterMode: 'volts',
  removedParts: [],
  fittedParts: [],
  reading: null,
  finish: null,
};

// A server that remembers its sessions until it restarts.
const server = () => {
  const sessions = new Set<string>();
  let count = 0;

  const bench = Layer.succeed(Bench, {
    listCases: Effect.never,
    openCase: () =>
      Effect.sync(() => {
        count += 1;
        const session = `session-${count}`;

        sessions.add(session);

        return { session, bench: fresh };
      }),
    resume: (session) =>
      sessions.has(session)
        ? Effect.succeed({ ...fresh, sequence: 3 })
        : Effect.fail(new SessionMissing()),
    send: () => Effect.never,
  });

  return {
    bench,
    restart: () => {
      sessions.clear();
    },
  };
};

it.effect.each(['', 'x'.repeat(70)])('no server is asked for the case "%s"', (id) =>
  Effect.gen(function* () {
    expect(yield* Effect.flip(openRepair(id))).toMatchObject({ _tag: 'CaseMissing' });
  }).pipe(Effect.provide(Layer.merge(server().bench, KeyValueStore.layerMemory))),
);

it.effect('a reload goes on with the same bench, and a restarted server gives a new one', () => {
  const { bench, restart } = server();

  return Effect.gen(function* () {
    expect(yield* openRepair(caseId)).toMatchObject({ session: 'session-1' });

    expect(yield* openRepair(caseId)).toMatchObject({
      session: 'session-1',
      bench: { sequence: 3 },
    });

    expect(yield* openRepair('board/other')).toMatchObject({ session: 'session-2' });
    expect(yield* openRepair('board/other', true)).toMatchObject({ session: 'session-3' });
    expect(yield* openRepair('board/other')).toMatchObject({ session: 'session-3' });
    restart();

    expect(yield* openRepair(caseId)).toMatchObject({
      session: 'session-4',
      bench: { sequence: 0 },
    });

    expect(yield* openRepair(caseId)).toMatchObject({ session: 'session-4' });
  }).pipe(Effect.provide(Layer.merge(bench, KeyValueStore.layerMemory)));
});

it.effect('a finished repair stays when no new bench can be opened', () => {
  const { bench } = server();

  const full = Layer.effect(
    Bench,
    Effect.map(Bench, (open) => ({ ...open, openCase: () => Effect.fail(new BenchesFull()) })),
  ).pipe(Layer.provide(bench));

  return Effect.gen(function* () {
    yield* openRepair(caseId).pipe(Effect.provide(bench));

    const refused = openRepair(caseId, true).pipe(Effect.provide(full));

    expect(yield* Effect.flip(refused)).toMatchObject({ _tag: 'BenchesFull' });

    expect(yield* openRepair(caseId).pipe(Effect.provide(full))).toMatchObject({
      session: 'session-1',
    });
  }).pipe(Effect.provide(KeyValueStore.layerMemory));
});
