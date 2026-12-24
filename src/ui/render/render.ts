import { Context, Effect, Fiber, Layer, Option, Queue, Stream } from 'effect';

import type { Board } from '../../core/board.ts';
import { startPainting } from './board/artworkPainter.ts';
import type { Painters } from './board/artworkPainter.ts';
import { attach } from './navigation.ts';
import type { Interaction } from './navigation.ts';
import { surface } from './surface.ts';
import type { Display } from './surface.ts';
export { coating } from './board/coating.ts';
export { evidence, previewSummary } from './inspection.ts';
export { pick } from './geometry.ts';
export { packageBody } from './parts/packages.ts';
export { openPainters } from './board/artworkPainter.ts';

const create = (target: ReturnType<typeof surface>) => {
  return (node: HTMLElement, initial: Display, changes: Stream.Stream<Display>) => {
    const connect = Effect.fnUntraced(function* (queue: Queue.Enqueue<Interaction>) {
      const connection = yield* Effect.acquireRelease(
        Effect.sync(() =>
          attach(target, node, initial, (point) => Queue.offerUnsafe(queue, point)),
        ),
        (value) =>
          Effect.sync(() => {
            value.detach();
          }),
      );

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          connection.update(next);
        }),
      ).pipe(Effect.forkScoped);
    });

    return Stream.callback<Interaction>(connect);
  };
};

const live = Effect.fnUntraced(function* (board: Board, painters: Painters) {
  const painting = yield* startPainting(board, painters);

  const target = yield* Effect.acquireRelease(
    Effect.sync(() => surface(board)),
    (open) =>
      Effect.sync(() => {
        open.dispose();
      }),
  );

  const artwork = yield* Fiber.join(painting);

  if (Option.isSome(artwork)) {
    target.coat(artwork.value);
  }

  return create(target);
});

export class Renderer extends Context.Service<Renderer, ReturnType<typeof create>>()(
  'secondbench/ui/render/Renderer',
) {
  static readonly layer = (board: Board, painters: Painters): Layer.Layer<Renderer> =>
    Layer.effect(Renderer, live(board, painters));
}
