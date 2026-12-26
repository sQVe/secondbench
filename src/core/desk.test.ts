import { expect, it } from '@effect/vitest';
import { Effect, Layer, Stream, SubscriptionRef } from 'effect';

import { Bench, BenchUnavailable, SessionMissing } from './api.ts';
import type { PlayerBench } from './api.ts';
import { meterDisplay } from './bench.ts';
import { Desk, Link } from './desk.ts';

const bench: PlayerBench = {
  caseId: 'board/case',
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

const powerOn = { _tag: 'switchPower', on: true } as const;
const liftRed = { _tag: 'placeLead', lead: 'red', pad: null } as const;

const deskOver = (
  send: Bench['Service']['send'],
  resume: Bench['Service']['resume'] = () => Effect.never,
) =>
  Desk.layer({ session: 'one', bench }).pipe(
    Layer.provide(
      Layer.succeed(Bench, {
        listCases: Effect.never,
        openCase: () => Effect.never,
        resume,
        send,
      }),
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

it.effect.each([
  { name: 'makes no sense', answer: Effect.die(new Error('Unknown message')) },
  { name: 'is an interruption', answer: Effect.interrupt },
])('the desk asks how the bench stands when an answer $name', ({ answer }) => {
  const leads = { red: 'rail', black: 'gnd' };
  const isOff = { ...bench, sequence: 3, leads, reading: { _tag: 'volts', volts: 0 } as const };
  let count = 0;

  const send = () => {
    count += 1;

    return count === 2 ? answer : Effect.succeed({ ...isOff, sequence: count });
  };

  return Effect.gen(function* () {
    const { act } = yield* Desk;

    yield* act(powerOn);
    yield* act({ _tag: 'switchPower', on: false });

    const last = yield* answered;

    expect(last).toMatchObject({ problem: 'unavailable', confirmed: isOff });
    expect(meterDisplay(last, leads)).toEqual({ _tag: 'volts', volts: 0 });
  }).pipe(Effect.provide(deskOver(send, () => Effect.succeed(isOff))));
});

it.effect('a bench that cannot say how it stands closes', () =>
  Effect.gen(function* () {
    const { act } = yield* Desk;

    yield* act(powerOn);
    expect(yield* answered).toMatchObject({ isClosed: true });
  }).pipe(
    Effect.provide(
      deskOver(
        () => Effect.die(new Error('Unknown message')),
        () => Effect.die(new Error('Unknown message')),
      ),
    ),
  ),
);

it.effect('a problem stays until the next action', () => {
  let count = 0;

  const send = () => {
    count += 1;

    return count === 1
      ? Effect.fail(new BenchUnavailable())
      : Effect.succeed({ ...bench, sequence: count });
  };

  return Effect.gen(function* () {
    const { act, states } = yield* Desk;

    const at = (sequence: number) =>
      states.pipe(
        Stream.filter(({ confirmed }) => confirmed.sequence === sequence),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );

    yield* act(powerOn);
    yield* act(liftRed);
    expect(yield* at(2)).toMatchObject({ problem: 'unavailable' });
    yield* act(liftRed);
    expect(yield* at(3)).toMatchObject({ problem: null });
  }).pipe(Effect.provide(deskOver(send)));
});

it.effect('the result of a check replaces an earlier problem', () => {
  const checked = {
    ...bench,
    sequence: 1,
    finish: { _tag: 'needsEvidence', readings: [] },
  } as const;

  return Effect.gen(function* () {
    const { act, states } = yield* Desk;

    yield* act(liftRed);
    yield* act({ _tag: 'finish' });

    const last = yield* states.pipe(
      Stream.filter(({ confirmed }) => confirmed.finish !== null),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );

    expect(last).toMatchObject({ problem: null, confirmed: checked });
  }).pipe(
    Effect.provide(
      deskOver((_, { action }) =>
        action._tag === 'finish' ? Effect.succeed(checked) : Effect.fail(new BenchUnavailable()),
      ),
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
