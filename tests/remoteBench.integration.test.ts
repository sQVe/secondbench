import { setImmediate } from 'node:timers/promises';

import { NodeServices } from '@effect/platform-node';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Stream, SubscriptionRef } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { TestClock } from 'effect/testing';

import board from '../boards/ap3012k/board.json' with { type: 'json' };
import { benchSessions } from '../server/bench/bench.ts';
import { secondbenchServer } from '../server/server.ts';
import { remoteBench } from '../src/app/remoteBench.ts';
import { Bench } from '../src/core/api.ts';
import type { Action } from '../src/core/api.ts';
import { applyPending, meterDisplay } from '../src/core/bench.ts';
import type { BenchState } from '../src/core/bench.ts';
import { Desk, Link } from '../src/core/desk.ts';
import { localServer, localServerUrl } from './localServer.ts';
import { localSimulation } from './simulation.ts';

type Fault = (ask: () => Promise<Response>) => Promise<Response>;

const works: Fault = (ask) => ask();
const refuses: Fault = () => Promise.reject(new TypeError('Failed to fetch'));
const badGateway: Fault = () => Promise.resolve(new Response('Bad gateway', { status: 502 }));
const isSilent: Fault = () => Promise.withResolvers<Response>().promise;

const losesAnswer: Fault = async (ask) => {
  await ask();

  throw new TypeError('Failed to fetch');
};

const padOn = (net: string) => {
  const pads = board.parts.flatMap((part) => part.pads);

  return pads.find((pad) => pad.net === net)?.id ?? 'missing';
};

/** The bench over a link that breaks as `faultOf` says for each request, counted from 0. */
const benchOver = Effect.fnUntraced(function* (faultOf: (request: number) => Fault) {
  const url = `${yield* localServerUrl}/rpc`;
  let count = 0;

  const breaking: typeof fetch = (input, init) => {
    const fault = faultOf(count);

    count += 1;

    return fault(() => fetch(input, init));
  };

  const http = FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, breaking)),
  );

  const remote = remoteBench(url).pipe(Layer.provide(http));

  return yield* Layer.build(remote);
});

// Real requests settle between the steps of the test clock.
const passTime = TestClock.adjust('100 millis').pipe(
  Effect.andThen(Effect.promise(() => setImmediate())),
  Effect.forever,
  Effect.forkScoped,
);

it.effect.each([
  { name: 'nothing answers', fault: refuses },
  { name: 'a proxy answers for a missing server', fault: badGateway },
  { name: 'no answer ever comes', fault: isSilent },
])('the page asks again when $name', ({ fault }) =>
  Effect.gen(function* () {
    const services = yield* benchOver((request) => (request < 3 ? fault : works));

    yield* Effect.gen(function* () {
      const { isConnected } = yield* Link;
      const bench = yield* Bench;
      const seen: boolean[] = [];

      yield* Stream.runForEach(SubscriptionRef.changes(isConnected), (value) =>
        Effect.sync(() => seen.push(value)),
      ).pipe(Effect.forkScoped({ startImmediately: true }));

      yield* passTime;

      expect(yield* Effect.flip(bench.resume('gone'))).toMatchObject({ _tag: 'SessionMissing' });
      yield* Effect.yieldNow;
      expect(seen).toEqual([true, false, true]);
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);

const singleBench = secondbenchServer('127.0.0.1', 0).pipe(
  Layer.provide(benchSessions({ simulation: localSimulation, maximumSessions: 1 })),
  Layer.provide(NodeServices.layer),
);

it.effect('a repeated opening gets the bench that it opened', () =>
  Effect.gen(function* () {
    const services = yield* benchOver((request) => (request < 3 ? losesAnswer : works));

    yield* Effect.gen(function* () {
      const bench = yield* Bench;

      yield* passTime;

      const { session } = yield* bench.openCase('ap3012k/no-5v');

      expect(yield* bench.resume(session)).toMatchObject({ sequence: 0 });

      expect(yield* Effect.flip(bench.openCase('ap3012k/no-5v'))).toMatchObject({
        _tag: 'BenchesFull',
      });
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(singleBench)),
);

const openDesk = Effect.fnUntraced(function* () {
  const bench = yield* Bench;
  const opened = yield* bench.openCase('ap3012k/no-5v');
  const services = yield* Layer.build(Desk.layer(opened));
  const { act, states } = yield* Desk.pipe(Effect.provide(services));

  const settled = (wanted: (state: BenchState) => boolean) =>
    states.pipe(
      Stream.filter((state) => state.pending.length === 0 && wanted(state)),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );

  return { act, states, settled };
});

// The simulator has a time limit, so this test needs the real clock.
it.live('a desk repairs the board over a link that loses half of the answers', () =>
  Effect.gen(function* () {
    const services = yield* benchOver((request) => (request % 2 === 1 ? losesAnswer : works));

    yield* Effect.gen(function* () {
      const { act, settled } = yield* openDesk();
      const leads = { red: padOn('5V'), black: padOn('GND') };

      const actions: readonly Action[] = [
        { _tag: 'removePart', part: 'L1' },
        { _tag: 'fitPart', part: 'L1' },
        { _tag: 'placeLead', lead: 'black', pad: leads.black },
        { _tag: 'placeLead', lead: 'red', pad: leads.red },
        { _tag: 'switchPower', on: true },
        { _tag: 'finish' },
      ];

      for (const action of actions) {
        yield* act(action);
      }

      const last = yield* settled(({ confirmed }) => confirmed.finish !== null);

      expect(last).toMatchObject({ problem: null, isConnected: true, isClosed: false });
      expect(last.confirmed.finish).toEqual({ _tag: 'repaired' });
      expect(last.confirmed.sequence).toBe(actions.length);
      expect(meterDisplay(last, leads)).toMatchObject({ _tag: 'volts' });
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);

it.effect('a desk shows a sent command at once and takes back a refused one', () =>
  Effect.gen(function* () {
    const services = yield* benchOver(() => works);

    yield* Effect.gen(function* () {
      const { act, states, settled } = yield* openDesk();
      const now = Stream.runHead(states).pipe(Effect.flatMap(Effect.fromOption));

      yield* act({ _tag: 'switchPower', on: true });
      yield* act({ _tag: 'removePart', part: 'C1' });
      expect(applyPending(yield* now)).toMatchObject({ isPowered: true, removedParts: ['C1'] });

      const last = yield* settled(({ problem }) => problem !== null);

      expect(last.problem).toBe('powerOn');
      expect(applyPending(last)).toMatchObject({ isPowered: true, removedParts: [] });
    }).pipe(Effect.provide(services));
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);
