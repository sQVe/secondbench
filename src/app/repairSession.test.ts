import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { KeyValueStore } from 'effect/persistence';

import { Bench, SessionMissing } from '../core/api.ts';
import type { PlayerBench } from '../core/api.ts';
import { forgetRepair, openRepair } from './repairSession.ts';

const caseId = 'board/case';

const fresh: PlayerBench = {
  caseId,
  board: 'board',
  title: 'A case',
  complaint: 'It does not work.',
  sequence: 0,
  isPowered: false,
  leads: { red: null, black: null },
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
    yield* forgetRepair('board/other');
    expect(yield* openRepair('board/other')).toMatchObject({ session: 'session-3' });
    restart();

    expect(yield* openRepair(caseId)).toMatchObject({
      session: 'session-4',
      bench: { sequence: 0 },
    });

    expect(yield* openRepair(caseId)).toMatchObject({ session: 'session-4' });
  }).pipe(Effect.provide(Layer.merge(bench, KeyValueStore.layerMemory)));
});
