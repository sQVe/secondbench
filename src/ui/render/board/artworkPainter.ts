import { Deferred, Effect, Fiber, Schema } from 'effect';
import type { Option, Scope } from 'effect';

import type { Board } from '../../../core/board.ts';
import { artworkBudget } from './artwork.ts';
import type { Artwork, Face } from './artwork.ts';
import { artworkFace } from './finish.ts';

interface Painter {
  readonly started: Effect.Effect<unknown>;
  readonly paint: (face: Face) => Effect.Effect<Artwork, PaintingFailed>;
  readonly close: Effect.Effect<void>;
}

/** One worker for each side of a board, front first. They can paint a single board. */
export type Painters = readonly [Painter, Painter];

class PaintingFailed extends Schema.TaggedError<PaintingFailed, { readonly brand: unique symbol }>(
  'secondbench/ui/render/PaintingFailed',
)('PaintingFailed', { message: Schema.String }) {}

const deadline = '5 seconds';

const openWorker = Effect.acquireRelease(
  Effect.try({
    try: () => new Worker(new URL('./artworkWorker.ts', import.meta.url), { type: 'module' }),
    catch: (cause) => new PaintingFailed({ message: String(cause) }),
  }),
  (worker) =>
    Effect.sync(() => {
      worker.terminate();
    }),
);

const openPainter = Effect.gen(function* () {
  const worker = yield* openWorker;
  const started = yield* Deferred.make<true>();
  const painted = yield* Deferred.make<Artwork, PaintingFailed>();

  const fail = (message: string) => {
    Deferred.doneUnsafe(painted, Effect.fail(new PaintingFailed({ message })));
  };

  worker.addEventListener('message', ({ data }: MessageEvent<Artwork | 'started'>) => {
    if (data === 'started') {
      Deferred.doneUnsafe(started, Effect.succeed(true));
    } else {
      Deferred.doneUnsafe(painted, Effect.succeed(data));
    }
  });

  // A script that cannot load reports a plain event without a message.
  worker.addEventListener('error', (event: Event) => {
    event.preventDefault();
    const message = 'message' in event ? String(event.message) : 'The worker did not load';

    fail(message);
  });

  worker.addEventListener('messageerror', () => {
    fail('Unreadable artwork');
  });

  const close = Effect.sync(() => {
    worker.terminate();
  });

  const send = (face: Face) =>
    Effect.try({
      try: () => {
        worker.postMessage({ face, limit: artworkBudget }, []);
      },
      catch: (cause) => new PaintingFailed({ message: String(cause) }),
    });

  return {
    started: Deferred.await(started),
    paint: (face: Face) =>
      Effect.andThen(send(face), Deferred.await(painted)).pipe(Effect.ensuring(close)),
    close,
  };
}).pipe(
  Effect.catchTag('PaintingFailed', (error) =>
    Effect.succeed({ started: Effect.never, paint: () => Effect.fail(error), close: Effect.void }),
  ),
);

/** Open the workers before the board arrives, so that their script does not add to the wait. */
export const openPainters: Effect.Effect<Painters, never, Scope.Scope> = Effect.all([
  openPainter,
  openPainter,
]);

/**
 * Paint both sides in workers. This ends once both are running, because a browser cannot start a
 * worker while the page is busy. The result is empty when a worker fails, and the board then paints
 * itself on the page.
 */
export const startPainting = Effect.fn('startPainting')(function* (
  board: Board,
  [front, rear]: Painters,
): Effect.fn.Return<Fiber.Fiber<Option.Option<readonly Artwork[]>>, never, Scope.Scope> {
  const painting = yield* Effect.all(
    [front.paint(artworkFace(board, false)), rear.paint(artworkFace(board, true))],
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.timeout(deadline),
    Effect.tapError((error) => Effect.logWarning('Painting the board on the page instead', error)),
    Effect.option,
    Effect.ensuring(Effect.all([front.close, rear.close])),
    Effect.forkScoped({ startImmediately: true }),
  );

  const running = Effect.all([front.started, rear.started]);

  yield* Effect.raceFirst(running, Fiber.join(painting));

  return painting;
});
