import { Context, Effect, Layer, Queue, Stream } from 'effect';

import { attach } from './navigation.ts';
import type { Display, Placement } from './navigation.ts';
import { surface } from './surface.ts';

export { board, pick } from './geometry.ts';

const create = (target: ReturnType<typeof surface>) => {
  return (node: HTMLElement, initial: Display, changes: Stream.Stream<Display>) => {
    const connect = Effect.fnUntraced(function* (queue: Queue.Enqueue<Placement>) {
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

    return Stream.callback<Placement>(connect);
  };
};

const live = Effect.acquireRelease(Effect.sync(surface), (target) =>
  Effect.sync(() => {
    target.dispose();
  }),
).pipe(Effect.map(create));

export class Renderer extends Context.Service<Renderer, ReturnType<typeof create>>()(
  'secondbench/ui/render/Renderer',
) {
  static readonly layer = Layer.effect(Renderer, live);
}
