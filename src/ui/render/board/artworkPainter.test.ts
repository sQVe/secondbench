import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import { Effect, Exit, Fiber, Option, Scope } from 'effect';
import { TestClock } from 'effect/testing';

import board from '../../../../boards/gm702b/board.json';
import type { Artwork, Face } from './artwork.ts';
import { openPainters, startPainting } from './artworkPainter.ts';

const workers: FakeWorker[] = [];

/** A worker that does nothing until the test answers for it, like one on a busy machine. */
class FakeWorker extends EventTarget {
  static refuse = false;
  jobs: Face[] = [];
  terminated = false;

  constructor() {
    super();
    workers.push(this);
  }

  postMessage({ face }: { face: Face }) {
    if (FakeWorker.refuse) {
      throw new DOMException('Not cloneable', 'DataCloneError');
    }

    this.jobs.push(face);
  }

  answer(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  terminate() {
    this.terminated = true;
  }
}

const pixels = { data: new Uint8Array(4), width: 1, height: 1 };
const artwork = (): Artwork => ({ finish: { ...pixels }, relief: { ...pixels } });

const start = () => {
  for (const worker of workers) {
    worker.answer('started');
  }
};

const open = Effect.flatMap(openPainters, (painters) => startPainting(board, painters));

beforeEach(() => {
  workers.length = 0;
  FakeWorker.refuse = false;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.effect('waits for both workers to start, then returns the front before the rear', () =>
  Effect.gen(function* () {
    const opening = yield* Effect.forkChild(open, { startImmediately: true });
    const [front, rear] = workers;

    front?.answer('started');
    yield* Effect.yieldNow;
    expect(opening.pollUnsafe()).toBeUndefined();
    rear?.answer('started');
    const painting = yield* Fiber.join(opening);
    const sides = [artwork(), artwork()];

    rear?.answer(sides[1]);
    yield* Effect.yieldNow;
    expect(workers.map(({ terminated }) => terminated)).toEqual([false, true]);
    front?.answer(sides[0]);
    const result = Option.getOrThrow(yield* Fiber.join(painting));

    expect(result[0]).toBe(sides[0]);
    expect(result[1]).toBe(sides[1]);
    expect(workers.map(({ jobs }) => jobs[0]?.silk)).toEqual([board.silk, board.back.silk]);
    expect(workers.map(({ terminated }) => terminated)).toEqual([true, true]);
  }).pipe(Effect.scoped),
);

it.effect.each([
  {
    reason: 'the browser has no workers',
    prepare: () => vi.stubGlobal('Worker', undefined),
    act: Effect.void,
  },
  {
    reason: 'the board cannot be cloned',
    prepare: () => {
      FakeWorker.refuse = true;
    },
    act: Effect.void,
  },
  {
    reason: 'a worker cannot load',
    prepare: () => undefined,
    act: Effect.sync(() => workers[1]?.dispatchEvent(new Event('error', { cancelable: true }))),
  },
  {
    reason: 'a worker fails while painting',
    prepare: () => undefined,
    act: Effect.sync(() => {
      start();
      workers[0]?.answer(artwork());
      workers[1]?.dispatchEvent(new Event('error', { cancelable: true }));
    }),
  },
  {
    reason: 'the artwork is unreadable',
    prepare: () => undefined,
    act: Effect.sync(() => {
      start();
      workers[0]?.dispatchEvent(new MessageEvent('messageerror'));
    }),
  },
  {
    reason: 'a worker never starts',
    prepare: () => undefined,
    act: TestClock.adjust('5 seconds'),
  },
  {
    reason: 'a worker never finishes',
    prepare: () => undefined,
    act: Effect.andThen(Effect.sync(start), TestClock.adjust('5 seconds')),
  },
])('leaves the board to the page and stops every worker when $reason', ({ prepare, act }) =>
  Effect.gen(function* () {
    prepare();
    const opening = yield* Effect.forkChild(open, { startImmediately: true });

    yield* act;
    const result = yield* Effect.flatMap(Fiber.join(opening), Fiber.join);

    expect(Option.isNone(result)).toBe(true);
    expect(workers.every(({ terminated }) => terminated)).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect('stops both workers when the board closes before they finish', () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();

    const opening = yield* open.pipe(
      Scope.provide(scope),
      Effect.forkChild({ startImmediately: true }),
    );

    start();
    yield* Fiber.join(opening);
    expect(workers.map(({ terminated }) => terminated)).toEqual([false, false]);
    yield* Scope.close(scope, Exit.void);
    expect(workers.map(({ terminated }) => terminated)).toEqual([true, true]);
  }),
);

it.effect('remembers a worker that failed before the board arrived', () =>
  Effect.gen(function* () {
    const painters = yield* openPainters;

    workers[0]?.dispatchEvent(new Event('error', { cancelable: true }));
    const painting = yield* startPainting(board, painters);

    expect(Option.isNone(yield* Fiber.join(painting))).toBe(true);
    expect(workers.map(({ terminated }) => terminated)).toEqual([true, true]);
  }).pipe(Effect.scoped),
);

it.effect('stops both workers when no board arrives', () =>
  Effect.gen(function* () {
    yield* Effect.scoped(openPainters);

    expect(workers.map(({ terminated }) => terminated)).toEqual([true, true]);
  }),
);
