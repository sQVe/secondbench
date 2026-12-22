import { Context, Effect, Layer, Queue, Stream } from 'effect';

import type { Board } from '../../core/board.ts';
import { attach } from './navigation.ts';
import type { Interaction } from './navigation.ts';
import { surface } from './surface.ts';
import type { Display } from './surface.ts';
export { coating } from './coating.ts';
export { evidence, previewSummary } from './inspection.ts';
export { pick } from './geometry.ts';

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

const live = (board: Board) =>
  Effect.acquireRelease(
    Effect.sync(() => surface(board)),
    (target) =>
      Effect.sync(() => {
        target.dispose();
      }),
  ).pipe(Effect.map(create));

export class Renderer extends Context.Service<Renderer, ReturnType<typeof create>>()(
  'secondbench/ui/render/Renderer',
) {
  static readonly layer = (board: Board): Layer.Layer<Renderer> =>
    Layer.effect(Renderer, live(board));
}
