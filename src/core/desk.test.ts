import { expect, it } from '@effect/vitest';
import { Effect, Layer, Stream, SubscriptionRef } from 'effect';

import { Bench, BenchUnavailable, SessionMissing } from './api.ts';
import type { PlayerBench } from './api.ts';
import { Desk, Link } from './desk.ts';

const bench: PlayerBench = {
  caseId: 'board/case',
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

const powerOn = { _tag: 'switchPower', on: true } as const;

const deskOver = (send: Bench['Service']['send']) =>
  Desk.layer({ session: 'one', bench }).pipe(
    Layer.provide(
      Layer.succeed(Bench, { openCase: () => Effect.never, resume: () => Effect.never, send }),
    ),
    Layer.provideMerge(
      Layer.effect(
        Link,
        Effect.map(SubscriptionRef.make(true), (isConnected) => ({ isConnected })),
      ),
    ),
  );

const answered = Effect.gen(function* () {
  const { states } = yield* Desk;

  return yield* states.pipe(
    Stream.filter((state) => {
      const isAnswered = state.problem !== null || state.isClosed;

      return isAnswered && state.pending.length === 0;
    }),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );
});

it.effect('a closed bench sends nothing more', () => {
  const sent: string[] = [];

  return Effect.gen(function* () {
    const { act } = yield* Desk;

    yield* act(powerOn);
    expect(yield* answered).toMatchObject({ isClosed: true, confirmed: { isPowered: false } });
    yield* act(powerOn);
    expect(yield* answered).toMatchObject({ pending: [] });
    expect(sent).toHaveLength(1);
  }).pipe(
    Effect.provide(
      deskOver((_session, { id }) => {
        sent.push(id);

        return Effect.fail(new SessionMissing());
      }),
    ),
  );
});

it.effect.each([
  { name: 'the server cannot answer', failure: Effect.fail(new BenchUnavailable()) },
  { name: 'the answer makes no sense', failure: Effect.die(new Error('Unknown message')) },
])('the desk says so and goes on when $name', ({ failure }) => {
  let count = 0;

  return Effect.gen(function* () {
    const { act, states } = yield* Desk;

    yield* act(powerOn);
    expect(yield* answered).toMatchObject({ problem: 'unavailable', isClosed: false });
    yield* act(powerOn);

    const next = yield* states.pipe(
      Stream.filter(({ confirmed }) => confirmed.sequence === 1),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );

    expect(next).toMatchObject({ problem: null, confirmed: { isPowered: true } });
  }).pipe(
    Effect.provide(
      deskOver(() => {
        count += 1;

        return count === 1 ? failure : Effect.succeed({ ...bench, sequence: 1, isPowered: true });
      }),
    ),
  );
});

it.effect('the state follows the link', () =>
  Effect.gen(function* () {
    const { isConnected } = yield* Link;
    const { states } = yield* Desk;

    yield* SubscriptionRef.set(isConnected, false);

    const away = yield* states.pipe(
      Stream.filter((state) => !state.isConnected),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );

    expect(away.confirmed).toEqual(bench);
  }).pipe(Effect.provide(deskOver(() => Effect.never))),
);
